import * as THREE from "three";
import {smooth} from "../bake/gpx.js";
import {RAIL} from "../bake/rails.js";
import {ROAD_COVER} from "./road.js";
import {GROUND_PARS,groundDetailTexture,LAYER} from "./ground-detail.js";

// Track cross-section (m): ballast top above the ground, sleeper top above the ballast, rail head above that.
const BALLAST=0.3,SLEEPER=0.08,RAIL_H=0.16,RAIL_W=0.07,SHOULDER=0.9,TOE=1.6,CROSSING=0.14;
const CHUNK=500,MAST_EVERY=50,WIRE_H=5.3,MAST_SPACING=6,MAST_REACH=900,RAIL_FADE=220,REACH_MARGIN=30,MAST_SHADOW=60;
const BALLAST_COLOR=new THREE.Color("#4d4740"),STEEL=new THREE.Color("#8f8d89"),RUST=new THREE.Color("#3a2a20");

const leftNormals=pts=>pts.map((_,i)=>{
  const a=pts[Math.max(0,i-1)],b=pts[Math.min(pts.length-1,i+1)],dx=b[0]-a[0],dz=b[1]-a[1],l=Math.hypot(dx,dz)||1;
  return[dz/l,-dx/l];
});

// Ballast-top height per point: the ground under the whole bed, smoothed along the line (railways have no
// bumps); a bridge runs straight between its ends; at a level crossing the rail heads sit flush with the road.
export function bedHeights({points,gauge,flags},surfaceAt,routeDistance){
  const n=points.length,nrm=leftNormals(points),half=gauge/2+SHOULDER;
  if(flags&RAIL.BRIDGE){
    const a=surfaceAt(...points[0])+BALLAST,b=surfaceAt(...points[n-1])+BALLAST;
    return{top:points.map((_,i)=>a+(b-a)*i/Math.max(1,n-1)),crossing:new Uint8Array(n)};
  }
  const raw=points.map(([x,z],i)=>{
    const [nx,nz]=nrm[i];
    let h=-Infinity;for(const o of [-half,0,half])h=Math.max(h,surfaceAt(x+nx*o,z+nz*o));
    return h;
  });
  const soft=smooth(raw,4,2),crossing=new Uint8Array(n);
  const top=raw.map((h,i)=>Math.max(soft[i],h-0.15)+BALLAST);
  points.forEach(([x,z],i)=>{
    if(routeDistance(x,z,ROAD_COVER+0.5)<ROAD_COVER+0.5){crossing[i]=1;top[i]=surfaceAt(x,z)+CROSSING-SLEEPER-RAIL_H;}
  });
  return{top,crossing};
}

// Quad strips along a polyline from cross-section columns; `column(p, k)` → [x, y, z, ...extra].
function strip(n,nc,column,extra){
  const pos=new Float32Array(n*nc*3),ext=new Float32Array(n*nc*extra),idx=[];
  for(let p=0;p<n;p++)for(let k=0;k<nc;k++){const c=column(p,k);pos.set(c.slice(0,3),(p*nc+k)*3);ext.set(c.slice(3),(p*nc+k)*extra);}
  for(let p=0;p<n-1;p++)for(let k=0;k<nc-1;k++){const a=p*nc+k,d=a+nc;idx.push(a,d,a+1,a+1,d,d+1);}
  return{pos,ext,idx};
}

function merge(parts,extraName,extra){
  const verts=parts.reduce((s,p)=>s+p.pos.length/3,0),pos=new Float32Array(verts*3),ext=new Float32Array(verts*extra),idx=[];
  let v=0;
  for(const p of parts){pos.set(p.pos,v*3);ext.set(p.ext,v*extra);for(const i of p.idx)idx.push(i+v);v+=p.pos.length/3;}
  const g=new THREE.BufferGeometry();
  g.setAttribute("position",new THREE.BufferAttribute(pos,3));
  g.setAttribute(extraName,new THREE.BufferAttribute(ext,extra));
  g.setIndex(idx);g.computeVertexNormals();
  return g;
}

// Sleepers are a box-filtered pulse train (exact coverage over the pixel footprint), so they average out with
// distance instead of shimmering; the ballast takes the gravel ground detail.
const BALLAST_FRAG=/* glsl */`
  vec3 ballastD;
  {
    float fv=max(fwidth(vRail.y/0.6),1e-4),fu=max(fwidth(vRail.x),1e-4),duty=0.42;
    float a=vRail.y/0.6-fv*0.5,b=vRail.y/0.6+fv*0.5;
    float along=((floor(b)*duty+min(fract(b),duty))-(floor(a)*duty+min(fract(a),duty)))/fv;
    float across=1.0-smoothstep(vRail.z-fu,vRail.z+fu,abs(vRail.x));
    float sleeper=along*across;
    vec2 gw=vRWorld.xz;
    ballastD=groundLayer(gw,dFdx(gw),dFdy(gw),${LAYER.GRAVEL});
    diffuseColor.rgb=mix(diffuseColor.rgb*exp2(ballastD.x),vec3(0.24,0.235,0.225),sleeper);
    ballastD.yz*=1.0-sleeper;
  }
`;

function ballastMaterial(){
  const m=new THREE.MeshStandardMaterial({color:BALLAST_COLOR,roughness:0.95});
  m.onBeforeCompile=sh=>{
    sh.uniforms.uGround={value:groundDetailTexture()};
    sh.vertexShader=sh.vertexShader.replace("#include <common>","#include <common>\nattribute vec3 aRail;\nvarying vec3 vRail;\nvarying vec3 vRWorld;")
      .replace("#include <begin_vertex>","#include <begin_vertex>\nvRail=aRail;\nvRWorld=(modelMatrix*vec4(transformed,1.0)).xyz;");
    sh.fragmentShader=sh.fragmentShader.replace("#include <common>","#include <common>\nvarying vec3 vRail;\nvarying vec3 vRWorld;\n"+GROUND_PARS)
      .replace("#include <color_fragment>","#include <color_fragment>\n"+BALLAST_FRAG)
      .replace("#include <normal_fragment_maps>","#include <normal_fragment_maps>\nnormal=normalize(normal+(viewMatrix*vec4(ballastD.y,0.0,ballastD.z,0.0)).xyz);");
  };
  return m;
}

// Rails sink under the ballast past RAIL_FADE m: further away they would be thinner than a pixel.
function railMaterial(){
  const m=new THREE.MeshStandardMaterial({vertexColors:true,roughness:0.55,metalness:0.5});
  m.onBeforeCompile=sh=>{
    sh.vertexShader=sh.vertexShader.replace("#include <begin_vertex>",`#include <begin_vertex>
      transformed.y-=smoothstep(${RAIL_FADE.toFixed(1)},${(RAIL_FADE*1.4).toFixed(1)},distance((modelMatrix*vec4(transformed,1.0)).xyz,cameraPosition))*0.35;`);
  };
  return m;
}

// Thin wires as camera-facing ribbons at least ~1 pixel wide, their opacity scaled down by how much thinner the
// real wire is: no sub-pixel aliasing, however far.
function wireMaterial(pixel){
  const m=new THREE.MeshBasicMaterial({color:0x26282a,transparent:true,depthWrite:false,side:THREE.DoubleSide});
  m.onBeforeCompile=sh=>{
    sh.uniforms.uPixel=pixel;
    sh.vertexShader=sh.vertexShader.replace("#include <common>","#include <common>\nattribute vec3 aTangent;\nattribute vec2 aWire;\nuniform float uPixel;\nvarying float vWireAlpha;")
      .replace("#include <project_vertex>",`
        vec4 mvPosition=modelViewMatrix*vec4(transformed,1.0);
        vec3 t=normalize((modelViewMatrix*vec4(aTangent,0.0)).xyz),side=normalize(cross(t,normalize(mvPosition.xyz)));
        float w=max(aWire.y,-mvPosition.z*uPixel*0.6);
        vWireAlpha=aWire.y/w;
        mvPosition.xyz+=side*aWire.x*w;
        gl_Position=projectionMatrix*mvPosition;`);
    sh.fragmentShader=sh.fragmentShader.replace("#include <common>","#include <common>\nvarying float vWireAlpha;")
      .replace("#include <opaque_fragment>","diffuseColor.a*=clamp(vWireAlpha,0.0,1.0);\n#include <opaque_fragment>");
  };
  return m;
}

function wireGeometry(lines,radius){
  const pos=[],tan=[],wire=[],idx=[];
  for(const pts of lines){
    const base=pos.length/3;
    pts.forEach((p,i)=>{
      const a=pts[Math.max(0,i-1)],b=pts[Math.min(pts.length-1,i+1)],t=new THREE.Vector3().subVectors(b,a).normalize();
      for(const s of [-1,1]){pos.push(p.x,p.y,p.z);tan.push(t.x,t.y,t.z);wire.push(s,radius);}
      if(i){const k=base+(i-1)*2;idx.push(k,k+1,k+2,k+1,k+3,k+2);}
    });
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute("aTangent",new THREE.Float32BufferAttribute(tan,3));
  g.setAttribute("aWire",new THREE.Float32BufferAttribute(wire,2));
  g.setIndex(idx);
  return g;
}

function platformRing(p){
  if(p.ring)return p.ring;
  const nrm=leftNormals(p.line),w=1.5;
  return[...p.line.map(([x,z],i)=>[x+nrm[i][0]*w,z+nrm[i][1]*w]),...p.line.map(([x,z],i)=>[x-nrm[i][0]*w,z-nrm[i][1]*w]).reverse()];
}

// OSM railways (`data` from decodeRails): ballast with sleepers, rails, catenary masts and wires on electrified
// lines, platforms. One set of meshes per 500 m chunk; masts and wires are hidden past MAST_REACH m, rails past their
// fade (update(x, z, camera, height)).
// `routeDistance(x, z, max)`: distance to the ridden line, for level crossings.
export function createRails({tracks,platforms},surfaceAt,{routeDistance=()=>Infinity}={}){
  const group=new THREE.Group(),chunks=new Map(),pixel={value:0.001};
  const chunk=([x,z])=>{
    const key=Math.floor(x/CHUNK)+","+Math.floor(z/CHUNK);
    if(!chunks.has(key))chunks.set(key,{ballast:[],rails:[],masts:[],wires:[],plats:[],center:[(Math.floor(x/CHUNK)+0.5)*CHUNK,(Math.floor(z/CHUNK)+0.5)*CHUNK]});
    return chunks.get(key);
  };
  const mastsAt=[],hasMast=(x,z)=>mastsAt.some(([a,b])=>Math.hypot(a-x,b-z)<MAST_SPACING);
  for(const t of tracks){
    const pts=t.points,n=pts.length;
    if(n<2)continue;
    const nrm=leftNormals(pts),{top,crossing}=bedHeights(t,surfaceAt,routeDistance),g=t.gauge,sl=g/2+0.55,c=chunk(pts[n>>1]);
    let along=0;const alongs=pts.map((p,i)=>i?(along+=Math.hypot(p[0]-pts[i-1][0],p[1]-pts[i-1][1])):0);
    if(!(t.flags&RAIL.TRAM)){
      const cols=[[-(g/2+TOE),1],[-(g/2+SHOULDER),0],[0,0],[g/2+SHOULDER,0],[g/2+TOE,1]];
      c.ballast.push(strip(n,cols.length,(p,k)=>{
        const [o,toe]=cols[k],x=pts[p][0]+nrm[p][0]*o,z=pts[p][1]+nrm[p][1]*o;
        const y=toe||crossing[p]?surfaceAt(x,z)-0.05:top[p];
        return[x,y,z,o,alongs[p],sl];
      },3));
    }
    for(const s of [-1,1]){
      // Head edges are doubled so the sides and the head get their own normals.
      const xo=s*(g/2+RAIL_W/2),cols=[[xo-RAIL_W/2,0],[xo-RAIL_W/2,0.85],[xo-RAIL_W/2,1],[xo+RAIL_W/2,1],[xo+RAIL_W/2,0.85],[xo+RAIL_W/2,0]];
      c.rails.push(strip(n,6,(p,k)=>{
        const [o,head]=cols[k],x=pts[p][0]+nrm[p][0]*o,z=pts[p][1]+nrm[p][1]*o,y=top[p]+SLEEPER+0.02+(RAIL_H-0.02)*head;
        const col=k===2||k===3?STEEL:RUST;
        return[x,y,z,col.r,col.g,col.b];
      },3));
    }
    if(t.flags&RAIL.ELECTRIC){
      const contact=pts.map((p,i)=>new THREE.Vector3(p[0],top[i]+SLEEPER+RAIL_H+WIRE_H,p[1])),masts=[];
      for(let d=MAST_EVERY/2;d<along;d+=MAST_EVERY){
        const i=Math.min(n-1,alongs.findIndex(a=>a>=d)),[x,z]=pts[i],[nx,nz]=nrm[i],o=g/2+2.4;
        const mx=x+nx*o,mz=z+nz*o;
        if(hasMast(mx,mz)||crossing[i])continue;
        mastsAt.push([mx,mz]);masts.push(i);
        const base=surfaceAt(mx,mz)-0.2,arm=top[i]+SLEEPER+RAIL_H+WIRE_H+0.6;
        c.masts.push({at:[mx,base,mz],h:arm-base+0.6,arm:[x,arm,z],armY:arm,rot:Math.atan2(nx,nz)});
      }
      c.wires.push(contact.filter((_,i)=>i%3===0||i===n-1));
      const carrier=[];
      masts.forEach((m,k)=>{
        if(k===0)return;
        const a=masts[k-1],b=m;
        for(let i=a;i<=b;i+=2){const u=(i-a)/Math.max(1,b-a),sag=4*u*(1-u)*0.45;carrier.push(contact[i].clone().add(new THREE.Vector3(0,1.1-sag,0)));}
      });
      if(carrier.length>1)c.wires.push(carrier);
    }
  }
  for(const p of platforms){
    const ring=platformRing(p);
    if(ring.length<3)continue;
    const hs=ring.map(([x,z])=>surfaceAt(x,z)).sort((a,b)=>a-b),base=hs[0]-0.3,topY=hs[hs.length>>1]+BALLAST+0.25;
    chunk(ring[0]).plats.push({ring,base,top:topY});
  }

  const ballastMat=ballastMaterial(),railMat=railMaterial(),wireMat=wireMaterial(pixel);
  const mastMat=new THREE.MeshStandardMaterial({color:0x5d6166,roughness:0.6,metalness:0.4});
  const platMat=new THREE.MeshStandardMaterial({color:0xa7a49d,roughness:0.9});
  const mastGeo=new THREE.BoxGeometry(0.2,1,0.16);mastGeo.translate(0,0.5,0);
  const armGeo=new THREE.CylinderGeometry(0.03,0.03,1,8);armGeo.rotateZ(Math.PI/2);armGeo.translate(0.5,0,0);
  const mastGroups=[],near=[];
  for(const c of chunks.values()){
    const g=new THREE.Group();group.add(g);
    if(c.ballast.length){const m=new THREE.Mesh(merge(c.ballast,"aRail",3),ballastMat);m.receiveShadow=true;g.add(m);}
    if(c.rails.length){
      // Rails and far masts cast no shadow: under the sun's half-degree disc so thin a shadow blurs away within metres,
      // while the shadow map would draw it sharp on whatever stands far behind (a dark band across a facade).
      const m=new THREE.Mesh(merge(c.rails,"color",3),railMat);m.receiveShadow=true;g.add(m);
      m.geometry.computeBoundingBox();near.push({mesh:m,box:m.geometry.boundingBox,reach:RAIL_FADE*1.4+REACH_MARGIN});
    }
    if(c.wires.length){
      const m=new THREE.Mesh(wireGeometry(c.wires,0.007),wireMat);g.add(m);
      mastGroups.push({group:m,center:c.center});
    }
    if(c.masts.length){
      const mg=new THREE.Group(),poles=new THREE.InstancedMesh(mastGeo,mastMat,c.masts.length),arms=new THREE.InstancedMesh(armGeo,mastMat,c.masts.length);
      const o=new THREE.Object3D();
      c.masts.forEach((m,i)=>{
        o.position.set(...m.at);o.rotation.set(0,m.rot,0);o.scale.set(1,m.h,1);o.updateMatrix();poles.setMatrixAt(i,o.matrix);
        const dx=m.arm[0]-m.at[0],dz=m.arm[2]-m.at[2],len=Math.hypot(dx,dz);
        o.position.set(m.at[0],m.armY,m.at[2]);o.rotation.set(0,Math.atan2(-dz,dx),0);o.scale.set(len,1,1);o.updateMatrix();arms.setMatrixAt(i,o.matrix);
      });
      mg.add(poles,arms);g.add(mg);mastGroups.push({group:mg,center:c.center,casters:[poles,arms]});
    }
    for(const {ring,base,top} of c.plats){
      const shape=new THREE.Shape(ring.map(([x,z])=>new THREE.Vector2(x,-z)));
      const geo=new THREE.ExtrudeGeometry(shape,{depth:top-base,bevelEnabled:false});
      geo.rotateX(-Math.PI/2);geo.translate(0,base,0);
      const m=new THREE.Mesh(geo,platMat);m.castShadow=m.receiveShadow=true;g.add(m);
    }
  }
  return{
    group,
    tracks:tracks.length,
    update(x,z,camera,height){
      pixel.value=2*Math.tan(THREE.MathUtils.degToRad(camera.fov)/2)/Math.max(1,height);
      for(const m of mastGroups){
        const d=Math.hypot(m.center[0]-x,m.center[1]-z);
        m.group.visible=d<MAST_REACH+CHUNK*0.7;
        if(m.casters)for(const c of m.casters)c.castShadow=d<MAST_SHADOW+CHUNK*0.7;
      }
      // Rails past their fade have sunk under the ballast.
      const {x:cx,z:cz}=camera.position;
      for(const {mesh,box:{min,max},reach} of near)mesh.visible=Math.hypot(Math.max(min.x-cx,0,cx-max.x),Math.max(min.z-cz,0,cz-max.z))<reach;
    }
  };
}
