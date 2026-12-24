import * as THREE from "three";
import {BUMP_PARS} from "./grain.js";

const PARS=/* glsl */`
varying vec3 vMW;
varying vec3 vMN;
float mhash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float mnoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
  return mix(mix(mhash(i),mhash(i+vec2(1,0)),f.x),mix(mhash(i+vec2(0,1)),mhash(i+1.0),f.x),f.y);}
// Coordinates across a face: along it horizontally and up it (walls), or the ground plan (tops), from world ones.
vec2 faceCoords(vec3 p,vec3 n){
  if(abs(n.y)>0.7)return p.xz;
  vec2 t=normalize(vec2(-n.z,n.x)+vec2(1e-5));
  return vec2(dot(p.xz,t),p.y);
}
`;

// Dry-stone wall: courses 0.22-0.38 m high, stones 0.3-0.8 m long and offset per course, each its own limestone
// tone, rounded at the edges, with deep unmortared gaps.
const DRY_STONE=/* glsl */`
  float mH=0.0;
  {
    vec3 n=normalize(vMN);
    vec2 c=mod(faceCoords(vMW,n),512.0);
    float row=floor(c.y/0.3),rh=0.22+0.16*mhash(vec2(row,3.1));
    float y=c.y/0.3-row;
    float len=0.3+0.5*mhash(vec2(row,7.7)),x=(c.x+mhash(vec2(row,1.3))*2.0)/len,col=floor(x);
    float jitter=0.15*(mhash(vec2(col,row))-0.5);
    vec2 f=vec2(fract(x),y);
    vec2 edge=min(f,1.0-f)*vec2(len,0.3);
    float camD=length(vMW-cameraPosition),aa=1.0-smoothstep(25.0,80.0,camD);
    float stone=smoothstep(0.0,0.035,min(edge.x,edge.y+jitter*0.2));
    float id=mhash(vec2(col*1.7,row*2.3));
    vec3 tone=mix(vec3(0.62,0.59,0.53),vec3(0.78,0.73,0.62),id)*mix(1.0,0.82,mhash(vec2(col,row*5.0)));
    tone*=0.88+0.2*mnoise(c*9.0)+0.08*mnoise(c*1.3);
    tone=mix(tone,tone*vec3(0.85,0.95,0.8),smoothstep(0.55,0.8,mnoise(c*0.7+id)));
    vec3 gap=vec3(0.16,0.15,0.13);
    diffuseColor.rgb=mix(mix(diffuseColor.rgb,tone,0.85),mix(gap,tone,0.6),mix(1.0-stone,0.15,1.0-aa));
    mH=aa*(0.035*stone*smoothstep(0.0,0.12,min(edge.x,edge.y))+0.004*mnoise(c*14.0));
  }
`;

// Board-formed concrete: plank joints every 0.3 m, formwork panel seams every 2.4 m along, mottling, a damp band
// near the ground and drips under the joints.
const CONCRETE=/* glsl */`
  float mH=0.0;
  {
    vec3 n=normalize(vMN);
    bool inBore=uFace>0.5&&vBoreUv.x+vBoreUv.y>0.0;
    vec2 c=mod(inBore?vec2(vBoreUv.x*uPerimeter,vBoreUv.y):faceCoords(vMW,n),512.0);
    float camD=length(vMW-cameraPosition),aa=1.0-smoothstep(30.0,110.0,camD);
    float board=floor(c.y/0.3),bf=fract(c.y/0.3),panel=fract(c.x/2.4);
    float joint=1.0-smoothstep(0.0,0.06,min(bf,1.0-bf)),seam=1.0-smoothstep(0.0,0.012,min(panel,1.0-panel));
    float tone=0.9+0.12*mhash(vec2(board,floor(c.x/2.4)))+0.12*(mnoise(c*1.8)-0.5)+0.06*(mnoise(c*11.0)-0.5);
    float low=inBore?min(vBoreUv.x,1.0-vBoreUv.x)*uPerimeter:vMW.y-uGround;
    float damp=(1.0-smoothstep(0.0,1.2+0.6*mnoise(c*0.5),low))*0.35;
    float drip=smoothstep(0.62,0.9,mnoise(vec2(c.x*6.0,c.y*0.25)))*0.18;
    diffuseColor.rgb*=tone*(1.0-damp-drip)*(1.0-0.25*joint*aa)*(1.0-0.3*seam*aa);
    mH=aa*(-0.006*joint-0.004*seam+0.002*mnoise(c*9.0)+0.0008*mnoise(c*40.0));
  }
`;

const BUMP=/* glsl */`
  normal=bumpNormal(normal,mH);
`;

function patch(m,{pattern,key,uniforms={},extraVertex=""}){
  const prev=m.onBeforeCompile;
  m.onBeforeCompile=sh=>{
    prev?.call(m,sh);
    Object.assign(sh.uniforms,uniforms);
    sh.vertexShader=sh.vertexShader.replace("#include <common>","#include <common>\nvarying vec3 vMW;\nvarying vec3 vMN;"+extraVertex.pars)
      .replace("#include <project_vertex>",`#include <project_vertex>
        vec4 mW=vec4(transformed,1.0);
        #ifdef USE_INSTANCING
          mW=instanceMatrix*mW;
        #endif
        vMW=(modelMatrix*mW).xyz;vMN=normalize(mat3(modelMatrix)*objectNormal);`+extraVertex.main);
    sh.fragmentShader=sh.fragmentShader.replace("#include <common>","#include <common>\n"+PARS+BUMP_PARS+Object.keys(uniforms).map(u=>`uniform float ${u};`).join("\n")+extraVertex.fpars)
      .replace("#include <color_fragment>","#include <color_fragment>\n"+pattern)
      .replace("#include <normal_fragment_maps>","#include <normal_fragment_maps>\n"+BUMP);
  };
  m.customProgramCacheKey=()=>key;
  return m;
}

const NONE={pars:"",main:"",fpars:""};

// Vineyard terrace walls (instanced boxes).
export const dryStone=m=>patch(m,{pattern:DRY_STONE,key:"dry-stone",extraVertex:NONE});

// Tunnel bores (uv: round the arch 0..1, along in metres; `perimeter` m round the arch) and, with uv at 0, the
// portals and pillars on world coordinates. `ground` is a height under which nothing is damp-banded (bridges).
export function concrete(m,{perimeter=0,ground=-1e6}={}){
  const bore=perimeter>0;
  return patch(m,{pattern:CONCRETE,key:"concrete-"+bore,
    uniforms:{uFace:{value:bore?1:0},uPerimeter:{value:perimeter},uGround:{value:ground}},
    extraVertex:{pars:"\nvarying vec2 vBoreUv;",main:"\nvBoreUv=uv;",fpars:"\nvarying vec2 vBoreUv;"}});
}
