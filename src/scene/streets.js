import * as THREE from "three";
import {grainTexture} from "./grain.js";
import {GROUND_PARS,groundDetailTexture,LAYER} from "./ground-detail.js";
import {imageSampler,asphalt,ROAD_COVER} from "./road.js";
import {SURFACE,SIDEWALK,BRIDGE} from "../bake/streets.js";

// Same gain as the terrain applies to the aerial photos, so a street matches the ground it is cut from.
const IMAGERY_GAIN=1.5;
const LIFT=0.06,CLASS_LIFT=0.006,UNDER_ROAD=0.02,UNMARKED=4,KERB=0.12,WALK=1.6,SKIRT=0.3,CHUNK=500,MARKED=5,MIN_SAMPLES=5;
// Distance (m) at which a class starts sinking under the ground, so thin far ribbons never shimmer: the photo
// below shows the same street from there on.
const FADE=[220,350,350,450,650,1100,1100,1100],REACH_MARGIN=30;
const PALETTE={[SURFACE.ASPHALT]:new THREE.Color("#5c5d61"),[SURFACE.SETT]:new THREE.Color("#6e675d"),[SURFACE.GRAVEL]:new THREE.Color("#a08f76")};
const PAVEMENT=new THREE.Color("#8e8b85");

const SURFACE_LAYER={[SURFACE.ASPHALT]:LAYER.ASPHALT,[SURFACE.SETT]:LAYER.SETT,[SURFACE.GRAVEL]:LAYER.GRAVEL};

const hash=i=>((Math.sin(i*12.9898)*43758.5453)%1+1)%1;

// Cross-section columns from the right edge to the left: offset across (m, left positive), height above the street
// surface, whether it sits on the ground instead, and whether it is pavement (kerb and sidewalk) or carriageway.
export function crossSection({width,flags}){
  const h=width/2,steps=Math.max(1,Math.ceil(width/2)),cols=[];
  const side=(sign,walk)=>walk
    ?[{o:sign*(h+WALK+0.1),dy:-0.05,ground:true,walk:true},{o:sign*(h+WALK),dy:KERB,walk:true},{o:sign*h,dy:KERB,walk:true}]
    :[{o:sign*(h+SKIRT),dy:-0.06,ground:true}];
  cols.push(...side(-1,flags&SIDEWALK.RIGHT));
  for(let k=0;k<=steps;k++)cols.push({o:-h+width*k/steps,dy:0});
  cols.push(...side(1,flags&SIDEWALK.LEFT).reverse());
  return cols;
}

const leftNormals=pts=>pts.map((_,i)=>{
  const a=pts[Math.max(0,i-1)],b=pts[Math.min(pts.length-1,i+1)],dx=b[0]-a[0],dz=b[1]-a[1],l=Math.hypot(dx,dz)||1;
  return[dz/l,-dx/l];
});

// One street's vertices: draped on `surfaceAt` column by column (a bridge as a straight deck between its ends);
// vertices under the ridden road's ribbon sit flat just above the ground, kerbs included, and a street running
// next to the ridden line loses its centre dashes there (the ribbon has its own markings).
function buildStreet(s,i,surfaceAt,routeDistance){
  const cols=crossSection(s),nc=cols.length,pts=s.points,n=pts.length,nrm=leftNormals(pts);
  const lift=LIFT+s.cls*CLASS_LIFT+hash(i)*0.004,marked=s.cls>=MARKED?1:0,fade=FADE[s.cls]??FADE[0];
  const pos=new Float32Array(n*nc*3),attr=new Float32Array(n*nc*4),walk=cols.map(c=>!!c.walk);
  const bridge=s.flags&BRIDGE,y0=bridge?surfaceAt(...pts[0]):0,y1=bridge?surfaceAt(...pts[n-1]):0;
  let along=0;
  for(let p=0;p<n;p++){
    if(p)along+=Math.hypot(pts[p][0]-pts[p-1][0],pts[p][1]-pts[p-1][1]);
    const [x,z]=pts[p],[nx,nz]=nrm[p],deck=y0+(y1-y0)*p/Math.max(1,n-1),reach=s.width/2+UNMARKED;
    const dashed=marked&&routeDistance(x,z,reach)>=reach;
    cols.forEach((c,k)=>{
      const px=x+nx*c.o,pz=z+nz*c.o,g=bridge?deck:surfaceAt(px,pz);
      const y=!bridge&&routeDistance(px,pz,ROAD_COVER)<ROAD_COVER?g+UNDER_ROAD-(c.ground?0.05:0):c.ground&&!bridge?g+c.dy:g+lift+c.dy;
      pos.set([px,y,pz],(p*nc+k)*3);
      attr.set([c.o,along,(c.walk?LAYER.ASPHALT:SURFACE_LAYER[s.surface])*2+(dashed&&!c.walk?1:0),fade],(p*nc+k)*4);
    });
  }
  return{pos,attr,n,nc,walk};
}

// Centre dashes (3 m of every 6) on marked streets, fading out before they get smaller than a pixel; wear and
// patches from the grain, then the surface's ground detail (asphalt, cobbles or gravel) in world space.
const SURFACE_FRAG=/* glsl */`
  vec3 streetD;
  {
    vec4 tG=texture2D(uGrain,vStreet.xy*vec2(0.4,0.33));
    float fw=max(fwidth(vStreet.x),1e-4),fa=max(fwidth(vStreet.y),1e-4),marked=mod(vStreet.z+0.25,2.0)>1.0?1.0:0.0;
    float dash=marked*(1.0-smoothstep(0.06-fw,0.06+fw,abs(vStreet.x)))
      *smoothstep(0.5-fa/6.0,0.5+fa/6.0,fract(vStreet.y/6.0))*(1.0-smoothstep(0.1,0.3,fw));
    vec2 gw=vSWorld.xz;
    streetD=groundLayer(gw,dFdx(gw),dFdy(gw),int(floor(vStreet.z/2.0+0.25)));
    vec3 ground=diffuseColor.rgb*(0.9+0.2*tG.b)*(0.95+0.1*tG.g)*exp2(streetD.x);
    diffuseColor.rgb=mix(ground,vec3(0.92),dash);
    streetD.yz*=1.0-dash;
  }
`;

function streetMaterial(grain){
  const mat=new THREE.MeshStandardMaterial({vertexColors:true,roughness:0.9,metalness:0});
  // Winter (scene/snow.js): asphalt and cobbles cleared in patches and wet, gravel tracks and paths under snow.
  // Before a street sinks under the ground with distance it turns as white as the ground around it, so the
  // sinking ribbon doesn't show where it cuts the terrain.
  mat.defines={SNOW_MASK:`max(vStreetFar,floor(vStreet.z/2.0+0.25)>${LAYER.GRAVEL-0.5}&&floor(vStreet.z/2.0+0.25)<${LAYER.GRAVEL+0.5}?1.0:smoothstep(0.42,0.62,snowNoise(mod(vSWorld.xz,2048.0)/4.0)))`,SNOW_WET:""};
  mat.onBeforeCompile=sh=>{
    sh.uniforms.uGrain={value:grain};sh.uniforms.uGround={value:groundDetailTexture()};
    sh.vertexShader=sh.vertexShader.replace("#include <common>","#include <common>\nattribute vec4 aStreet;\nvarying vec3 vStreet;\nvarying vec3 vSWorld;\nvarying float vStreetFar;")
      .replace("#include <begin_vertex>",`#include <begin_vertex>
        vStreet=aStreet.xyz;
        vSWorld=(modelMatrix*vec4(transformed,1.0)).xyz;
        vStreetFar=smoothstep(aStreet.w*0.55,aStreet.w*0.95,distance(vSWorld,cameraPosition));
        transformed.y-=smoothstep(aStreet.w,aStreet.w*1.4,distance(vSWorld,cameraPosition))*0.4;`);
    sh.fragmentShader=sh.fragmentShader.replace("#include <common>","#include <common>\nuniform sampler2D uGrain;\nvarying vec3 vStreet;\nvarying vec3 vSWorld;\nvarying float vStreetFar;\n"+GROUND_PARS)
      .replace("#include <color_fragment>","#include <color_fragment>\n"+SURFACE_FRAG)
      .replace("#include <normal_fragment_maps>","#include <normal_fragment_maps>\nnormal=normalize(normal+(viewMatrix*vec4(streetD.y,0.0,streetD.z,0.0)).xyz);");
  };
  return mat;
}

// Median photo colour of a street's carriageway: asphalt must look like asphalt (no cars, shadows or treetops);
// other surfaces, or asphalt mostly hidden, only reject deep shadows and greenery. Null with too few samples.
function photoColor(s,sample,strict=s.surface===SURFACE.ASPHALT){
  const ch=[[],[],[]],offs=s.width>=4?[-s.width/4,s.width/4]:[0],nrm=leftNormals(s.points);
  s.points.forEach(([x,z],p)=>{
    if(p%2)return;
    for(const o of offs){
      const c=sample(x+nrm[p][0]*o,z+nrm[p][1]*o);
      if(!c)continue;
      const ok=strict?asphalt(c):c[0]+c[1]+c[2]>120&&c[1]-(c[0]+c[2])/2<12;
      if(ok)ch.forEach((l,k)=>l.push(c[k]));
    }
  });
  if(ch[0].length<MIN_SAMPLES)return null;
  return ch.map(l=>{l.sort((a,b)=>a-b);return l[l.length>>1];});
}

// OSM streets, tracks and paths around the ride (`list` from decodeStreets), one mesh per 500 m chunk.
// `routeDistance(x, z, max)`: distance to the ridden line (Infinity beyond `max`). `tint(image, rect)` recolours the
// streets an aerial photo covers, like the road.
export function createStreets(list,surfaceAt,{routeDistance=()=>Infinity}={}){
  const group=new THREE.Group(),grain=grainTexture(256,7),mat=streetMaterial(grain),chunks=new Map(),c=new THREE.Color();
  list.forEach((s,i)=>{
    const m=s.points[s.points.length>>1],key=Math.floor(m[0]/CHUNK)+","+Math.floor(m[1]/CHUNK);
    if(!chunks.has(key))chunks.set(key,[]);
    chunks.get(key).push({s,b:buildStreet(s,i,surfaceAt,routeDistance)});
  });
  const placed=[],drawn=[];
  for(const items of chunks.values()){
    const verts=items.reduce((a,{b})=>a+b.n*b.nc,0),quads=items.reduce((a,{b})=>a+(b.n-1)*(b.nc-1),0);
    const pos=new Float32Array(verts*3),attr=new Float32Array(verts*4),col=new Float32Array(verts*3),idx=new Uint32Array(quads*6);
    let v=0,q=0;
    for(const {s,b} of items){
      pos.set(b.pos,v*3);attr.set(b.attr,v*4);
      for(let p=0;p<b.n;p++)for(let k=0;k<b.nc;k++)col.set((b.walk[k]?PAVEMENT:PALETTE[s.surface]).toArray(),(v+p*b.nc+k)*3);
      for(let p=0;p<b.n-1;p++)for(let k=0;k<b.nc-1;k++){
        const a=v+p*b.nc+k,d=a+b.nc;
        idx.set([a,d,a+1,a+1,d,d+1],q);q+=6;
      }
      let x0=Infinity,z0=Infinity,x1=-Infinity,z1=-Infinity;
      for(const [x,z] of s.points){x0=Math.min(x0,x);z0=Math.min(z0,z);x1=Math.max(x1,x);z1=Math.max(z1,z);}
      placed.push({s,b,start:v,box:[x0,z0,x1,z1]});
      v+=b.n*b.nc;
    }
    const g=new THREE.BufferGeometry();
    g.setAttribute("position",new THREE.BufferAttribute(pos,3));
    g.setAttribute("color",new THREE.BufferAttribute(col,3));
    g.setAttribute("aStreet",new THREE.BufferAttribute(attr,4));
    g.setIndex(new THREE.BufferAttribute(idx,1));
    g.computeVertexNormals();
    const mesh=new THREE.Mesh(g,mat);
    mesh.receiveShadow=true;
    group.add(mesh);
    const mine=placed.slice(-items.length);
    mine.forEach(p=>p.geometry=g);
    const box=mine.reduce((a,{box:b})=>[Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[2],b[2]),Math.max(a[3],b[3])],[Infinity,Infinity,-Infinity,-Infinity]);
    drawn.push({mesh,box,reach:Math.max(...items.map(({s})=>FADE[s.cls]??FADE[0]))*1.4+REACH_MARGIN});
  }
  return{
    group,
    count:list.length,
    // A chunk is drawn while the camera is within its widest street's fade (past it every street has sunk).
    update(x,z){
      for(const {mesh,box:[x0,z0,x1,z1],reach} of drawn)mesh.visible=Math.hypot(Math.max(x0-x,0,x-x1),Math.max(z0-z,0,z-z1))<reach;
    },
    tint(image,[rx,rz,rw,rh]){
      const sample=imageSampler(image,[rx,rz,rw,rh]),touched=new Set();
      for(const p of placed){
        const [x0,z0,x1,z1]=p.box;
        if(x1<rx||z1<rz||x0>rx+rw||z0>rz+rh)continue;
        const rgb=photoColor(p.s,sample)||photoColor(p.s,sample,false);
        if(!rgb)continue;
        c.setRGB(rgb[0]/255,rgb[1]/255,rgb[2]/255,THREE.SRGBColorSpace).multiplyScalar(IMAGERY_GAIN).lerp(PALETTE[p.s.surface],0.15);
        const arr=p.geometry.attributes.color.array;
        for(let k=0;k<p.b.n*p.b.nc;k++)if(!p.b.walk[k%p.b.nc])c.toArray(arr,(p.start+k)*3);
        touched.add(p.geometry);
      }
      touched.forEach(g=>g.attributes.color.needsUpdate=true);
    }
  };
}
