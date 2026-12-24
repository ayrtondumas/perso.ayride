import * as THREE from "three";
import {mergeVertices} from "three/examples/jsm/utils/BufferGeometryUtils.js";

// The road cyclist's kit, drawn over the Quaternius body: jersey, bib shorts, socks, shoes and mitts are painted by
// the body's shader from per-vertex garment fields (signed metres inside each garment, blended by skin weight, so
// the edges cut straight across triangles), and the glasses (and the helmet, when `helmet` has a colour) are built
// around the head's own shape.
export const KIT={
  jersey:"#d81e2c",band:"#f4f4f2",trim:"#15171c",shorts:"#121316",gripper:"#d81e2c",sock:"#f2f2f0",shoe:"#f4f4f2",
  sole:"#17181c",glove:"#15171c",helmet:null,vent:"#0e0f12",helmetBand:"#d81e2c",lens:"#1b1d24",frame:"#15171c"
};

const glsl=x=>x.toFixed(3);
const SLEEVE=0.6,LEG=0.76,SOCK=0.68,ANKLE=0.94,WRIST=0.93,KNUCKLE=0.5,LIMIT=0.08,IN=LIMIT,OUT=-LIMIT;
const CHILD={upperarm:"lowerarm",lowerarm:"hand",thigh:"calf",calf:"foot",thumb_02:"thumb_03",
  index_01:"index_02",middle_01:"middle_02",ring_01:"ring_02",pinky_01:"pinky_02"};
const TRUNK=new Set(["pelvis","spine_01","spine_02","spine_03"]);
// Matte knit: rough, a weak specular that never turns mirror-like at grazing angles, a soft sheen in the cloth's own
// colour instead (Charlie, the physical material's sheen); the shorts' Lycra a little smoother.
export const FABRIC={jersey:0.9,shorts:0.78,specular:0.45,f90:0.4,sheen:0.55,sheenRoughness:0.65,bump:0.12};

// Garment fields seen from one bone: [jersey, shorts, sock, shoe, glove, sole], > 0 inside.
export function boneFields(base,p,seg,lm){
  const y=p.y,torso=Math.min(y-lm.hem,lm.collar-y),t=seg?seg.along(p):0,L=seg?.len??0;
  if(TRUNK.has(base))return[torso,lm.waist-y,OUT,OUT,OUT,OUT];
  if(base==="clavicle"||base==="neck_01"||base==="Head")return[torso,OUT,OUT,OUT,OUT,OUT];
  if(base==="upperarm")return[(SLEEVE-t)*L,OUT,OUT,OUT,OUT,OUT];
  if(base==="lowerarm")return[OUT,OUT,OUT,OUT,(t-WRIST)*L,OUT];
  if(base==="hand"||base==="thumb_01")return[OUT,OUT,OUT,OUT,IN,OUT];
  if(/_01$|^thumb_02$/.test(base))return[OUT,OUT,OUT,OUT,(KNUCKLE-t)*L,OUT];
  if(base==="thigh")return[torso,(LEG-t)*L,OUT,OUT,OUT,OUT];
  if(base==="calf")return[OUT,OUT,(t-SOCK)*L,(t-ANKLE)*L,OUT,lm.sole-y];
  if(base==="foot"||base==="ball")return[OUT,OUT,IN,IN,OUT,lm.sole-y];
  return[OUT,OUT,OUT,OUT,OUT,OUT];
}

const segment=(a,b)=>{
  const d=b.clone().sub(a),len=d.length();
  return{len,along:p=>p.clone().sub(a).dot(d)/(len*len)};
};

// Bind-pose bone positions by name, from the skeleton's inverse bind matrices.
export function bindPositions(mesh){
  const m=new THREE.Matrix4();
  return Object.fromEntries(mesh.skeleton.bones.map((b,i)=>[b.name,new THREE.Vector3().setFromMatrixPosition(m.copy(mesh.skeleton.boneInverses[i]).invert())]));
}

// Where the jersey and shorts start and end, from the bind pose: hem just over the hips, collar at the base of the
// neck, bibs up to the chest, the chest band between, soles 2 cm thick.
export function kitLandmarks(bind,floor){
  const neck=bind.neck_01.y,mid=bind.spine_02.y,band=mid+0.35*(neck-mid);
  return{hem:bind.pelvis.y+0.055,collar:neck+0.015,waist:mid,sole:floor+0.022,band:[band-0.03,band+0.03]};
}

// Adds the `kitA` (jersey, shorts, sock, shoe) and `kitB` (glove, sole, bind height) attributes to a skinned body.
export function addKitFields(mesh){
  const g=mesh.geometry,pos=g.attributes.position,idx=g.attributes.skinIndex,wt=g.attributes.skinWeight;
  const bind=bindPositions(mesh),bones=mesh.skeleton.bones,p=new THREE.Vector3();
  const box=new THREE.Box3().setFromBufferAttribute(pos);
  const lm=kitLandmarks(bind,box.min.y);
  const info=bones.map(b=>{
    const side=b.name.match(/_(l|r)$/)?.[0]??"",base=side?b.name.slice(0,-2):b.name,child=CHILD[base];
    return{base,seg:child&&bind[child+side]?segment(bind[b.name],bind[child+side]):null};
  });
  const a=new Float32Array(pos.count*4),bAttr=new Float32Array(pos.count*4);
  for(let i=0;i<pos.count;i++){
    p.fromBufferAttribute(pos,i).applyMatrix4(mesh.bindMatrix);
    const f=[0,0,0,0,0,0];
    for(let k=0;k<4;k++){
      const w=wt.getComponent(i,k);
      if(w<=0)continue;
      const {base,seg}=info[idx.getComponent(i,k)];
      boneFields(base,p,seg,lm).forEach((v,j)=>{f[j]+=w*Math.max(-LIMIT,Math.min(LIMIT,v));});
    }
    a.set(f.slice(0,4),i*4);bAttr.set([f[4],f[5],p.y,0],i*4);
  }
  g.setAttribute("kitA",new THREE.BufferAttribute(a,4));
  g.setAttribute("kitB",new THREE.BufferAttribute(bAttr,4));
  return lm;
}

const color=c=>({value:new THREE.Color(c)});

// Paints the kit in the body material from the fields above; cloth is a little smoother than skin and flattens the
// body's normal map (no navel through the jersey).
// The body's material as a MeshPhysicalMaterial, for the cloth sheen.
export function fabricMaterial(material){
  const m=new THREE.MeshPhysicalMaterial();
  THREE.MeshStandardMaterial.prototype.copy.call(m,material);
  m.defines={STANDARD:"",PHYSICAL:""};
  m.sheen=1;m.sheenColor.set(1,1,1);m.sheenRoughness=FABRIC.sheenRoughness;
  return m;
}

export function dressMaterial(material,lm,kit=KIT){
  const u={uJersey:color(kit.jersey),uBand:color(kit.band),uTrim:color(kit.trim),uShorts:color(kit.shorts),uGripper:color(kit.gripper),
    uSock:color(kit.sock),uShoe:color(kit.shoe),uSole:color(kit.sole),uGlove:color(kit.glove),uBandY:{value:new THREE.Vector2(...lm.band)}};
  material.onBeforeCompile=sh=>{
    Object.assign(sh.uniforms,u);
    sh.vertexShader=sh.vertexShader
      .replace("#include <common>","#include <common>\nattribute vec4 kitA;\nattribute vec4 kitB;\nvarying vec4 vKitA;\nvarying vec4 vKitB;")
      .replace("#include <begin_vertex>","#include <begin_vertex>\nvKitA=kitA;vKitB=kitB;");
    sh.fragmentShader=sh.fragmentShader
      .replace("#include <common>",`#include <common>
varying vec4 vKitA;varying vec4 vKitB;
uniform vec3 uJersey,uBand,uTrim,uShorts,uGripper,uSock,uShoe,uSole,uGlove;uniform vec2 uBandY;
float kitIn(float f){float w=max(fwidth(f),1e-4);return smoothstep(-w,w,f);}`)
      .replace("#include <map_fragment>",`#include <map_fragment>
float kJ=kitIn(vKitA.x),kS=kitIn(vKitA.y),kK=kitIn(vKitA.z),kH=kitIn(vKitA.w),kG=kitIn(vKitB.x),kO=kitIn(vKitB.y);
vec3 kitC=diffuseColor.rgb;
kitC=mix(kitC,mix(uShorts,uGripper,1.0-kitIn(vKitA.y-0.025)),kS);
kitC=mix(kitC,uSock,kK);
kitC=mix(kitC,mix(uShoe,uSole,kO),kH);
kitC=mix(kitC,uGlove,kG);
vec3 jersey=mix(uJersey,uBand,kitIn(min(vKitB.z-uBandY.x,uBandY.y-vKitB.z)));
kitC=mix(kitC,mix(jersey,uTrim,1.0-kitIn(vKitA.x-0.014)),kJ);
float kitCloth=max(max(max(kJ,kS),max(kK,kH)),kG);
diffuseColor.rgb=kitC;`)
      .replace("#include <roughnessmap_fragment>",`#include <roughnessmap_fragment>
roughnessFactor=mix(roughnessFactor,mix(${glsl(FABRIC.jersey)},${glsl(FABRIC.shorts)},kS*(1.0-kJ)),kitCloth);`)
      .replace("#include <lights_physical_fragment>",`#include <lights_physical_fragment>
material.specularColor*=1.0-${glsl(1-FABRIC.specular)}*kitCloth;
material.specularColorBlended=mix(material.specularColor,diffuseColor.rgb,metalnessFactor);
material.specularF90=mix(material.specularF90,${glsl(FABRIC.f90)},kitCloth);
#ifdef USE_SHEEN
material.sheenColor*=kitCloth*${glsl(FABRIC.sheen)}*mix(diffuseColor.rgb,vec3(1.0),0.25);
#endif`)
      .replace("mapN.xy *= normalScale;",`mapN.xy *= normalScale*(1.0-${glsl(1-FABRIC.bump)}*kitCloth);`);
  };
  material.customProgramCacheKey=()=>"rider-kit";
  material.needsUpdate=true;
}

// The head's outer radius from `center` in each direction (theta around +Y from the face, +Z; phi down from the top),
// the furthest head vertex within a cone, smoothed.
export function headShape(points,center,{nt=48,np=24,cone=0.22,passes=3}={}){
  const r=new Float32Array(nt*np),dir=new THREE.Vector3(),d=new THREE.Vector3(),cosCone=Math.cos(cone);
  const rel=points.map(p=>{const v=p.clone().sub(center);return{v,l:v.length()};});
  for(let j=0;j<np;j++)for(let i=0;i<nt;i++){
    const th=i/nt*Math.PI*2,ph=(j+0.5)/np*Math.PI;
    dir.set(Math.sin(ph)*Math.sin(th),Math.cos(ph),Math.sin(ph)*Math.cos(th));
    let best=0;
    for(const {v,l} of rel){if(l>best&&d.copy(v).dot(dir)>cosCone*l)best=l;}
    r[j*nt+i]=best;
  }
  for(let p=0;p<passes;p++){
    const s=r.slice();
    for(let j=0;j<np;j++)for(let i=0;i<nt;i++){
      let sum=0,n=0;
      for(let dj=-1;dj<=1;dj++)for(let di=-1;di<=1;di++){
        const jj=j+dj;if(jj<0||jj>=np)continue;
        const v=s[jj*nt+(i+di+nt)%nt];if(v>0){sum+=v;n++;}
      }
      r[j*nt+i]=Math.max(s[j*nt+i],n?sum/n:0);
    }
  }
  return(th,ph)=>{
    const x=((th/(Math.PI*2))%1+1)%1*nt,y=Math.max(0,Math.min(np-1,ph/Math.PI*np-0.5));
    const i0=Math.floor(x),j0=Math.floor(y),fx=x-i0,fy=y-j0,j1=Math.min(np-1,j0+1);
    const at=(i,j)=>r[j*nt+(i%nt)];
    return(at(i0,j0)*(1-fx)+at(i0+1,j0)*fx)*(1-fy)+(at(i0,j1)*(1-fx)+at(i0+1,j1)*fx)*fy;
  };
}

// The helmet's lower edge, as an angle down from the top: above the brow at the front, over the ears, low at the back.
export const rimAngle=th=>THREE.MathUtils.degToRad(84-20*Math.cos(th));
const OUTER=0.032,INNER=0.009,TAIL=0.14;
const shellRadius=(shape,th,ph,pad)=>shape(th,ph)+pad+(pad>INNER?TAIL*0.2*Math.max(0,-Math.cos(th))**2*Math.sin(ph)**2:0);

function shellSurface(shape,center,pad,flip,nt=72,np=18){
  const pos=[],index=[];
  for(let j=0;j<=np;j++)for(let i=0;i<=nt;i++){
    const th=i/nt*Math.PI*2,ph=rimAngle(th)*j/np,r=shellRadius(shape,th,ph,pad);
    pos.push(center.x+r*Math.sin(ph)*Math.sin(th),center.y+r*Math.cos(ph),center.z+r*Math.sin(ph)*Math.cos(th));
  }
  for(let j=0;j<np;j++)for(let i=0;i<nt;i++){
    const a=j*(nt+1)+i,b=a+1,c=a+nt+1,d=c+1;
    if(flip)index.push(a,b,c,b,d,c);else index.push(a,c,b,b,c,d);
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));g.setIndex(index);
  const m=mergeVertices(g,1e-6);m.computeVertexNormals();
  return m;
}

function rimStrip(shape,center,nt=72){
  const pos=[],index=[];
  for(let i=0;i<=nt;i++){
    const th=i/nt*Math.PI*2,ph=rimAngle(th);
    for(const pad of [OUTER,INNER]){
      const r=shellRadius(shape,th,ph,pad);
      pos.push(center.x+r*Math.sin(ph)*Math.sin(th),center.y+r*Math.cos(ph),center.z+r*Math.sin(ph)*Math.cos(th));
    }
  }
  for(let i=0;i<nt;i++){const a=i*2;index.push(a,a+1,a+2,a+1,a+3,a+2);}
  const g=new THREE.BufferGeometry();
  g.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));g.setIndex(index);g.computeVertexNormals();
  return g;
}

// Vents: slots running front to back, laid out on the shell seen from above (azimuthal projection from the top).
const VENTS=[[0,0.82,-0.62],[0.34,0.78,-0.7],[-0.34,0.78,-0.7],[0.66,0.52,-0.42],[-0.66,0.52,-0.42],[0.17,1.0,0.9],[-0.17,1.0,0.9]];
function helmetMaterial(center,kit){
  const m=new THREE.MeshStandardMaterial({color:kit.helmet,roughness:0.32,metalness:0});
  const u={uCenter:{value:center.clone()},uVent:color(kit.vent),uBandC:color(kit.helmetBand)};
  m.onBeforeCompile=sh=>{
    Object.assign(sh.uniforms,u);
    sh.vertexShader=sh.vertexShader
      .replace("#include <common>","#include <common>\nuniform vec3 uCenter;\nvarying vec3 vShell;")
      .replace("#include <begin_vertex>","#include <begin_vertex>\nvShell=position-uCenter;");
    sh.fragmentShader=sh.fragmentShader
      .replace("#include <common>",`#include <common>
uniform vec3 uVent,uBandC;varying vec3 vShell;
float slot(vec2 q,float x,float z0,float z1,float w){float z=clamp(q.y,min(z0,z1),max(z0,z1));return length(q-vec2(x,z))-w;}`)
      .replace("#include <map_fragment>",`#include <map_fragment>
float th=atan(vShell.x,vShell.z),ph=acos(clamp(vShell.y/length(vShell),-1.0,1.0));
vec2 q=ph*vec2(sin(th),cos(th));
float d=1e3;
${VENTS.map(([x,z0,z1])=>`d=min(d,slot(q,${x.toFixed(2)},${z0.toFixed(2)},${z1.toFixed(2)},0.055));`).join("\n")}
float w=fwidth(d)+1e-4,vent=1.0-smoothstep(-w,w,d);
float rim=radians(84.0)-radians(20.0)*cos(th),bw=fwidth(ph)+1e-4,band=smoothstep(rim-0.13-bw,rim-0.13+bw,ph);
diffuseColor.rgb=mix(mix(diffuseColor.rgb,uBandC,band),uVent,vent);
float ventRough=vent;`)
      .replace("#include <roughnessmap_fragment>","#include <roughnessmap_fragment>\nroughnessFactor=mix(roughnessFactor,0.85,ventRough);");
  };
  m.customProgramCacheKey=()=>"rider-helmet";
  return m;
}

const tube=(points,radius,mat)=>{
  const m=new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points),24,radius,6,false),mat);
  m.castShadow=true;return m;
};
const spherical=(center,r,th,ph)=>new THREE.Vector3(center.x+r*Math.sin(ph)*Math.sin(th),center.y+r*Math.cos(ph),center.z+r*Math.sin(ph)*Math.cos(th));

// Wrap glasses, and the helmet (shell, vents, chin straps) when the kit has one, around a head given as bind-space
// vertices, with the eyes' height. Returns a group in the same bind space.
export function createHeadgear(headPoints,eyeY,kit=KIT){
  const box=new THREE.Box3().setFromPoints(headPoints),c=box.getCenter(new THREE.Vector3());
  const center=new THREE.Vector3(c.x,eyeY+0.005,c.z-0.012);
  const shape=headShape(headPoints,center);
  const group=new THREE.Group();group.name="headgear";
  if(kit.helmet)addHelmet(group,headPoints,c,center,shape,kit);
  addGlasses(group,center,shape,eyeY,kit);
  return group;
}

function addHelmet(group,headPoints,c,center,shape,kit){
  const shellMat=helmetMaterial(center,kit),dark=new THREE.MeshStandardMaterial({color:kit.vent,roughness:0.8});
  const outer=new THREE.Mesh(shellSurface(shape,center,OUTER,false),shellMat);
  const inner=new THREE.Mesh(shellSurface(shape,center,INNER,true),dark);
  const rim=new THREE.Mesh(rimStrip(shape,center),dark);
  outer.castShadow=inner.castShadow=rim.castShadow=true;
  group.add(outer,inner,rim);

  const chin=headPoints.reduce((a,p)=>p.z>c.z&&p.y<a.y?p:a,new THREE.Vector3(0,Infinity,0));
  const strapMat=new THREE.MeshStandardMaterial({color:kit.trim,roughness:0.7});
  for(const s of [1,-1]){
    const ear=spherical(center,shape(s*Math.PI/2,Math.PI*0.62)+0.006,s*Math.PI/2,Math.PI*0.62);
    const front=spherical(center,shellRadius(shape,s*1.2,rimAngle(1.2),INNER),s*1.2,rimAngle(1.2));
    const back=spherical(center,shellRadius(shape,s*2.2,rimAngle(2.2),INNER),s*2.2,rimAngle(2.2));
    const y=ear.clone().add(new THREE.Vector3(0,-0.01,0.012));
    const under=new THREE.Vector3(c.x+s*0.028,chin.y-0.006,chin.z-0.03);
    group.add(tube([front,y],0.0035,strapMat),tube([back,y],0.0035,strapMat),tube([y,y.clone().lerp(under,0.5).add(new THREE.Vector3(s*0.006,0,0)),under],0.0035,strapMat));
  }
  group.userData.shell={center,shape};
}

function addGlasses(group,center,shape,eyeY,kit){
  const lensMat=new THREE.MeshStandardMaterial({color:kit.lens,roughness:0.06,metalness:0.85});
  const frameMat=new THREE.MeshStandardMaterial({color:kit.frame,roughness:0.4});
  const eyePhi=Math.acos(Math.max(-1,Math.min(1,(eyeY-center.y)/0.1))),wrap=1.25,n=24,pos=[],index=[];
  const lensR=th=>shape(th,eyePhi)+0.011;
  for(let i=0;i<=n;i++){
    const th=-wrap+2*wrap*i/n,r=lensR(th),hh=0.017*(1-0.35*(Math.abs(th)/wrap)**2);
    for(const dy of [-hh,hh*1.05])pos.push(center.x+r*Math.sin(th),eyeY+dy+0.003,center.z+r*Math.cos(th));
  }
  for(let i=0;i<n;i++){const a=i*2;index.push(a,a+2,a+1,a+1,a+2,a+3);}
  const lensG=new THREE.BufferGeometry();
  lensG.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));lensG.setIndex(index);lensG.computeVertexNormals();
  const lens=new THREE.Mesh(lensG,lensMat);lens.material.side=THREE.DoubleSide;group.add(lens);
  const top=[];for(let i=0;i<=n;i++){const th=-wrap+2*wrap*i/n;top.push(spherical(center,lensR(th)+0.001,th,Math.PI/2).setY(eyeY+0.022));}
  group.add(tube(top,0.0028,frameMat));
  for(const s of [1,-1]){
    const a=s*wrap,b=s*1.9;
    group.add(tube([spherical(center,lensR(a),a,Math.PI/2).setY(eyeY+0.018),spherical(center,shape(b,eyePhi)+0.008,b,Math.PI/2).setY(eyeY+0.012)],0.0025,frameMat));
  }
}

// Hair under a helmet: anything above the rim is pulled inside the shell, so only what hangs below the edge shows.
export function tuckHair(geometry,toBind,helmet){
  const {center,shape}=helmet.userData.shell,pos=geometry.attributes.position,p=new THREE.Vector3(),back=toBind.clone().invert();
  for(let i=0;i<pos.count;i++){
    p.fromBufferAttribute(pos,i).applyMatrix4(toBind).sub(center);
    const l=p.length(),th=Math.atan2(p.x,p.z),ph=Math.acos(Math.max(-1,Math.min(1,p.y/(l||1))));
    const over=1-THREE.MathUtils.smoothstep(ph,rimAngle(th)-0.05,rimAngle(th)+0.12);
    const r=shape(th,ph)+INNER*0.6;
    if(over>0&&l>r){p.multiplyScalar(1+(r/l-1)*over);}
    p.add(center).applyMatrix4(back);
    pos.setXYZ(i,p.x,p.y,p.z);
  }
  pos.needsUpdate=true;geometry.computeVertexNormals();geometry.computeBoundingSphere();
}
