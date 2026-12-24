import * as THREE from "three";
import {smooth} from "../bake/gpx.js";
import {BUMP_PARS,grainTexture} from "./grain.js";
import {GROUND_PARS,groundDetailTexture,LAYER} from "./ground-detail.js";
import {SURFACE,RAIL_SURFACE,BRIDGE,TUNNEL,routeSurfaces,matchStreets} from "../bake/streets.js";
import {snapToTracks} from "../bake/rails.js";

const HALF=3,SHOULDER=0.8,LIFT=0.12,TEX_METERS=12;
// Half the ground the ridden road ribbon covers, shoulders included.
export const ROAD_COVER=HALF+SHOULDER;

function normals(line){
  return line.map((_,i)=>{
    const a=line[Math.max(0,i-1)],b=line[Math.min(line.length-1,i+1)];
    const dx=b[0]-a[0],dz=b[1]-a[1],l=Math.hypot(dx,dz)||1;
    return[-dz/l,dx/l];
  });
}

// Road centre heights that never dip below the rendered terrain across the carriageway.
export function roadHeights(line,surfaceAt,{half=HALF+SHOULDER*0.5,lift=LIFT}={}){
  const nrm=normals(line);
  const raw=line.map(([x,z],i)=>{
    const [nx,nz]=nrm[i];
    let h=-Infinity;
    for(const o of [-half,-half/2,0,half/2,half])h=Math.max(h,surfaceAt(x+nx*o,z+nz*o));
    return h+lift;
  });
  const soft=smooth(raw,3,2);
  return raw.map((h,i)=>Math.max(h,soft[i]));
}

// Data texture, not colour: red is a neutral grain (multiplies the road colour), green the white markings.
const BASELINE=50,COARSE=300,OUTLIER=10,BRIDGE_DIP=3,TUNNEL_RISE=5,SETTLE=1,MIN_SPAN=2,CONFIRM_SHARE=0.6;

// Bridges and tunnels: the terrain models are bare earth, so a road following them drops into every ravine and
// climbs over every tunnel's mountain, while the GPX elevation stays on the deck or in the bore. Where the drawn
// `heights` leave the `profile` (both per line point, same datum) by more than BRIDGE_DIP below or TUNNEL_RISE above
// their usual offset (a running median over ±BASELINE points of the gaps within OUTLIER m of a coarse ±COARSE
// median, so long tunnels and bridges do not drag it along), the span (grown until the gap settles within SETTLE
// m) follows the profile, blended into the offsets at both ends. Returns {heights, structures: [{kind, from, to}]}
// with point indices.
export function findStructures(heights,profile){
  const n=heights.length,dev=heights.map((h,i)=>h-profile[i]),out=heights.slice(),structures=[];
  const window=(i,r)=>dev.slice(Math.max(0,i-r),Math.min(n,i+r+1));
  const coarse=dev.map((_,i)=>i%10?null:median(window(i,COARSE)));
  const coarseAt=i=>coarse[Math.min(n-1,Math.round(i/10)*10)]??coarse[Math.floor(i/10)*10];
  const base=dev.map((_,i)=>{
    const c=coarseAt(i),near=[];
    for(let k=Math.max(0,i-BASELINE);k<=Math.min(n-1,i+BASELINE);k++)if(Math.abs(dev[k]-c)<OUTLIER)near.push(dev[k]);
    return near.length>BASELINE/4?median(near):c;
  });
  const gap=i=>dev[i]-base[i];
  for(let i=0;i<n;i++){
    const kind=gap(i)<-BRIDGE_DIP?"bridge":gap(i)>TUNNEL_RISE?"tunnel":null;
    if(!kind)continue;
    const away=k=>kind==="bridge"?gap(k)<-SETTLE:gap(k)>SETTLE;
    let from=i,to=i;
    while(from>0&&away(from-1))from--;
    while(to<n-1&&away(to+1))to++;
    from=Math.max(0,from-1);to=Math.min(n-1,to+1);
    if(to-from>=MIN_SPAN){
      for(let k=from;k<=to;k++)out[k]=profile[k]+dev[from]+(dev[to]-dev[from])*(k-from)/(to-from);
      structures.push({kind,from,to});
    }
    i=to;
  }
  return{heights:out,structures};
}

// A GPX profile from a coarse elevation model (Strava's, on a steep lake shore) can be tens of metres off, and
// findStructures then sees bridges and tunnels everywhere. Where OSM maps the way the line runs along over most of
// a span (`hits`, from matchStreets) it decides: a tunnel none of whose matched ways is a tunnel or gallery, or a
// bridge none of whose matched ways is a bridge, is dropped (an old pass road beside a tunnel still leaves the tunnel
// way matched). Rail stretches and unmapped spans are kept. Dropped spans take the terrain-following `ground`
// heights back.
export function confirmStructures({heights,structures},ground,hits){
  const out=heights.slice(),kept=[];
  for(const s of structures){
    const span=hits.slice(s.from,s.to+1),matched=span.filter(Boolean),share=matched.length/span.length;
    const rail=matched.some(h=>h.surface===RAIL_SURFACE),mapped=share>=CONFIRM_SHARE&&!rail;
    const wrong=mapped&&!matched.some(h=>h.flags&(s.kind==="tunnel"?TUNNEL:BRIDGE));
    if(!wrong){kept.push(s);continue;}
    for(let k=s.from;k<=s.to;k++)out[k]=ground[k];
  }
  return{heights:out,structures:kept};
}

function asphaltTexture(){
  const c=document.createElement("canvas");c.width=64;c.height=256;
  const g=c.getContext("2d");
  g.fillStyle="rgb(230,0,0)";g.fillRect(0,0,64,256);
  for(let i=0;i<2600;i++){const v=200+Math.random()*55|0;g.fillStyle=`rgb(${v},0,0)`;g.fillRect(Math.random()*64,Math.random()*256,1,1);}
  g.fillStyle="rgb(230,255,0)";g.fillRect(8,0,2,256);g.fillRect(54,0,2,256);
  g.fillRect(31,0,2,128);
  const t=new THREE.CanvasTexture(c);
  t.wrapS=THREE.ClampToEdgeWrapping;t.wrapT=THREE.RepeatWrapping;
  t.colorSpace=THREE.NoColorSpace;t.anisotropy=16;
  return t;
}

const GRAIN=0.9,LANE=1.5,EDGE=HALF+SHOULDER*0.6,ALONG=[-2,0,2],SMOOTH=2,REACH=60;
const ROAD=new THREE.Color("#3c3d40"),VERGE=new THREE.Color("#8a8070");
// Gravel and cobbles: their own colour until the photo tints them, the photo gain the terrain and the streets use
// (asphalt keeps the photo as is), a default width where the way has none, and how far along (points) the look
// and the width blend from one surface into the next.
const LOOSE_COLOR={[SURFACE.SETT]:new THREE.Color("#6e675d"),[SURFACE.GRAVEL]:new THREE.Color("#a08f76"),[RAIL_SURFACE]:new THREE.Color("#4d4740")};
const LOOSE_GAIN=1.5,LOOSE_WIDTH={[SURFACE.SETT]:5,[SURFACE.GRAVEL]:3},MIN_HALF=1.25,BLEND=2;
// On a railway the bike rides the sleepers: the rails' ballast and sleeper top (scene/rails.js) over the ground
// under a bed this half-wide.
const RAIL_LIFT=0.38,RAIL_HALF=1.4;
const loosePhoto=([r,g,b])=>r+g+b>120&&g-(r+b)/2<12;
const median=a=>{a.sort((p,q)=>p-q);return a[a.length>>1];};

// Grey, neither black shadow nor glare: what asphalt looks like from above (treetops over a forest road do not).
export const asphalt=([r,g,b])=>Math.max(r,g,b)-Math.min(r,g,b)<24&&g-(r+b)/2<6&&r+g+b>150&&r+g+b<600;

// Road and shoulder colours along the line from an aerial photo, `sample(x, z)` giving sRGB [r, g, b] or null:
// per point the median over both lanes (clear of the centre line) and a few metres along, then averaged along the
// route so cars and single-tree shadows don't show. Lanes hidden by trees take the asphalt of the nearest visible
// stretch (within REACH points). Gravel and cobbles (`surface` per point, SURFACE values, asphalt when missing)
// take the middle of the way and only reject deep shadow and greenery. Returns {road, shoulder}, one colour or null
// per point.
export function sampleRoadColors(line,sample,surface=[],only=null){
  const nrm=normals(line),n=line.length,road=new Array(n).fill(null),shoulder=new Array(n).fill(null);
  for(let i=0;i<n;i++){
    if(only&&!only[i])continue;
    const [x,z]=line[i],[nx,nz]=nrm[i],tx=nz,tz=-nx;
    const pick=(offsets,ok=()=>true)=>{
      const ch=[[],[],[]];
      for(const o of offsets)for(const a of ALONG){const c=sample(x+nx*o+tx*a,z+nz*o+tz*a);if(c&&ok(c))ch.forEach((l,k)=>l.push(c[k]));}
      return ch[0].length?ch.map(median):null;
    };
    if(surface[i]){road[i]=pick([-0.5,0.5],loosePhoto);shoulder[i]=pick([-EDGE,EDGE]);continue;}
    const lane=pick([-LANE,LANE]);
    road[i]=lane&&asphalt(lane)?lane:null;shoulder[i]=pick([-EDGE,EDGE]);
  }
  const seen=road.map(c=>!!c),kind=i=>surface[i]??SURFACE.ASPHALT;
  for(let i=0;i<n;i++)if(!seen[i]&&sampled(line[i],sample)){
    for(let k=1;k<=REACH;k++){const j=[i-k,i+k].find(j=>j>=0&&j<n&&seen[j]&&kind(j)===kind(i));if(j!==undefined){road[i]=road[j];break;}}
  }
  const soft=list=>list.map((c,i)=>{
    if(!c)return null;
    const sum=[0,0,0];let k=0;
    for(let j=Math.max(0,i-SMOOTH);j<=Math.min(n-1,i+SMOOTH);j++)if(list[j]){sum.forEach((_,q)=>sum[q]+=list[j][q]);k++;}
    return sum.map(v=>v/k);
  });
  return{road:soft(road),shoulder:soft(shoulder)};
}

const sampled=([x,z],sample)=>sample(x,z)!==null;

// An image's pixels, read once per image (the corridor photo tints every street and road laid while riding).
const pixelsOf=new WeakMap();
function pixels(image){
  let px=pixelsOf.get(image);
  if(!px){
    const c=document.createElement("canvas");c.width=image.width;c.height=image.height;
    const g=c.getContext("2d",{willReadFrequently:true});g.drawImage(image,0,0);
    px=g.getImageData(0,0,c.width,c.height);
    pixelsOf.set(image,px);
  }
  return px;
}

export function imageSampler(image,[rx,rz,rw,rh]){
  const {data,width:w,height:h}=pixels(image);
  return(x,z)=>{
    const u=Math.floor((x-rx)/rw*w),v=Math.floor((z-rz)/rh*h);
    if(u<0||v<0||u>=w||v>=h)return null;
    const k=(v*w+u)*4;
    return[data[k],data[k+1],data[k+2]];
  };
}

// Markings from the data texture, then the grain: aggregate, wear and patches tint the asphalt and become its
// height (the paint is smoother). Grain repeats every ~2.5 m across and 3 m along. Gravel and cobbles (vLoose: their
// weights) have no markings and take the streets' ground detail in world space instead.
// Winter (scene/snow.js): the carriageway is cleared and wet, snow banked along its edges and on the shoulders;
// gravel and cobbles stay mostly white.
const SNOW_ROAD=/* glsl */`
  float snowRoad;
  {
    float e=abs(vMapUv.x-0.5)*2.0,n=snowNoise(mod(vRWorld.xz,2048.0)/3.0);
    snowRoad=max(smoothstep(0.68,0.8,e+(n-0.5)*0.12),clamp(vLoose.x+vLoose.y,0.0,1.0)*smoothstep(0.2,0.45,n));
  }
`;

const MARKINGS=/* glsl */`
  float roadH;
  vec3 roadD=vec3(0.0);
  {
    vec4 tRoad=texture2D(map,vMapUv);
    vec4 tG=texture2D(uGrain,vMapUv*vec2(3.0,4.0));
    float lane=1.0-smoothstep(0.08,0.2,abs(abs(vMapUv.x-0.5)-0.25)),loose=clamp(vLoose.x+vLoose.y,0.0,1.0);
    vec3 asphalt=diffuseColor.rgb*tRoad.r*(0.9+0.2*tG.b)*mix(1.0,0.93,lane*tG.g)*(0.9+0.2*tG.r);
    vec2 gw=vRWorld.xz,gdx=dFdx(gw),gdy=dFdy(gw);
    if(vLoose.x>0.01)roadD+=vLoose.x*groundLayer(gw,gdx,gdy,${LAYER.SETT});
    if(vLoose.y>0.01)roadD+=vLoose.y*groundLayer(gw,gdx,gdy,${LAYER.GRAVEL});
    vec3 dirt=diffuseColor.rgb*${GRAIN.toFixed(2)}*(0.9+0.2*tG.b)*(0.95+0.1*tG.g)*exp2(roadD.x);
    diffuseColor.rgb=mix(mix(asphalt,dirt,loose),vec3(1.0)*(0.94+0.06*tG.r),tRoad.g*(1.0-loose));
    roadH=mix(0.007*tG.r+0.0012*tG.g,0.001*tG.r,tRoad.g)*(1.0-loose);
  }
`;

const ROAD_BUMP=/* glsl */`
  normal=bumpNormal(normal,roadH);
  normal=normalize(normal+(viewMatrix*vec4(roadD.y,0.0,roadD.z,0.0)).xyz);
`;

// The ridden line laid out: `line` (rail stretches snapped onto their track), heights (bridges and tunnels found
// against the GPX `profile` when there is one), its structures, per-point surfaces (routeSurfaces over `streets`
// and the `rails` tracks) and `onRail` per point, where the heights are the track bed's.
export function layRoute(baked,surfaceAt,{profile=null,streets=null,rails=[]}={}){
  const lay=(h,hits)=>{
    if(!profile)return{heights:h,structures:[]};
    const found=findStructures(h,profile);
    return hits?confirmStructures(found,h,hits):found;
  };
  let line=baked,hits=streets?.length?matchStreets(line,streets,rails):null,{heights,structures}=lay(roadHeights(line,surfaceAt),hits);
  const tunnels=structures.filter(st=>st.kind==="tunnel");
  const surfaces=streets||rails.length?routeSurfaces(line,streets??[],{tunnels,rails,hits}):[];
  const onRail=line.map((_,i)=>surfaces[i]?.surface===RAIL_SURFACE);
  if(onRail.some(Boolean)){
    line=snapToTracks(baked,rails,onRail);
    const road=roadHeights(line,surfaceAt),bed=roadHeights(line,surfaceAt,{half:RAIL_HALF,lift:RAIL_LIFT});
    ({heights,structures}=lay(road.map((h,i)=>onRail[i]?bed[i]:h),streets?.length?matchStreets(line,streets,rails):null));
  }
  return{line,heights,structures,surfaces,onRail};
}

const boxSmooth=(a,r)=>a.map((_,i)=>{let s=0,k=0;for(let j=Math.max(0,i-r);j<=Math.min(a.length-1,i+r);j++){s+=a[j];k++;}return s/k;});

// Ribbon along the ridden route with shoulders sloping down into the ground, coloured like the road in the aerial
// photos: `tint(image, rect)` recolours the part an image covers ([x, z, width, depth] in the scene).
// `structures` (see findStructures): bridge and tunnel spans keep their shoulders at the deck instead of sloping to
// the ground. `surfaces` (routeSurfaces, per point {surface, width} or null): gravel and cobbled stretches are drawn
// at their way's width, unmarked, in their own material; asphalt keeps the full marked road. On a railway the rails
// layer draws the track and the ribbon is left out, except in tunnels (no track baked there): a ballast bed.
// `before`, the road this one replaces (laid again as more of the course came in): where a point kept its surface
// it keeps the colour the photos gave it; `fresh` marks the others, the only ones `tint(…, fresh)` then paints.
export function createRoad(line,heights,surfaceAt,structures=[],surfaces=[],{before=null}={}){
  const nrm=normals(line),n=line.length,us=[0,6/64,58/64,1],tunnel=new Uint8Array(n);
  for(const {kind:k,from,to} of structures)if(k==="tunnel")tunnel.fill(1,from,to+1);
  const kind=line.map((_,i)=>surfaces[i]?.surface??SURFACE.ASPHALT),rail=i=>kind[i]===RAIL_SURFACE&&!tunnel[i];
  const halves=boxSmooth(kind.map((k,i)=>k===SURFACE.ASPHALT?HALF:k===RAIL_SURFACE?RAIL_HALF:Math.min(HALF,Math.max(MIN_HALF,(surfaces[i].width??LOOSE_WIDTH[k])/2))),BLEND+1);
  const sett=boxSmooth(kind.map(k=>+(k===SURFACE.SETT)),BLEND),gravel=boxSmooth(kind.map(k=>+(k===SURFACE.GRAVEL||k===RAIL_SURFACE)),BLEND);
  const ballast=boxSmooth(kind.map(k=>+(k===RAIL_SURFACE)),BLEND);
  const pos=new Float32Array(n*4*3),uv=new Float32Array(n*4*2),col=new Float32Array(n*4*3),loose=new Float32Array(n*4*2);
  const base=new THREE.Color(),part=new THREE.Color();
  for(let i=0;i<n;i++){
    base.copy(ROAD).multiplyScalar(1-sett[i]-gravel[i]).add(part.copy(LOOSE_COLOR[SURFACE.SETT]).multiplyScalar(sett[i]))
      .add(part.copy(LOOSE_COLOR[SURFACE.GRAVEL]).multiplyScalar(gravel[i]-ballast[i])).add(part.copy(LOOSE_COLOR[RAIL_SURFACE]).multiplyScalar(ballast[i]));
    for(let k=0;k<4;k++){col.set((k===0||k===3?VERGE:base).toArray().map(v=>v/GRAIN),(i*4+k)*3);loose.set([sett[i],gravel[i]],(i*4+k)*2);}
  }
  let fresh=null;
  if(before?.kind.length===n){
    fresh=new Uint8Array(n);
    for(let i=0;i<n;i++){if(before.kind[i]===kind[i]&&before.tinted[i])col.set(before.col.subarray(i*12,i*12+12),i*12);else fresh[i]=1;}
  }
  const tinted=fresh?Uint8Array.from(fresh,f=>1-f):new Uint8Array(n);
  const deck=new Uint8Array(n);
  for(const {from,to} of structures)deck.fill(1,from,to+1);
  let along=0;
  for(let i=0;i<n;i++){
    if(i)along+=Math.hypot(line[i][0]-line[i-1][0],line[i][1]-line[i-1][1]);
    const [x,z]=line[i],[nx,nz]=nrm[i],h=halves[i];
    [-h-SHOULDER,-h,h,h+SHOULDER].forEach((o,k)=>{
      const px=x+nx*o,pz=z+nz*o,edge=k===0||k===3;
      const y=edge?deck[i]?heights[i]-0.05:Math.min(heights[i]-0.25,surfaceAt(px,pz)-0.05):heights[i];
      pos.set([px,y,pz],(i*4+k)*3);
      uv.set([us[k],along/TEX_METERS],(i*4+k)*2);
    });
  }
  const idx=new Uint32Array((n-1)*3*6);let q=0;
  for(let i=0;i<n-1;i++)for(let k=0;k<3;k++){
    if(rail(i)&&rail(i+1))continue;
    const a=i*4+k,b=a+1,c=a+4,d=c+1;
    idx.set([a,b,c,b,d,c],q);q+=6;
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute("position",new THREE.BufferAttribute(pos,3));
  g.setAttribute("uv",new THREE.BufferAttribute(uv,2));
  g.setAttribute("color",new THREE.BufferAttribute(col,3));
  g.setAttribute("aLoose",new THREE.BufferAttribute(loose,2));
  g.setIndex(new THREE.BufferAttribute(idx.subarray(0,q),1));
  g.computeVertexNormals();
  const mat=new THREE.MeshStandardMaterial({map:asphaltTexture(),vertexColors:true,roughness:0.85,metalness:0}),grain=grainTexture();
  mat.defines={SNOW_MASK:"snowRoad",SNOW_WET:""};
  mat.onBeforeCompile=sh=>{
    sh.uniforms.uGrain={value:grain};sh.uniforms.uGround={value:groundDetailTexture()};
    sh.vertexShader=sh.vertexShader.replace("#include <common>","#include <common>\nattribute vec2 aLoose;\nvarying vec2 vLoose;\nvarying vec3 vRWorld;")
      .replace("#include <begin_vertex>","#include <begin_vertex>\nvLoose=aLoose;\nvRWorld=(modelMatrix*vec4(transformed,1.0)).xyz;");
    sh.fragmentShader=sh.fragmentShader.replace("#include <common>","#include <common>\nuniform sampler2D uGrain;\nvarying vec2 vLoose;\nvarying vec3 vRWorld;\n"+BUMP_PARS+GROUND_PARS)
      .replace("#include <map_fragment>","").replace("#include <color_fragment>","#include <color_fragment>\n"+MARKINGS+SNOW_ROAD)
      .replace("#include <normal_fragment_maps>","#include <normal_fragment_maps>\n"+ROAD_BUMP);
  };
  const mesh=new THREE.Mesh(g,mat);
  mesh.receiveShadow=true;
  const c=new THREE.Color();
  return{
    mesh,kind,col,tinted,fresh,
    tint(image,rect,only=null){
      const {road,shoulder}=sampleRoadColors(line,imageSampler(image,rect),kind,only);
      for(let i=0;i<n;i++)for(let k=0;k<4;k++){
        const edge=k===0||k===3,rgb=(edge?shoulder:road)[i];
        if(!rgb||kind[i]===RAIL_SURFACE)continue;
        tinted[i]=1;
        c.setRGB(rgb[0]/255,rgb[1]/255,rgb[2]/255,THREE.SRGBColorSpace);
        if(!edge&&kind[i])c.multiplyScalar(LOOSE_GAIN).lerp(LOOSE_COLOR[kind[i]],0.15);
        col.set(c.toArray().map(v=>v/GRAIN),(i*4+k)*3);
      }
      g.attributes.color.needsUpdate=true;
    }
  };
}
