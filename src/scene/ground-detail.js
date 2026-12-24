import * as THREE from "three";
import {asset} from "../asset.js";

export const GROUND_SIZE=1024;
// Tiling ground materials (CC0, ambientCG): `scale` is the metres one tile covers, `contrast` how far the
// luminance detail moves the photo colour (in stops, ±), `bump` how much the normal map tilts the surface.
export const GROUND_LAYERS=[
  {name:"lawn",id:"Grass004",scale:1.4,contrast:0.38,bump:0.55},
  {name:"meadow",id:"Ground037",scale:2.4,contrast:0.34,bump:0.5},
  {name:"soil",id:"Ground103",scale:2.2,contrast:0.3,bump:0.6},
  {name:"gravel",id:"Gravel023",scale:1.2,contrast:0.26,bump:0.5},
  {name:"asphalt",id:"Asphalt031",scale:1.6,contrast:0.18,bump:0.25},
  {name:"sett",id:"PavingStones119",scale:0.9,contrast:0.36,bump:0.8}
];
export const LAYER=Object.fromEntries(GROUND_LAYERS.map((l,i)=>[l.name.toUpperCase(),i]));

let shared=null;

// One texture array for every material that uses the ground detail: neutral (no detail, flat) until the packed
// image has loaded, then filled in place. Mipmapped with anisotropic filtering, so the detail averages out with
// distance instead of shimmering.
export function groundDetailTexture(url=asset("textures/ground-detail.jpg")){
  if(shared)return shared;
  const S=GROUND_SIZE,L=GROUND_LAYERS.length,data=new Uint8Array(S*S*L*4).fill(128);
  const t=new THREE.DataArrayTexture(data,S,S,L);
  t.wrapS=t.wrapT=THREE.RepeatWrapping;t.generateMipmaps=true;
  t.minFilter=THREE.LinearMipmapLinearFilter;t.magFilter=THREE.LinearFilter;t.anisotropy=16;
  t.colorSpace=THREE.NoColorSpace;t.needsUpdate=true;
  shared=t;
  if(typeof document!=="undefined")new THREE.ImageLoader().loadAsync(url).then(img=>{
    const c=document.createElement("canvas");c.width=S;c.height=S*L;
    const g=c.getContext("2d",{willReadFrequently:true});g.drawImage(img,0,0);
    data.set(g.getImageData(0,0,S,S*L).data);
    t.needsUpdate=true;
  }).catch(err=>console.warn("Ground detail textures unavailable.",err));
  return t;
}

const f=v=>v.toFixed(3);

// groundLayer(world xz, its screen derivatives, layer): (luminance factor offset ±contrast, normal tilt along
// world x, along world z). Three octaves of the same tile (1×, ~4× and ~17× its size, each rotated) so there is
// structure at every distance the rider sees, the finest two cross-faded by a slow noise so tiles never line up.
// Explicit gradients, so callers may sample inside branches without breaking mip selection. Image rows run along
// +z, so the OpenGL normal's "up" (y) is -z.
export const GROUND_PARS=/* glsl */`
uniform highp sampler2DArray uGround;
const float G_SCALE[${GROUND_LAYERS.length}]=float[](${GROUND_LAYERS.map(l=>f(l.scale)).join(",")});
const float G_CONTRAST[${GROUND_LAYERS.length}]=float[](${GROUND_LAYERS.map(l=>f(l.contrast)).join(",")});
const float G_BUMP[${GROUND_LAYERS.length}]=float[](${GROUND_LAYERS.map(l=>f(l.bump)).join(",")});
float gHash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float gNoise(vec2 p){vec2 i=floor(p),u=fract(p);u=u*u*(3.0-2.0*u);
  return mix(mix(gHash(i),gHash(i+vec2(1,0)),u.x),mix(gHash(i+vec2(0,1)),gHash(i+1.0),u.x),u.y);}
vec3 gTap(vec2 w,vec2 dx,vec2 dy,float s,mat2 R,vec2 o,float l){
  vec3 t=textureGrad(uGround,vec3(R*w/s+o,l),R*dx/s,R*dy/s).rgb;
  return vec3(t.r-0.5,transpose(R)*(t.gb*2.0-1.0));
}
vec3 groundLayer(vec2 w,vec2 dx,vec2 dy,int layer){
  float s=G_SCALE[layer],l=float(layer);
  const mat2 I=mat2(1.0),R1=mat2(0.8,0.6,-0.6,0.8),R2=mat2(0.28,-0.96,0.96,0.28);
  vec3 fine=mix(gTap(w,dx,dy,s,I,vec2(0.0),l),gTap(w,dx,dy,s*1.37,R1,vec2(0.31,0.17),l),smoothstep(0.3,0.7,gNoise(w/7.0)));
  vec3 mid=gTap(w,dx,dy,s*4.3,R2,vec2(0.53,0.71),l),coarse=gTap(w,dx,dy,s*17.0,R1,vec2(0.13,0.87),l);
  float lum=0.8*fine.x+0.9*mid.x+0.8*coarse.x;
  vec2 n=fine.yz+0.5*mid.yz+0.25*coarse.yz;
  return vec3(clamp(lum*2.0*G_CONTRAST[layer],-0.35,0.35),vec2(n.x,-n.y)*G_BUMP[layer]);
}
// The weighted sum of the five ground layers (lawn, meadow, soil, gravel in wa; asphalt w4) in one projection.
vec3 groundMix(vec2 p,vec2 dx,vec2 dy,vec4 wa,float w4){
  vec3 d=vec3(0.0);
  if(wa.x>0.02)d+=wa.x*groundLayer(p,dx,dy,0);
  if(wa.y>0.02)d+=wa.y*groundLayer(p,dx,dy,1);
  if(wa.z>0.02)d+=wa.z*groundLayer(p,dx,dy,2);
  if(wa.w>0.02)d+=wa.w*groundLayer(p,dx,dy,3);
  if(w4>0.02)d+=w4*groundLayer(p,dx,dy,4);
  return d;
}
`;
