import * as THREE from "three";

// Winter: snow lies on everything that faces up and falls around the camera.
// The cover is written into three's own lighting chunk of every standard/physical material (after each material's
// own patches set its colour and normal), driven by one vec4 shared by all of them: three copies a typed array
// uniform by reference when it clones a material's uniforms, so setting `SNOW[0]` reaches every shader at once.
// SNOW: x cover (0 summer … 1 winter). Materials tune it with defines: NO_SNOW (the rider, water), SNOW_COVER (a
// factor), SNOW_MASK (an expression of the material's own shader, e.g. the road's cleared carriageway) and
// SNOW_WET (the uncovered part turns wet: darker, glossier).
export const SNOW=new Float32Array(4);

const PARS=/* glsl */`
uniform vec4 snowState;
#ifndef SNOW_COVER
#define SNOW_COVER 1.0
#endif
float snowHash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float snowNoise(vec2 p){
  vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
  return mix(mix(snowHash(i),snowHash(i+vec2(1.0,0.0)),f.x),mix(snowHash(i+vec2(0.0,1.0)),snowHash(i+vec2(1.0,1.0)),f.x),f.y);
}
`;

// Drifts at 9 m and 2.3 m (the finer one fades out before it gets near a pixel), settling where the surface faces
// up and sliding off anything steeper than ~55° (spires, steep roofs and rock); snow smooths the bumps it covers.
const COVER=/* glsl */`
#ifndef NO_SNOW
if(snowState.x>0.0){
  vec3 snowP=(vec4(-vViewPosition,0.0)*viewMatrix).xyz+cameraPosition;
  vec3 snowUp=(viewMatrix*vec4(0.0,1.0,0.0,0.0)).xyz;
  vec2 snowQ=mod(snowP.xz,2048.0);
  float snowN=snowNoise(snowQ/9.0)*0.6+(snowNoise(snowQ/2.3)-0.5)*0.4*(1.0-smoothstep(120.0,350.0,length(vViewPosition)))+0.2;
  float snowCover=smoothstep(0.58,0.86,dot(normal,snowUp)+(snowN-0.5)*0.3)*snowState.x*SNOW_COVER;
#ifdef SNOW_MASK
  snowCover*=SNOW_MASK;
#endif
#ifdef SNOW_WET
  float snowWet=snowState.x*(1.0-snowCover);
  diffuseColor.rgb*=1.0-0.3*snowWet;
  roughnessFactor=mix(roughnessFactor,roughnessFactor*0.8,snowWet);
#endif
  diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.72,0.75,0.8)*(0.94+0.06*snowN),snowCover);
  roughnessFactor=mix(roughnessFactor,0.82,snowCover);
  metalnessFactor=mix(metalnessFactor,0.0,snowCover);
  normal=normalize(mix(normal,snowUp,snowCover*0.4));
}
#endif
`;

let installed=false;
export function installSnow(){
  if(installed)return;
  installed=true;
  for(const k of ["standard","physical"])THREE.ShaderLib[k].uniforms.snowState={value:SNOW};
  THREE.ShaderChunk.lights_physical_pars_fragment+=PARS;
  THREE.ShaderChunk.lights_physical_fragment=COVER+THREE.ShaderChunk.lights_physical_fragment;
}

export function snowDefines(material,defines){
  material.defines={...material.defines,...defines};
  material.needsUpdate=true;
  return material;
}

// Keeps snow off every material under `root` (the rider, the bike, the pedalo); cheap enough to run on every HUD
// tick, so models that load late are caught too.
export function keepSnowOff(root){
  root.traverse(o=>{
    for(const m of Array.isArray(o.material)?o.material:o.material?[o.material]:[])
      if(m.defines?.NO_SNOW===undefined&&(m.isMeshStandardMaterial||m.isMeshPhysicalMaterial))snowDefines(m,{NO_SNOW:""});
  });
}

const FALL_VERT=/* glsl */`
#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec4 seed;
uniform float uTime,uScale,uSize;
uniform vec3 uBox,uWind,uCam;
varying float vAlpha;
varying float vSoft;
void main(){
  vec3 p=seed.xyz*uBox+(uWind-vec3(0.0,0.9+0.7*seed.w,0.0))*uTime;
  p.x+=sin(uTime*(0.5+seed.w)+seed.y*40.0)*0.3;
  p.z+=cos(uTime*(0.4+0.7*seed.w)+seed.x*40.0)*0.3;
  vec3 rel=mod(p-uCam+uBox*0.5,uBox)-uBox*0.5;
  vec4 mv=viewMatrix*vec4(uCam+rel,1.0);
  gl_Position=projectionMatrix*mv;
  float d=max(-mv.z,0.05);
  float px=uSize*(0.6+0.8*fract(seed.w*7.31))*uScale/d;
  // Out of focus close to the lens (the reference's per-layer edge softness): bigger, softer and fainter.
  float blur=1.0-smoothstep(0.6,2.5,d);
  px*=1.0+blur*1.5;
  vSoft=mix(0.35,0.95,blur);
  vAlpha=min(1.0,px*px/2.25)*(1.0-blur*0.65)*smoothstep(0.25,0.6,d)*(1.0-smoothstep(0.38,0.5,max(max(abs(rel.x)/uBox.x,abs(rel.z)/uBox.z),abs(rel.y)/uBox.y)));
  gl_PointSize=clamp(px,1.5,64.0);
  #include <logdepthbuf_vertex>
}`;

const FALL_FRAG=/* glsl */`
#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 uColor;
uniform float uOpacity;
varying float vAlpha;
varying float vSoft;
void main(){
  #include <logdepthbuf_fragment>
  float r=length(gl_PointCoord-0.5)*2.0;
  float a=(1.0-smoothstep(1.0-vSoft,1.0,r))*vAlpha*uOpacity;
  if(a<0.004)discard;
  gl_FragColor=vec4(uColor,a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// Falling snow in layers around the camera, after the multilayer snowfall shader (godotshaders.com): each layer a
// box of flakes wrapped around the camera, so they keep their place in the world and stream past as the rider
// moves; near flakes are big and out of focus, far ones fade below a pixel instead of shimmering.
const LAYERS=[{count:9000,box:[24,16,24],size:0.011},{count:22000,box:[90,40,90],size:0.016}];

export function createSnowfall(){
  const group=new THREE.Group();
  group.frustumCulled=false;
  const shared={uTime:{value:0},uScale:{value:1000},uWind:{value:new THREE.Vector3()},uCam:{value:new THREE.Vector3()},uColor:{value:new THREE.Color(1,1,1)},uOpacity:{value:1}};
  const layers=LAYERS.map(({count,box,size},li)=>{
    const seed=new Float32Array(count*4);
    let s=1234567+li*7919;
    const rnd=()=>(s=(s*16807)%2147483647)/2147483647;
    for(let i=0;i<seed.length;i++)seed[i]=rnd();
    const g=new THREE.BufferGeometry();
    g.setAttribute("seed",new THREE.BufferAttribute(seed,4));
    g.setAttribute("position",new THREE.BufferAttribute(new Float32Array(count*3),3));
    g.boundingSphere=new THREE.Sphere(new THREE.Vector3(),1e9);
    const m=new THREE.ShaderMaterial({
      uniforms:{...shared,uBox:{value:new THREE.Vector3(...box)},uSize:{value:size}},
      vertexShader:FALL_VERT,fragmentShader:FALL_FRAG,transparent:true,depthWrite:false,fog:false
    });
    const pts=new THREE.Points(g,m);
    pts.frustumCulled=false;pts.renderOrder=10;
    group.add(pts);
    return pts;
  });
  return{
    group,
    // `light`: the colour a lit flake shows; `wind` in m/s (x, z); `opacity` 0 hides the snow (summer, tunnels).
    update({camera,time,light,wind,opacity,height}){
      group.visible=opacity>0.001;
      if(!group.visible)return;
      shared.uTime.value=time;
      shared.uCam.value.copy(camera.position);
      shared.uScale.value=height/(2*Math.tan(camera.fov*Math.PI/360));
      shared.uWind.value.set(wind[0],0,wind[1]);
      shared.uColor.value.copy(light);
      shared.uOpacity.value=opacity;
    },
    dispose(){layers.forEach(p=>{p.geometry.dispose();p.material.dispose();});}
  };
}
