import * as THREE from "three";

const FAR=1e7;

// Shared LOD state: the rider's position and the view. Inside the horizontal field of view distances count
// `reach`× shorter, so detailed tiers reach that much further where the camera looks and stay short elsewhere.
export function createLod({reach=1}={}){
  const uniforms={uRider:{value:new THREE.Vector2(FAR,FAR)},uView:{value:new THREE.Vector4(0,0,2,1)}},dir=new THREE.Vector3();
  return{
    uniforms,
    update(x,z,camera=null){
      uniforms.uRider.value.set(x,z);
      if(!camera)return;
      camera.getWorldDirection(dir);
      const l=Math.hypot(dir.x,dir.z)||1,half=Math.atan(Math.tan(camera.fov*Math.PI/360)*camera.aspect);
      uniforms.uView.value.set(dir.x/l,dir.z/l,Math.cos(Math.min(Math.PI,half+0.15)),1/reach);
    }
  };
}

const VERTEX=/* glsl */`
#ifdef USE_INSTANCING
  vec2 tTo=instanceMatrix[3].xz-uRider;
  float tDist=length(tTo);
  tDist*=mix(1.0,uView.w,smoothstep(uView.z-0.1,uView.z+0.05,dot(tTo,uView.xy)/max(tDist,1e-3)));
#else
  float tDist=0.0;
#endif
  vLodFade=vec2(smoothstep(uLod.x-uLod.z,uLod.x,tDist),smoothstep(uLod.y-uLod.z,uLod.y,tDist));
  if(tDist<uLod.x-uLod.z||tDist>uLod.y)transformed=vec3(0.0);
`;

const FRAGMENT=/* glsl */`
  float tDither=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715))));
  if(vLodFade.x<tDither||vLodFade.y>tDither)discard;
`;

// Distance tier of an instanced mesh: instances `from`..`to` m from the rider are drawn (distances shortened in view,
// see createLod), the others collapse in the vertex shader. Over the last `band` m before each edge a screen-space
// dither hands pixels to the neighbouring tier, so two tiers sharing an edge cross-dissolve with each pixel drawn by
// exactly one of them.
export function lodPatch(sh,lod,{from=0,to=FAR,band}){
  Object.assign(sh.uniforms,lod.uniforms,{uLod:{value:new THREE.Vector3(from,Math.min(to,FAR),band)}});
  sh.vertexShader=sh.vertexShader.replace("#include <common>","#include <common>\nuniform vec2 uRider;\nuniform vec4 uView;\nuniform vec3 uLod;\nvarying vec2 vLodFade;")
    .replace("#include <project_vertex>",VERTEX+"#include <project_vertex>");
  sh.fragmentShader=sh.fragmentShader.replace("#include <common>","#include <common>\nvarying vec2 vLodFade;")
    .replace("#include <clipping_planes_fragment>","#include <clipping_planes_fragment>\n"+FRAGMENT);
}

// Distance from (x, z) to the nearest point of a square of side `size` centred on (cx, cz).
export const squareDistance=(x,z,cx,cz,size)=>Math.hypot(Math.max(0,Math.abs(cx-x)-size/2),Math.max(0,Math.abs(cz-z)-size/2));
