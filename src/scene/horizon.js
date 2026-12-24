import * as THREE from "three";
import {terrainMaterial} from "./terrain.js";

const EARTH=6371000,SINK=40,HAZE=80000,DISTANT_BLUE=new THREE.Color(0.52,0.62,0.78);

// Bilinear height of the horizon grid ({cell, width, height, extent, heights}) at (x, z).
export function horizonSampler({cell,width:w,height:h,extent,heights}){
  return(x,z)=>{
    const u=Math.min(w-1.001,Math.max(0,(x+extent[0]/2)/cell)),v=Math.min(h-1.001,Math.max(0,(z+extent[1]/2)/cell));
    const i=Math.floor(u),j=Math.floor(v),fx=u-i,fz=v-j,H=(a,b)=>heights[b*w+a];
    return(H(i,j)*(1-fx)+H(i+1,j)*fx)*(1-fz)+(H(i,j+1)*(1-fx)+H(i+1,j+1)*fx)*fz;
  };
}

const HAZE_FRAGMENT=/* glsl */`
  gl_FragColor.rgb=mix(gl_FragColor.rgb,mix(uHaze,uDistantBlue,0.7),0.75*(1.0-exp(-length(vViewPosition)/uHazeDistance)));
`;

// The mountains around the course: the coarse grid as one mesh, dropping with the earth's curvature, sunk SINK m
// under the course's own terrain (`inner`: its [halfX, halfZ]) so only what lies beyond shows. It hazes into `haze`
// (the scene's fog colour, cooled toward a distant blue) over tens of km on its own, since the scene fog would hide
// it entirely.
// Shaded like the course terrain (`terrainMaterial`: same imagery gain and slope shading, procedural rock and snow
// where there is no photo).
export function createHorizon(horizon,{inner,haze,waterLevel}){
  const {cell,width:w,height:h,extent,heights,imagery}=horizon,pos=new Float32Array(w*h*3),uv=new Float32Array(w*h*2);
  const x0=-extent[0]/2,z0=-extent[1]/2,inside=(x,z)=>Math.abs(x)<inner[0]&&Math.abs(z)<inner[1];
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const k=j*w+i,x=x0+i*cell,z=z0+j*cell;
    pos.set([x,heights[k]-(x*x+z*z)/(2*EARTH)-(inside(x,z)?SINK:0),z],k*3);
    uv.set([i/(w-1),j/(h-1)],k*2);
  }
  const idx=[],deep=(x,z)=>Math.abs(x)<inner[0]-2*cell&&Math.abs(z)<inner[1]-2*cell;
  for(let j=0;j<h-1;j++)for(let i=0;i<w-1;i++){
    if(deep(x0+i*cell,z0+j*cell)&&deep(x0+(i+1)*cell,z0+(j+1)*cell))continue;
    const a=j*w+i,b=a+1,c=a+w,d=c+1;
    idx.push(a,c,b,b,c,d);
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute("position",new THREE.BufferAttribute(pos,3));
  g.setAttribute("uv",new THREE.BufferAttribute(uv,2));
  g.setIndex(idx);
  g.computeVertexNormals();
  const mat=terrainMaterial({waterLevel,overview:imagery});
  mat.fog=false;
  const terrain=mat.onBeforeCompile;
  mat.onBeforeCompile=sh=>{
    terrain(sh);
    Object.assign(sh.uniforms,{uHaze:{value:haze},uDistantBlue:{value:DISTANT_BLUE},uHazeDistance:{value:HAZE}});
    sh.fragmentShader=sh.fragmentShader.replace("#include <common>","#include <common>\nuniform vec3 uHaze,uDistantBlue;\nuniform float uHazeDistance;")
      .replace("#include <fog_fragment>","#include <fog_fragment>\n"+HAZE_FRAGMENT);
  };
  mat.customProgramCacheKey=()=>"horizon-"+!!imagery;
  const mesh=new THREE.Mesh(g,mat);
  mesh.frustumCulled=false;
  return{mesh};
}
