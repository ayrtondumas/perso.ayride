import * as THREE from "three";
import {distanceTo,sampleBilinear} from "../bake/terrain.js";
import {GROUND_PARS,groundDetailTexture} from "./ground-detail.js";
import {asset} from "../asset.js";
import {SECTIONED as SECTIONED_STAGES} from "../bake/course.js";
import {bakeSection,sectionFile,TILE_CLAIM} from "../bake/sections.js";
import {stageLayout,sectionsOf} from "../course/stream.js";

// Rugged relief added to the coarse terrain away from the route: up to RELIEF m on steep ground, fading in between
// RELIEF_FROM and RELIEF_FULL m from the route (the 2 m lidar tiles and everything placed on them live closer in).
const RELIEF=7,RELIEF_FROM=900,RELIEF_FULL=1500,ROUTE_CELL=50;
const rhash=(i,j)=>{const v=Math.sin(i*127.1+j*311.7)*43758.5453;return v-Math.floor(v);};
const rnoise=(x,z)=>{const i=Math.floor(x),j=Math.floor(z),fx=x-i,fz=z-j,sx=fx*fx*(3-2*fx),sz=fz*fz*(3-2*fz);
  return(rhash(i,j)*(1-sx)+rhash(i+1,j)*sx)*(1-sz)+(rhash(i,j+1)*(1-sx)+rhash(i+1,j+1)*sx)*sz;};
// Ridged two-octave noise (sharp crests), about -0.5..0.5.
const relief=(x,z)=>{const r=a=>1-Math.abs(a*2-1);return 0.65*(r(rnoise(x/260,z/260))-0.5)+0.35*(r(rnoise(x/95+11,z/95+7))-0.5);};

const RING=16,RING_REACH=1.6,SPARSE=80,DENSE_X=40,DENSE_Z=30,CORRIDOR=2200,CHUNK_CELLS=48;

// A baked region or course: the whole-course data, then its parts (bake/sections.js): the stages baked for the
// whole course in one part (k null), and one part per baked section listed in `sections` (all of them when the bake
// is complete). `globals` lists the whole-course stages baked while riding that are already in.
export async function loadRegion(id,{resolve=f=>asset("terrain/"+id+"/"+f),fetchImpl=fetch,sections=null}={}){
  const url=resolve;
  const res=await fetchImpl(url("meta.json"));
  if(!res.ok)throw new Error("No baked terrain for region “"+id+"”.");
  const meta=await res.json();
  const [hb,sb]=await Promise.all(["height.u16",meta.ground?null:"shore.i16"].map(f=>f&&fetchImpl(url(f)).then(r=>r.arrayBuffer())));
  const raw=new Uint16Array(hb),{offset,scale}=meta.heightEncoding;
  const heights=new Float32Array(raw.length);
  for(let i=0;i<raw.length;i++)heights[i]=raw[i]*scale+offset;
  const loader=new THREE.TextureLoader();
  const image=async key=>{
    const info=key==="horizon"?meta.horizon?.imagery:meta.imagery?.[key];
    if(!info)return null;
    const t=await loader.loadAsync(url(info.file));
    t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=16;t.flipY=false;t.needsUpdate=true;
    return{texture:t,rect:new THREE.Vector4(...info.rect)};
  };
  const raw16=async file=>{const r=await fetchImpl(url(file));return r.ok?new Uint16Array(await r.arrayBuffer()):null;};
  const late=LATE_STAGES.filter(s=>!meta.ground||stageLayout(meta,s)!=="none");
  const [overview,detail,globals]=await Promise.all([image("overview"),image("detail"),loadGlobal(meta,url,late,{fetchImpl})]);
  const horizon=meta.horizon?await Promise.all([raw16("horizon.u16"),image("horizon")]).then(([h,im])=>h&&{...meta.horizon,heights:Float32Array.from(h,v=>v*scale+offset),imagery:im}):null;
  const list=(sections??(meta.parts?sectionsOf(meta).ranges.map((_,k)=>k):[])).map(s=>typeof s==="number"?{k:s,mode:"all"}:s);
  const parts=(await Promise.all([loadPart(meta,url,null,{fetchImpl}),...list.map(({k,mode})=>loadPart(meta,url,k,{fetchImpl,mode}))])).filter(Boolean);
  return{meta,heights,shore:sb?new Float32Array(new Int16Array(sb)):null,imagery:overview?{overview,detail}:null,horizon,...globals,globals:late,parts};
}

// Whole-course stages that can come in while riding.
export const LATE_STAGES=["canopy","dams"];

// The data of whole-course stages baked while riding (LATE_STAGES): {canopy, dams}.
export async function loadGlobal(meta,url,stages,{fetchImpl=fetch}={}){
  const get=async(file,Type)=>{const r=await fetchImpl(url(file));return r.ok?new Type(await r.arrayBuffer()):null;};
  const out={};
  if(stages.includes("canopy")&&meta.canopy?.available){
    const [heights,mixture]=await Promise.all([get("canopy.u8",Uint8Array),get("canopy-mix.u8",Uint8Array)]);
    if(heights)out.canopy={...meta.canopy,heights,mixture};
  }
  if(stages.includes("dams")&&meta.dams?.count)out.dams=await get("dams.f32",Float32Array);
  return out;
}

// One part of a course: the stages baked for the whole course (k null), or section k of the stages baked by
// section; `mode` "ground" (detail tiles, land cover, lakes), "things" (the rest) or "all". Detail heights stay as
// stored (u16, see HEIGHT_ENCODING); `detail.image(t)` is tile t's photo. Null when the part has nothing.
export async function loadPart(meta,url,k,{fetchImpl=fetch,mode="all"}={}){
  const whole=k==null,course=!!meta.ground,soil=mode!=="things",above=mode!=="ground";
  const has=stage=>!course?whole:whole?stageLayout(meta,stage)==="whole":stageLayout(meta,stage)==="sections"&&!!meta.parts[stage].done[k];
  const info=(stage,key)=>whole?meta[key]:meta.parts[stage].done[k];
  const file=f=>whole?f:sectionFile(f,k);
  const get=async(f,Type)=>{const r=await fetchImpl(url(file(f)));return r.ok?new Type(await r.arrayBuffer()):null;};
  const stages=SECTIONED_STAGES.filter(has);
  if(!stages.length)return null;
  const d=has("detail")&&info("detail","detail")?.available!==false?info("detail","detail"):null;
  const lc=has("landcover")?info("landcover","landcover"):null;
  const osm=has("osm")&&info("osm","osm");
  const vhm=has("trees")&&info("trees","treesVhm");
  const b3d=has("buildings3d")&&info("buildings3d","buildings3d");
  const streetsInfo=has("streets")&&info("streets","streets"),railsInfo=has("rails")&&info("rails","rails");
  // The tiles the land cover raster covers: this part's detail tiles, or (land cover rebaked by section over a
  // whole-course detail bake) the whole bake's tiles this section claims.
  const coverTiles=()=>{
    if(d)return d.tiles;
    const all=meta.detail?.available?meta.detail:null;
    if(whole||!all)return null;
    const sec=bakeSection(meta.route,sectionsOf(meta).ranges,k);
    return all.tiles.filter(([i,j])=>sec.owns([(i+0.5)*all.size,(j+0.5)*all.size],TILE_CLAIM));
  };
  const [detailHeights,buildings3d,buildings,trees,treesVhm,cover,vines,plants,lakes,streets,rails]=await Promise.all([
    soil&&d?.tiles?.length?get("detail-heights.u16",Uint16Array):null,
    above&&b3d?.available&&b3d.buildings!==0?fetchImpl(url(file("buildings3d.bin"))).then(r=>r.ok?r.arrayBuffer():null):null,
    above&&osm&&osm.buildings!==0?get("buildings.f32",Float32Array):null,
    above&&osm&&osm.trees!==0?get("trees.f32",Float32Array):null,
    above&&vhm?.available&&vhm.trees!==0?get("trees-vhm.f32",Float32Array):null,
    soil&&lc?.available&&lc.cell?get("landcover.u8",Uint8Array):null,
    above&&lc?.available&&lc.vines!==0?get("vines.f32",Float32Array):null,
    above&&lc?.available&&lc.plants!==0?get("plants.f32",Float32Array):null,
    soil&&lc?.available&&lc.lakes?get("lakes.f32",Float32Array):null,
    above&&streetsInfo?.count?get("streets.f32",Float32Array):null,
    above&&(railsInfo?.tracks||railsInfo?.platforms)?get("rails.f32",Float32Array):null
  ]);
  const tiles=cover&&coverTiles();
  return{
    k,stages,mode,
    detail:detailHeights&&{size:d.size,cell:d.cell,tiles:d.tiles,imagery:d.imagery??[],heights:detailHeights,encoding:meta.heightEncoding,image:t=>url(file(`detail-${t}.jpg`))},
    cover:cover&&tiles?{tiles,data:cover,cell:lc.cell}:null,
    buildings3d,buildings,trees,treesVhm,vhmCorridor:vhm?.available?vhm.corridor??0:0,
    plants,vines,vineStride:lc?.vineStride??4,lakes,streets,rails
  };
}

export function createSampler({meta,heights}){
  const {width:w,height:h,metersPerPixel:cell,extent}=meta;
  return(x,z)=>{
    const fx=Math.min(w-1,Math.max(0,(x+extent[0]/2)/cell)),fz=Math.min(h-1,Math.max(0,(z+extent[1]/2)/cell));
    const x0=Math.floor(fx),z0=Math.floor(fz),x1=Math.min(w-1,x0+1),z1=Math.min(h-1,z0+1),tx=fx-x0,tz=fz-z0;
    const a=heights[z0*w+x0],b=heights[z0*w+x1],c=heights[z1*w+x0],d=heights[z1*w+x1];
    return(a*(1-tx)+b*tx)*(1-tz)+(c*(1-tx)+d*tx)*tz;
  };
}

// Dense spacing inside [d0,d1] (the sailing corridor), sparse elsewhere, then a stretched ring past the data.
function axis(half,cell,d0,d1,dense){
  const snap=v=>Math.round(v/cell)*cell;
  const inner=[-half];
  while(inner[inner.length-1]<half){
    const v=inner[inner.length-1],step=v>=d0&&v<d1?dense:SPARSE;
    inner.push(Math.min(half,snap(v+step)));
  }
  const ring=[];
  for(let i=1;i<=RING;i++)ring.push(half+half*RING_REACH*Math.pow(i/RING,1.6));
  return[...ring.slice().reverse().map(v=>-v),...inner,...ring];
}

// Distance to the route on a ROUTE_CELL grid over `extent` (a distance transform, once), sampled bilinearly: a
// segment search per vertex out to RELIEF_FULL took most of a course's load time.
function routeDistanceField(route,extent){
  const w=Math.ceil(extent[0]/ROUTE_CELL),h=Math.ceil(extent[1]/ROUTE_CELL),seed=new Uint8Array(w*h);
  const mark=(x,z)=>{
    const i=Math.floor((x+extent[0]/2)/ROUTE_CELL),j=Math.floor((z+extent[1]/2)/ROUTE_CELL);
    if(i>=0&&j>=0&&i<w&&j<h)seed[j*w+i]=1;
  };
  for(let s=0;s<route.length-1;s++){
    const [ax,az]=route[s],[bx,bz]=route[s+1],steps=Math.ceil(Math.hypot(bx-ax,bz-az)/(ROUTE_CELL/2));
    for(let k=0;k<=steps;k++)mark(ax+(bx-ax)*k/steps,az+(bz-az)*k/steps);
  }
  const d=distanceTo(seed,w,h);
  return(x,z)=>sampleBilinear(d,w,h,(x+extent[0]/2)/ROUTE_CELL,(z+extent[1]/2)/ROUTE_CELL)*ROUTE_CELL;
}

function gridIndex(nx,i0,i1,j0,j1){
  const idx=new Uint32Array((i1-i0)*(j1-j0)*6);let k=0;
  for(let j=j0;j<j1;j++)for(let i=i0;i<i1;i++){
    const a=j*nx+i,b=a+1,c=a+nx,d=c+1;
    idx.set([a,c,b,b,c,d],k);k+=6;
  }
  return idx;
}

function lowerBound(a,v){
  let lo=0,hi=a.length-1;
  while(hi-lo>1){const m=(lo+hi)>>1;if(a[m]<=v)lo=m;else hi=m;}
  return lo;
}

// Normals of the height grid as a texture; `into` (with a pixel rect [i0, j0, i1, j1]) redoes that part of one.
function normalTexture({meta,heights},into=null,[i0,j0,i1,j1]=[0,0,meta.width-1,meta.height-1]){
  const {width:w,height:h,metersPerPixel:cell}=meta,data=into?.image.data??new Uint8Array(w*h*4);
  const H=(i,j)=>heights[Math.min(h-1,Math.max(0,j))*w+Math.min(w-1,Math.max(0,i))];
  for(let j=Math.max(0,j0);j<=Math.min(h-1,j1);j++)for(let i=Math.max(0,i0);i<=Math.min(w-1,i1);i++){
    const dx=(H(i+1,j)-H(i-1,j))/(2*cell),dz=(H(i,j+1)-H(i,j-1))/(2*cell);
    const l=Math.hypot(dx,1,dz),k=(j*w+i)*4;
    data[k]=(-dx/l*0.5+0.5)*255;data[k+1]=(1/l*0.5+0.5)*255;data[k+2]=(-dz/l*0.5+0.5)*255;data[k+3]=255;
  }
  if(into){into.needsUpdate=true;return into;}
  const t=new THREE.DataTexture(data,w,h);
  t.generateMipmaps=true;t.minFilter=THREE.LinearMipmapLinearFilter;t.magFilter=THREE.LinearFilter;
  t.anisotropy=8;t.needsUpdate=true;
  return t;
}

function shoreTexture({meta,shore}){
  const half=new Uint16Array(shore.length);
  for(let i=0;i<shore.length;i++)half[i]=THREE.DataUtils.toHalfFloat(shore[i]);
  const t=new THREE.DataTexture(half,meta.width,meta.height,THREE.RedFormat,THREE.HalfFloatType);
  t.minFilter=t.magFilter=THREE.LinearFilter;t.needsUpdate=true;
  return t;
}

export const MAX_HOLES=48;

const NO_MASK=new THREE.DataTexture(new Uint8Array(4),1,1);NO_MASK.needsUpdate=true;
const NO_WATER=new THREE.DataTexture(new Uint8Array(1),1,1,THREE.RedFormat);NO_WATER.needsUpdate=true;

// Where a terrain layer must not draw: up to MAX_HOLES rects, plus an optional per-tile mask (1 = covered).
export const holeUniforms=()=>({
  uHoles:{value:Array.from({length:MAX_HOLES},()=>new THREE.Vector4())},uHoleCount:{value:0},
  uMask:{value:NO_MASK},uMaskInfo:{value:new THREE.Vector4()},uMaskCell:{value:0}
});

// Tunnel bores near the rider, shared by every terrain material: the ground inside a bore's arch is not drawn, so
// portals open into it. Segments: (ax, az, bx, bz); heights: (road y at a, at b, half width, arch height).
export const MAX_TUNNEL=48;
export const TUNNELS={uTunnelSeg:{value:Array.from({length:MAX_TUNNEL},()=>new THREE.Vector4())},
  uTunnelY:{value:Array.from({length:MAX_TUNNEL},()=>new THREE.Vector4())},uTunnelCount:{value:0}};

const SHADE_PARS=/* glsl */`
uniform vec4 uTunnelSeg[${MAX_TUNNEL}];
uniform vec4 uTunnelY[${MAX_TUNNEL}];
uniform int uTunnelCount;
varying vec3 vTWorld;
#ifdef TERRAIN_VNORMAL
varying vec3 vTNormal;
#endif
#ifdef TERRAIN_COVER
uniform sampler2D uCover;
uniform sampler2D uWater;
uniform vec4 uCoverRect;
#endif
#ifdef TERRAIN_HOLES
uniform vec4 uHoles[${MAX_HOLES}];
uniform int uHoleCount;
uniform sampler2D uMask;
uniform vec4 uMaskInfo;
uniform float uMaskCell;
#endif
uniform float uWaterLevel;
#ifdef TERRAIN_IMAGERY
uniform sampler2D uOverview;
uniform sampler2D uDetail;
uniform vec4 uOverviewRect;
uniform vec4 uDetailRect;
uniform float uImageryGain;
#endif
float thash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float tnoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
  return mix(mix(thash(i),thash(i+vec2(1,0)),f.x),mix(thash(i+vec2(0,1)),thash(i+1.0),f.x),f.y);}
// Value noise and its exact gradient: (value, d/dx, d/dy).
vec3 tnoiseD(vec2 p){
  vec2 i=floor(p),f=fract(p),u=f*f*(3.0-2.0*f),du=6.0*f*(1.0-f);
  float a=thash(i),b=thash(i+vec2(1,0)),c=thash(i+vec2(0,1)),d=thash(i+1.0),k=a-b-c+d;
  return vec3(a+(b-a)*u.x+(c-a)*u.y+k*u.x*u.y,du.x*(b-a+k*u.y),du.y*(c-a+k*u.x));
}
#ifdef TERRAIN_FAR
float tfbm(vec2 p){float s=0.0,a=0.5;for(int i=0;i<5;i++){s+=a*tnoise(p);p=p*2.03+vec2(17.1,9.7);a*=0.5;}return s;}
#endif
`;
const SHADE=/* glsl */`
  for(int i=0;i<${MAX_TUNNEL};i++){
    if(i>=uTunnelCount)break;
    vec4 sg=uTunnelSeg[i],ty=uTunnelY[i];
    vec2 ab=sg.zw-sg.xy;
    float t=clamp(dot(vTWorld.xz-sg.xy,ab)/max(dot(ab,ab),1e-4),0.0,1.0),o=length(vTWorld.xz-sg.xy-ab*t)/(ty.z+0.4);
    if(o<1.0){float yr=mix(ty.x,ty.y,t);if(vTWorld.y>yr-1.5&&vTWorld.y<yr+(ty.w+0.4)*sqrt(1.0-o*o))discard;}
  }
#ifdef TERRAIN_HOLES
  for(int i=0;i<${MAX_HOLES};i++){
    if(i>=uHoleCount)break;
    vec4 r=uHoles[i];
    if(vTWorld.x>r.x&&vTWorld.x<r.z&&vTWorld.z>r.y&&vTWorld.z<r.w)discard;
  }
  if(uMaskCell>0.0){
    vec2 ij=floor(vTWorld.xz/uMaskCell)-uMaskInfo.xy;
    if(ij.x>=0.0&&ij.y>=0.0&&ij.x<uMaskInfo.z&&ij.y<uMaskInfo.w&&texture2D(uMask,(ij+0.5)/uMaskInfo.zw).r>0.5)discard;
  }
#endif
#ifdef TERRAIN_FAR
  // Generated relief on the coarse terrain: layered noise bumps plus strata on steep ground, fading in with distance.
  {
    float far=smoothstep(400.0,2500.0,length(vTWorld-cameraPosition));
    if(far>0.0){
      vec2 fp=mod(vTWorld.xz,8192.0);
      float hN=tfbm(fp*0.012)*38.0+tfbm(fp*0.05)*7.0;
      vec3 fN=normalize(cross(dFdx(vTWorld),dFdy(vTWorld)));
      float steep=1.0-fN.y*fN.y;
      hN+=sin(vTWorld.y*0.22+tnoise(fp*0.01)*6.0)*3.0*steep;
      vec2 dH=vec2(dFdx(hN),dFdy(hN))*far;
      vec3 sx=dFdx(-vViewPosition),sy=dFdy(-vViewPosition),R1=cross(sy,normal),R2=cross(normal,sx);
      float det=dot(sx,R1);
      normal=normalize(abs(det)*normal-sign(det)*(dH.x*R1+dH.y*R2));
    }
  }
#endif
#ifndef TERRAIN_FLAT
  // Near relief: broad swells and hummocks (60, 22 and 8 m) tilting the normal by the noise's exact gradient (no
  // screen derivatives, so it is stable in motion), rougher on steep ground. Each octave fades out with distance
  // before it gets down to a dozen pixels.
  {
    vec2 q=mod(vTWorld.xz,4096.0);
    float camD=length(vTWorld-cameraPosition);
    vec3 gN=normalize(cross(dFdx(vTWorld),dFdy(vTWorld)));
    float steep=clamp((1.0-abs(gN.y))*3.0,0.0,1.0);
    vec2 g=tnoiseD(q/60.0).yz/60.0*2.6*(1.0-smoothstep(1500.0,3600.0,camD))
      +tnoiseD(q/22.0+7.1).yz/22.0*(0.9+0.9*steep)*(1.0-smoothstep(550.0,1300.0,camD))
      +tnoiseD(q/8.0+3.3).yz/8.0*(0.25+0.45*steep)*(1.0-smoothstep(200.0,480.0,camD));
    normal=normalize(normal-(viewMatrix*vec4(g.x,0.0,g.y,0.0)).xyz);
  }
#endif
#ifdef TERRAIN_FLAT
  vec3 wN=normalize(cross(dFdx(vTWorld),dFdy(vTWorld)));if(wN.y<0.0)wN=-wN;
#elif defined(TERRAIN_VNORMAL)
  vec3 wN=normalize(vTNormal);
#else
  vec3 wN=normalize(texture2D(normalMap,vNormalMapUv).xyz*2.0-1.0);
#endif
  float alt=vTWorld.y+uWaterLevel,slope=1.0-wN.y,y=vTWorld.y;
  float n1=tnoise(vTWorld.xz*0.004),n2=tnoise(vTWorld.xz*0.035);
  vec3 c=mix(vec3(0.16,0.24,0.08),vec3(0.30,0.31,0.12),smoothstep(0.3,0.7,n1));
  c=mix(c,vec3(0.07,0.12,0.05),smoothstep(700.0,1100.0,alt+n1*250.0));
  c=mix(c,vec3(0.30,0.28,0.26),smoothstep(0.35,0.6,slope+n2*0.15));
  c=mix(c,vec3(0.32,0.30,0.28),smoothstep(1700.0,2000.0,alt+n1*200.0));
  c=mix(c,vec3(0.92,0.94,0.98),smoothstep(2150.0,2350.0,alt+n1*250.0)*(1.0-smoothstep(0.5,0.75,slope)));
  c=mix(c,vec3(0.52,0.47,0.36),1.0-smoothstep(0.5,4.0,y+n2*1.5));
  c*=0.85+0.3*n2;
#ifdef TERRAIN_IMAGERY
  vec2 ou=(vTWorld.xz-uOverviewRect.xy)/uOverviewRect.zw;
  vec3 img=texture2D(uOverview,clamp(ou,0.0,1.0)).rgb;
  vec2 du=(vTWorld.xz-uDetailRect.xy)/uDetailRect.zw;
  float dIn=smoothstep(0.0,0.015,min(min(du.x,1.0-du.x),min(du.y,1.0-du.y)));
  img=mix(img,texture2D(uDetail,clamp(du,0.0,1.0)).rgb,dIn);
  c=mix(c,img*uImageryGain,smoothstep(0.0,0.03,min(min(ou.x,1.0-ou.x),min(ou.y,1.0-ou.y))));
#endif
  c=mix(c,vec3(0.26,0.28,0.22),1.0-smoothstep(-2.0,0.0,y));
#ifdef TERRAIN_IMAGERY
  // Ground detail near the rider: tiling materials chosen by the land cover where it is mapped, else by the photo's
  // colour (green: meadow, grey: asphalt, otherwise soil), brightening and darkening the photo (in stops, so the
  // average stays) and tilting the normal. Projected from above and, on steep ground, from the sides (triplanar),
  // so banks are not streaked. The textures are mipmapped: the detail averages away instead of shimmering.
  float camD=length(vTWorld-cameraPosition),near=1.0-smoothstep(250.0,600.0,camD);
  vec2 gw=vTWorld.xz,gdx=dFdx(gw),gdy=dFdy(gw),gx=vTWorld.zy,gxdx=dFdx(gx),gxdy=dFdy(gx),gz=vTWorld.xy,gzdx=dFdx(gz),gzdy=dFdy(gz);
  float wet=0.0;
#ifdef TERRAIN_COVER
  // Rivers (never flattened like lakes): the terrain's own sloping surface turns to water, darker and bluer with a
  // glossy sky reflection and a gentle swell near the rider.
  wet=texture2D(uWater,(vTWorld.xz-uCoverRect.xy)/uCoverRect.zw).r;
  if(wet>0.0){
    c=mix(c,c*vec3(0.5,0.62,0.7),wet*0.85);
    roughnessFactor=mix(roughnessFactor,0.6,wet);
    vec2 sw=tnoiseD(mod(gw,4096.0)/6.0).yz/6.0*0.5*wet*(1.0-smoothstep(60.0,200.0,camD));
    normal=normalize(normal-(viewMatrix*vec4(sw.x,0.0,sw.y,0.0)).xyz);
  }
#endif
  if(near>0.0){
    float hi=max(c.r,max(c.g,c.b)),lo=min(c.r,min(c.g,c.b)),sat=(hi-lo)/max(hi,0.02);
    float green=clamp((c.g-max(c.r,c.b))/max(hi,0.02)*8.0,0.0,1.0);
    float grey=(1.0-green)*(1.0-smoothstep(0.08,0.22,sat)),soil=1.0-green-grey;
#ifdef TERRAIN_COVER
    // Land cover weights: R lawn, G vineyard soil, B paved, A gravel and rock; the rest is guessed from the photo.
    vec4 cw=texture2D(uCover,(vTWorld.xz-uCoverRect.xy)/uCoverRect.zw);
    float rest=clamp(1.0-dot(cw,vec4(1.0)),0.0,1.0);
    c=mix(c,c*vec3(0.95,1.04,0.86),cw.r*near);
    c=mix(c,mix(c,vec3(0.36,0.29,0.21),0.35),cw.g*near);
    c=mix(c,mix(c,vec3(0.52,0.51,0.49),0.3),cw.a*near);
    // Paved ground (squares, car parks, and around buildings, where the photos lean roofs onto it) is plain
    // pavement instead of the photo, so no roof or parked car lies on the ground.
    c=mix(c,vec3(0.3,0.29,0.275)*(0.9+0.2*gNoise(gw/13.0)),cw.b*near);
    float w0=cw.r,w1=rest*green,w2=cw.g+rest*soil,w3=cw.a,w4=cw.b+rest*grey;
#else
    float w0=0.0,w1=green,w2=soil,w3=0.0,w4=grey;
#endif
    vec4 wa=vec4(w0,w1,w2,w3);
    vec3 b=pow(abs(wN),vec3(4.0));b/=b.x+b.y+b.z;
    float lum=0.0;vec3 tilt=vec3(0.0);
    if(b.y>0.05){vec3 t=groundMix(gw,gdx,gdy,wa,w4);lum+=b.y*t.x;tilt+=b.y*vec3(t.y,0.0,t.z);}
    if(b.x>0.05){vec3 t=groundMix(gx,gxdx,gxdy,wa,w4);lum+=b.x*t.x;tilt+=b.x*vec3(0.0,t.z,t.y);}
    if(b.z>0.05){vec3 t=groundMix(gz,gzdx,gzdy,wa,w4);lum+=b.z*t.x;tilt+=b.z*vec3(t.y,t.z,0.0);}
    c*=exp2(lum*near*(1.0-wet));
    normal=normalize(normal+(viewMatrix*vec4(tilt*near*(1.0-wet),0.0)).xyz);
  }
#endif
#ifdef TERRAIN_FLAT
  c=floor(c*7.0+0.5)/7.0;
#endif
  diffuseColor.rgb=c;
  // Winter (scene/snow.js): no snow under the datum or on rivers, and less on dark forest in the photos, mottled.
  float snowGround=smoothstep(-1.0,0.0,y)*mix(0.45+0.4*n2,1.0,smoothstep(0.03,0.09,dot(c,vec3(0.2126,0.7152,0.0722))));
#ifdef TERRAIN_IMAGERY
  snowGround*=1.0-wet;
#endif
`;

// `overview`/`detail`: {texture, rect} imagery; without `normalMap` the mesh's vertex normals shade the slopes.
export function terrainMaterial({waterLevel,normalMap=null,stylized=false,overview=null,detail=null,holes=null,cover=null}){
  const m=new THREE.MeshStandardMaterial({roughness:1,metalness:0,flatShading:stylized});
  const im=!stylized&&overview;
  m.defines={SNOW_MASK:"snowGround"};
  if(stylized)m.defines.TERRAIN_FLAT="";
  else if(normalMap){m.normalMap=normalMap;m.normalMapType=THREE.ObjectSpaceNormalMap;m.defines.TERRAIN_FAR="";}
  else m.defines.TERRAIN_VNORMAL="";
  if(im)m.defines.TERRAIN_IMAGERY="";
  if(holes)m.defines.TERRAIN_HOLES="";
  if(cover&&im)m.defines.TERRAIN_COVER="";
  m.onBeforeCompile=sh=>{
    sh.uniforms.uWaterLevel={value:waterLevel};
    Object.assign(sh.uniforms,TUNNELS);
    if(holes)Object.assign(sh.uniforms,holes);
    if(cover&&im)Object.assign(sh.uniforms,{uCover:{value:cover.texture},uWater:{value:cover.water||NO_WATER},uCoverRect:{value:cover.rect}});
    if(im){
      const d=detail||overview;
      Object.assign(sh.uniforms,{
        uOverview:{value:overview.texture},uOverviewRect:{value:overview.rect},
        uDetail:{value:d.texture},uDetailRect:{value:d.rect},uImageryGain:{value:1.5},uGround:{value:groundDetailTexture()}
      });
    }
    sh.vertexShader=sh.vertexShader
      .replace("#include <common>","#include <common>\nvarying vec3 vTWorld;\n#ifdef TERRAIN_VNORMAL\nvarying vec3 vTNormal;\n#endif")
      .replace("#include <beginnormal_vertex>","#include <beginnormal_vertex>\n#ifdef TERRAIN_VNORMAL\nvTNormal=normalize(mat3(modelMatrix)*objectNormal);\n#endif")
      .replace("#include <begin_vertex>","#include <begin_vertex>\nvTWorld=(modelMatrix*vec4(transformed,1.0)).xyz;");
    sh.fragmentShader=sh.fragmentShader
      .replace("#include <common>","#include <common>\n"+SHADE_PARS+GROUND_PARS)
      .replace("#include <normal_fragment_maps>","#include <normal_fragment_maps>\n"+SHADE);
  };
  m.customProgramCacheKey=()=>"terrain-"+[stylized,!!im,!!normalMap,!!holes,!!(cover&&im)].join();
  return m;
}

// `beyond(x, z)`, when given, is the height of the ring past the data (the horizon terrain sits over it there).
export function createTerrain(region,{stylized=false,dense=[DENSE_X,DENSE_Z],beyond=null}={}){
  const {meta}=region,{width:w,height:h,metersPerPixel:cell,extent}=meta;
  const sample=createSampler(region);
  const route=meta.route,rx=route.map(p=>p[0]),rz=route.map(p=>p[1]);
  const xs=axis(extent[0]/2,cell,Math.min(...rx)-CORRIDOR,Math.max(...rx)+CORRIDOR,dense[0]);
  const zs=axis(extent[1]/2,cell,Math.min(...rz)-CORRIDOR,Math.max(...rz)+CORRIDOR,dense[1]);
  const nx=xs.length,nz=zs.length;
  const pos=new Float32Array(nx*nz*3),uv=new Float32Array(nx*nz*2);
  const clampX=x=>Math.min(extent[0]/2,Math.max(-extent[0]/2,x)),clampZ=z=>Math.min(extent[1]/2,Math.max(-extent[1]/2,z));
  const routeDistance=route.length>1?routeDistanceField(route,extent):null;
  const rugged=(x,z,h)=>{
    if(!routeDistance)return h;
    const d=routeDistance(x,z),fade=Math.min(1,Math.max(0,(d-RELIEF_FROM)/(RELIEF_FULL-RELIEF_FROM)));
    if(fade<=0)return h;
    const sx=(sample(clampX(x+cell),z)-sample(clampX(x-cell),z))/(2*cell),sz=(sample(x,clampZ(z+cell))-sample(x,clampZ(z-cell)))/(2*cell);
    const steep=Math.min(1,Math.max(0,(Math.hypot(sx,sz)-0.08)/0.4));
    return h+RELIEF*relief(x,z)*steep*fade;
  };
  for(let j=0;j<nz;j++)for(let i=0;i<nx;i++){
    const k=j*nx+i,x=xs[i],z=zs[j],cx=clampX(x),cz=clampZ(z),inside=cx===x&&cz===z;
    pos[k*3]=x;pos[k*3+1]=beyond&&!inside?beyond(x,z):inside?rugged(x,z,sample(x,z)):sample(cx,cz);pos[k*3+2]=z;
    uv[k*2]=(cx+extent[0]/2+cell/2)/(w*cell);uv[k*2+1]=(cz+extent[1]/2+cell/2)/(h*cell);
  }
  const full=new THREE.BufferGeometry();
  full.setAttribute("position",new THREE.BufferAttribute(pos,3));
  full.setAttribute("uv",new THREE.BufferAttribute(uv,2));
  full.setIndex(new THREE.BufferAttribute(gridIndex(nx,0,nx-1,0,nz-1),1));
  full.computeVertexNormals();
  const normals=normalTexture(region);
  const holes=holeUniforms();
  const material=on=>terrainMaterial({waterLevel:meta.waterLevel,normalMap:normals,stylized:on,overview:region.imagery?.overview,detail:region.imagery?.detail,holes});
  // Square chunks of grid cells sharing the vertex buffers, so the camera culls what is off screen (half the
  // terrain at least) and chunks wholly under detail tiles or a lake can be dropped.
  const mesh=new THREE.Group(),chunks=[];
  let mat=material(stylized);
  for(let j0=0;j0<nz-1;j0+=CHUNK_CELLS)for(let i0=0;i0<nx-1;i0+=CHUNK_CELLS){
    const i1=Math.min(nx-1,i0+CHUNK_CELLS),j1=Math.min(nz-1,j0+CHUNK_CELLS),g=new THREE.BufferGeometry();
    for(const name of ["position","uv","normal"])g.setAttribute(name,full.attributes[name]);
    g.setIndex(new THREE.BufferAttribute(gridIndex(nx,i0,i1,j0,j1),1));
    let y0=Infinity,y1=-Infinity;
    for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){const y=pos[(j*nx+i)*3+1];y0=Math.min(y0,y);y1=Math.max(y1,y);}
    const box=new THREE.Box3(new THREE.Vector3(xs[i0],y0,zs[j0]),new THREE.Vector3(xs[i1],y1,zs[j1]));
    g.boundingBox=box;g.boundingSphere=box.getBoundingSphere(new THREE.Sphere());
    const m=new THREE.Mesh(g,mat);
    m.receiveShadow=false;
    mesh.add(m);chunks.push({mesh:m,i0,i1,j0,j1,top:y1,covered:false,flooded:false});
  }
  const refresh=c=>{c.mesh.visible=!c.covered&&!c.flooded;};
  // Height of the rendered surface (same triangle split as the index buffer), so objects sit on it exactly.
  const surfaceAt=(x,z)=>{
    const i=lowerBound(xs,x),j=lowerBound(zs,z);
    const fx=Math.min(1,Math.max(0,(x-xs[i])/(xs[i+1]-xs[i]))),fz=Math.min(1,Math.max(0,(z-zs[j])/(zs[j+1]-zs[j])));
    const a=pos[(j*nx+i)*3+1],b=pos[(j*nx+i+1)*3+1],c=pos[((j+1)*nx+i)*3+1],d=pos[((j+1)*nx+i+1)*3+1];
    return fx+fz<=1?a+(b-a)*fx+(c-a)*fz:d+(c-d)*(1-fx)+(b-d)*(1-fz);
  };
  return{
    mesh,heightAt:sample,surfaceAt,
    shore:region.shore?{texture:shoreTexture(region),rect:new THREE.Vector4(-extent[0]/2-cell/2,-extent[1]/2-cell/2,w*cell,h*cell)}:null,
    setStylized(on){const old=mat;mat=material(on);chunks.forEach(c=>{c.mesh.material=mat;});old.dispose();},
    // The ground inside [x0, z0, x1, z1] again from the region's heights, after they changed (sunk under lakes).
    refresh([x0,z0,x1,z1]){
      const ia=Math.max(0,lowerBound(xs,x0)),ib=Math.min(nx-1,lowerBound(xs,x1)+1),ja=Math.max(0,lowerBound(zs,z0)),jb=Math.min(nz-1,lowerBound(zs,z1)+1);
      if(ia>ib||ja>jb)return;
      for(let j=ja;j<=jb;j++)for(let i=ia;i<=ib;i++){
        const x=xs[i],z=zs[j];
        if(clampX(x)!==x||clampZ(z)!==z)continue;
        pos[(j*nx+i)*3+1]=rugged(x,z,sample(x,z));
      }
      full.attributes.position.needsUpdate=true;
      // Normals of the vertices next to what moved, summed from their triangles (as computeVertexNormals does).
      const nrm=full.attributes.normal.array,va=Math.max(0,ia-1),vb=Math.min(nx-1,ib+1),wa=Math.max(0,ja-1),wb=Math.min(nz-1,jb+1);
      for(let j=wa;j<=wb;j++)for(let i=va;i<=vb;i++)nrm.fill(0,(j*nx+i)*3,(j*nx+i)*3+3);
      const inV=v=>{const i=v%nx,j=(v-i)/nx;return i>=va&&i<=vb&&j>=wa&&j<=wb;};
      const face=(p0,p1,p2)=>{
        const ax=pos[p2*3]-pos[p1*3],ay=pos[p2*3+1]-pos[p1*3+1],az=pos[p2*3+2]-pos[p1*3+2];
        const bx=pos[p0*3]-pos[p1*3],by=pos[p0*3+1]-pos[p1*3+1],bz=pos[p0*3+2]-pos[p1*3+2];
        const cx=ay*bz-az*by,cy=az*bx-ax*bz,cz=ax*by-ay*bx;
        for(const v of [p0,p1,p2])if(inV(v)){nrm[v*3]+=cx;nrm[v*3+1]+=cy;nrm[v*3+2]+=cz;}
      };
      for(let j=Math.max(0,wa-1);j<Math.min(nz-1,wb+1);j++)for(let i=Math.max(0,va-1);i<Math.min(nx-1,vb+1);i++){
        const a=j*nx+i,b=a+1,c=a+nx,d=c+1;
        face(a,c,b);face(b,c,d);
      }
      for(let j=wa;j<=wb;j++)for(let i=va;i<=vb;i++){
        const k=(j*nx+i)*3,l=Math.hypot(nrm[k],nrm[k+1],nrm[k+2])||1;
        nrm[k]/=l;nrm[k+1]/=l;nrm[k+2]/=l;
      }
      full.attributes.normal.needsUpdate=true;
      const px=x=>Math.floor((x+extent[0]/2)/cell),pz=z=>Math.floor((z+extent[1]/2)/cell);
      normalTexture(region,normals,[px(x0)-1,pz(z0)-1,px(x1)+1,pz(z1)+1]);
      for(const c of chunks){
        if(c.i1<ia||c.i0>ib||c.j1<ja||c.j0>jb)continue;
        let y0=Infinity,y1=-Infinity;
        for(let j=c.j0;j<=c.j1;j++)for(let i=c.i0;i<=c.i1;i++){const y=pos[(j*nx+i)*3+1];y0=Math.min(y0,y);y1=Math.max(y1,y);}
        const box=new THREE.Box3(new THREE.Vector3(xs[c.i0],y0,zs[c.j0]),new THREE.Vector3(xs[c.i1],y1,zs[c.j1]));
        c.mesh.geometry.boundingBox=box;c.mesh.geometry.boundingSphere=box.getBoundingSphere(new THREE.Sphere());c.top=y1;
      }
    },
    // Drop chunks lying wholly under a lake's water: `levelAt(x, z)` is the level of the lake there (terrain
    // heights), or null on land.
    hideUnderWater(levelAt){
      for(const c of chunks){
        const level=levelAt((xs[c.i0]+xs[c.i1])/2,(zs[c.j0]+zs[c.j1])/2);
        c.flooded=level!=null&&c.top<level-0.5;refresh(c);
      }
    },
    // Base terrain is not drawn inside these [x0, z0, x1, z1] rects, where detail tiles cover it.
    setHoles(rects){
      rects.slice(0,MAX_HOLES).forEach((r,i)=>holes.uHoles.value[i].set(...r));
      holes.uHoleCount.value=Math.min(MAX_HOLES,rects.length);
    },
    // Hide the base under whole `cell`-sized tiles: `mask` is a texture over tile indices starting at `origin`.
    setMask(mask,origin,size,cell){
      holes.uMask.value=mask;holes.uMaskInfo.value.set(origin[0],origin[1],size[0],size[1]);holes.uMaskCell.value=cell;
      const data=mask.image.data,masked=(x,z)=>{
        const i=Math.floor(x/cell)-origin[0],j=Math.floor(z/cell)-origin[1];
        return i>=0&&j>=0&&i<size[0]&&j<size[1]&&data[(j*size[0]+i)*4]>127;
      };
      for(const c of chunks){
        c.covered=true;
        for(let j=c.j0;j<c.j1&&c.covered;j++)for(let i=c.i0;i<c.i1;i++)if(!masked((xs[i]+xs[i+1])/2,(zs[j]+zs[j+1])/2)){c.covered=false;break;}
        refresh(c);
      }
    }
  };
}
