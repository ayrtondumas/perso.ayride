import * as THREE from "three";
import {WATER_VERT,WATER_FRAG} from "./water.glsl.js";

const GRID=512,RADIUS=30000,LINEAR=0.00427,POWER=5;
const SNAP=RADIUS*LINEAR*2/GRID;

// Dense near the camera, stretching toward the horizon.
function gridGeometry(){
  const n=GRID+1,pos=new Float32Array(n*n*3),idx=new Uint32Array(GRID*GRID*6);
  const f=u=>RADIUS*(LINEAR*u+(1-LINEAR)*Math.sign(u)*Math.abs(u)**POWER);
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const k=(j*n+i)*3;
    pos[k]=f(i/GRID*2-1);pos[k+2]=f(j/GRID*2-1);
  }
  let k=0;
  for(let j=0;j<GRID;j++)for(let i=0;i<GRID;i++){
    const a=j*n+i,b=a+1,c=a+n,d=c+1;
    idx.set([a,c,b,b,c,d],k);k+=6;
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute("position",new THREE.BufferAttribute(pos,3));
  g.setIndex(new THREE.BufferAttribute(idx,1));
  return g;
}

// Tileable detail normals from a sum of integer-frequency sines.
function detailNormals(size=256,seed=7){
  let s=seed;const rnd=()=>(s=(s*16807)%2147483647)/2147483647;
  const waves=Array.from({length:28},()=>{
    const fx=Math.round(rnd()*16-8)||1,fy=Math.round(rnd()*16-8);
    return{fx,fy,a:1/Math.pow(Math.hypot(fx,fy),1.3),p:rnd()*6.283};
  });
  const data=new Uint8Array(size*size*4);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    let dx=0,dy=0;
    for(const w of waves){
      const th=2*Math.PI*(w.fx*x+w.fy*y)/size+w.p,c=Math.cos(th)*w.a*2*Math.PI/size;
      dx+=c*w.fx;dy+=c*w.fy;
    }
    const nx=-dx*14,ny=-dy*14,l=Math.hypot(nx,ny,1),k=(y*size+x)*4;
    data[k]=(nx/l*0.5+0.5)*255;data[k+1]=(ny/l*0.5+0.5)*255;data[k+2]=(1/l*0.5+0.5)*255;data[k+3]=255;
  }
  const t=new THREE.DataTexture(data,size,size);
  t.wrapS=t.wrapT=THREE.RepeatWrapping;
  t.generateMipmaps=true;t.minFilter=THREE.LinearMipmapLinearFilter;t.magFilter=THREE.LinearFilter;
  t.anisotropy=8;t.needsUpdate=true;
  return t;
}

function openSeaShore(){
  const t=new THREE.DataTexture(new Float32Array([5000]),1,1,THREE.RedFormat,THREE.FloatType);
  t.needsUpdate=true;
  return t;
}

export function createWater({waves,shore,wake}){
  const arr=waves.uniformArrays();
  const uniforms={
    ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
    uWaveA:{value:arr.a.map(v=>new THREE.Vector4(...v))},
    uWaveB:{value:arr.b.map(v=>new THREE.Vector4(...v))},
    uTime:{value:0},uAmp:{value:1},uChoppy:{value:1},
    uShore:{value:shore?shore.texture:openSeaShore()},
    uShoreRect:{value:shore?shore.rect:new THREE.Vector4(0,0,1,1)},
    uTexMatrix:{value:new THREE.Matrix4()},
    uDeep:{value:new THREE.Color()},uShallow:{value:new THREE.Color()},
    uSunDir:{value:new THREE.Vector3(0,0.2,-1)},uSunColor:{value:new THREE.Color()},
    uSkyTop:{value:new THREE.Color()},uSkyHor:{value:new THREE.Color()},
    uFoamColor:{value:new THREE.Color(0xf4f8fa)},
    uReflect:{value:0},
    uNormals:{value:detailNormals()},
    uReflection:{value:null},
    uWake:{value:wake.texture},uWakeSize:{value:wake.size},uWakeHeight:{value:1.05},
    uWakeOpacity:{value:0.25},uAerColor:{value:new THREE.Color(0x8cf2ee)}
  };
  const material=new THREE.ShaderMaterial({uniforms,vertexShader:WATER_VERT,fragmentShader:WATER_FRAG,fog:true,extensions:{}});
  const mesh=new THREE.Mesh(gridGeometry(),material);
  mesh.frustumCulled=false;

  const rt=new THREE.WebGLRenderTarget(1,1,{type:THREE.HalfFloatType});
  const reflCam=new THREE.PerspectiveCamera();
  const v=new THREE.Vector3(),look=new THREE.Vector3(),target=new THREE.Vector3(),up=new THREE.Vector3();
  const plane=new THREE.Plane(),clip=new THREE.Vector4(),q=new THREE.Vector4(),size=new THREE.Vector2();
  const N=new THREE.Vector3(0,1,0),O=new THREE.Vector3(),rot=new THREE.Matrix4();
  let level=0,stylized=false,lake=false;
  const defines=()=>{material.defines={...(stylized?{STYLIZED:""}:{}),...(lake?{LAKE_MASK:""}:{})};material.needsUpdate=true;};
  uniforms.uReflection.value=rt.texture;

  // Half the CSS resolution (a quarter of the pixels on a 2× screen): the waves blur it anyway.
  function renderReflection(renderer,scene,camera,hidden=[]){
    renderer.getSize(size);
    const w=Math.max(1,size.x>>1),h=Math.max(1,size.y>>1);
    if(rt.width!==w||rt.height!==h)rt.setSize(w,h);
    v.setFromMatrixPosition(camera.matrixWorld);
    if(v.y<=level)return;
    rot.extractRotation(camera.matrixWorld);
    look.set(0,0,-1).applyMatrix4(rot).add(v);
    reflCam.position.set(v.x,2*level-v.y,v.z);
    target.set(look.x,2*level-look.y,look.z);
    up.set(0,1,0).applyMatrix4(rot).reflect(N);
    reflCam.up.copy(up);
    reflCam.lookAt(target);
    reflCam.far=camera.far;
    reflCam.updateMatrixWorld();
    reflCam.projectionMatrix.copy(camera.projectionMatrix);
    const tm=uniforms.uTexMatrix.value;
    tm.set(0.5,0,0,0.5, 0,0.5,0,0.5, 0,0,0.5,0.5, 0,0,0,1);
    tm.multiply(reflCam.projectionMatrix).multiply(reflCam.matrixWorldInverse);
    plane.setFromNormalAndCoplanarPoint(N,O.set(0,level,0)).applyMatrix4(reflCam.matrixWorldInverse);
    clip.set(plane.normal.x,plane.normal.y,plane.normal.z,plane.constant);
    const p=reflCam.projectionMatrix.elements;
    q.set((Math.sign(clip.x)+p[8])/p[0],(Math.sign(clip.y)+p[9])/p[5],-1,(1+p[10])/p[14]);
    clip.multiplyScalar(2/clip.dot(q));
    p[2]=clip.x;p[6]=clip.y;p[10]=clip.z+1;p[14]=clip.w;
    reflCam.projectionMatrixInverse.copy(reflCam.projectionMatrix).invert();

    const was=hidden.map(o=>o.visible);
    mesh.visible=false;hidden.forEach(o=>{o.visible=false;});
    const prevTarget=renderer.getRenderTarget(),prevShadow=renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate=false;
    renderer.setRenderTarget(rt);
    renderer.clear();
    renderer.render(scene,reflCam);
    renderer.setRenderTarget(prevTarget);
    renderer.shadowMap.autoUpdate=prevShadow;
    mesh.visible=true;hidden.forEach((o,i)=>{o.visible=was[i];});
  }

  return{
    mesh,renderReflection,
    dispose(){rt.dispose();},
    setStylized(on){stylized=on;defines();},
    // Open water limited to a lake group: `shore` {texture, rect} is its signed shore distance (water > 0), `level`
    // its surface height. null goes back to the open sea at 0.
    setLake(next){
      lake=!!next;level=next?.level??0;
      uniforms.uShore.value=next?next.shore.texture:openSeaShore();
      uniforms.uShoreRect.value=next?next.shore.rect:new THREE.Vector4(0,0,1,1);
      defines();
    },
    setReflections(on){uniforms.uReflect.value=on?1:0;},
    setWakeLook({height,opacity,foam,wash}){
      if(height!=null)uniforms.uWakeHeight.value=height;
      if(opacity!=null)uniforms.uWakeOpacity.value=opacity;
      if(foam)uniforms.uFoamColor.value.set(foam);
      if(wash)uniforms.uAerColor.value.set(wash);
    },
    update(camera,t,mood){
      mesh.position.set(Math.round(camera.position.x/SNAP)*SNAP,level,Math.round(camera.position.z/SNAP)*SNAP);
      uniforms.uTime.value=t;
      uniforms.uAmp.value=waves.amp;
      uniforms.uChoppy.value=waves.choppy;
      uniforms.uDeep.value.copy(mood.water);
      uniforms.uShallow.value.copy(mood.shallow);
      uniforms.uSunDir.value.copy(mood.sunDir);
      uniforms.uSunColor.value.copy(mood.sun);
      uniforms.uSkyTop.value.copy(mood.top);
      uniforms.uSkyHor.value.copy(mood.hor);
    }
  };
}
