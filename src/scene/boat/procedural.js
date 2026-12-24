import * as THREE from "three";
import {sailMesh} from "./sails.js";

export const BOW_Z=-2.75,STERN_Z=2.6;
const NS=32,NP=14;

const beam=t=>t<=0.6?Math.pow(1-Math.pow(1-t/0.6,2.2),0.6):1-0.18*((t-0.6)/0.4)**2;
const sheer=t=>0.62-0.28*t+0.18*t*t;
const keelLine=t=>-0.05-0.5*Math.pow(Math.sin(Math.PI*Math.pow(t,0.8)*0.92),0.7);
const zAt=t=>BOW_Z+(STERN_Z-BOW_Z)*t;
const tAt=z=>(z-BOW_Z)/(STERN_Z-BOW_Z);
export const deckY=(x,z)=>{const t=Math.min(1,Math.max(0,tAt(z))),b=Math.max(0.05,beam(t));return sheer(t)+0.04*(1-Math.min(1,(x/b)**2));};

function section(t){
  const b=beam(t),ys=sheer(t),d=keelLine(t),px=1.6+(0.7-1.6)*t,pts=[];
  for(let j=0;j<=NP;j++){
    const phi=j/NP*Math.PI/2;
    pts.push([b*Math.pow(Math.sin(phi),px),d+(ys-d)*(1-Math.cos(phi))]);
  }
  return pts;
}

function hullGeometry(){
  const row=2*NP+1,pos=[],idx=[];
  for(let s=0;s<=NS;s++){
    const t=s/NS,z=zAt(t),sec=section(t);
    for(let j=NP;j>=1;j--)pos.push(-sec[j][0],sec[j][1],z);
    for(let j=0;j<=NP;j++)pos.push(sec[j][0],sec[j][1],z);
  }
  for(let s=0;s<NS;s++)for(let j=0;j<row-1;j++){
    const a=s*row+j,b=a+1,c=a+row,d=c+1;
    idx.push(a,b,c,b,d,c);
  }
  const center=pos.length/3,sec=section(1),zs=STERN_Z;
  pos.push(0,(sheer(1)+keelLine(1))/2,zs);
  const base=NS*row;
  for(let j=0;j<row-1;j++)idx.push(center,base+j,base+j+1);
  const g=new THREE.BufferGeometry();
  g.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function applyHullBands(mat,colors){
  mat.userData.bands={bottom:{value:new THREE.Color(colors.bottom)},boot:{value:new THREE.Color(colors.boot)},top:{value:new THREE.Color(colors.top)},cove:{value:new THREE.Color(colors.cove)}};
  mat.onBeforeCompile=sh=>{
    const b=mat.userData.bands;
    Object.assign(sh.uniforms,{uBottom:b.bottom,uBoot:b.boot,uTop:b.top,uCove:b.cove});
    sh.vertexShader=sh.vertexShader.replace("#include <common>","#include <common>\nvarying float vHullY;")
      .replace("#include <begin_vertex>","#include <begin_vertex>\nvHullY=position.y;");
    sh.fragmentShader=sh.fragmentShader.replace("#include <common>","#include <common>\nvarying float vHullY;uniform vec3 uBottom;uniform vec3 uBoot;uniform vec3 uTop;uniform vec3 uCove;")
      .replace("#include <color_fragment>",`#include <color_fragment>
        vec3 hc=vHullY<-0.19?uBottom:(vHullY<-0.12?uBoot:uTop);
        if(vHullY>0.36&&vHullY<0.40)hc=uCove;
        diffuseColor.rgb*=hc;`);
  };
  mat.customProgramCacheKey=()=>"hull-bands";
  return mat;
}

function deckGeometry(){
  const outline=new THREE.Shape();
  const N=40;
  for(let i=0;i<=N;i++){const t=i/N;outline[i?"lineTo":"moveTo"](beam(t)*0.995,zAt(t));}
  for(let i=N;i>=0;i--){const t=i/N;outline.lineTo(-beam(t)*0.995,zAt(t));}
  const hole=new THREE.Path();
  hole.moveTo(-0.46,0.98);hole.lineTo(-0.46,2.32);hole.lineTo(0.46,2.32);hole.lineTo(0.46,0.98);hole.lineTo(-0.46,0.98);
  const cabinHole=new THREE.Path();
  cabinHole.moveTo(-0.58,-1.0);cabinHole.lineTo(-0.58,0.95);cabinHole.lineTo(0.58,0.95);cabinHole.lineTo(0.58,-1.0);cabinHole.lineTo(-0.58,-1.0);
  outline.holes.push(hole,cabinHole);
  const g=new THREE.ShapeGeometry(outline,6);
  const p=g.attributes.position;
  for(let i=0;i<p.count;i++){const x=p.getX(i),z=p.getY(i);p.setXYZ(i,x,deckY(x,z),z);}
  g.computeVertexNormals();
  return g;
}

function cabinGeometry(){
  const s=new THREE.Shape();
  s.moveTo(1.0,0.0);s.lineTo(-0.95,0.0);s.lineTo(-0.95,0.36);s.lineTo(0.55,0.36);s.lineTo(1.0,0.14);s.lineTo(1.0,0.0);
  const g=new THREE.ExtrudeGeometry(s,{depth:1.12,bevelEnabled:true,bevelThickness:0.03,bevelSize:0.03,bevelSegments:2,curveSegments:4});
  g.translate(0,0,-0.56);g.rotateY(Math.PI/2);g.translate(0,0.46,0);
  return g;
}

function finGeometry(points,thickness){
  const s=new THREE.Shape();
  points.forEach(([z,y],i)=>s[i?"lineTo":"moveTo"](-z,y));
  const g=new THREE.ExtrudeGeometry(s,{depth:thickness,bevelEnabled:true,bevelThickness:thickness*0.4,bevelSize:thickness*0.4,bevelSegments:2});
  g.translate(0,0,-thickness/2);g.rotateY(Math.PI/2);
  return g;
}

function rod(a,b,r,role){
  const len=a.distanceTo(b),m=new THREE.Mesh(new THREE.CylinderGeometry(r,r,len,5,1));
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),b.clone().sub(a).normalize());
  m.userData.role=role;
  return m;
}

const V=(x,y,z)=>new THREE.Vector3(x,y,z);
const part=(geo,role,cast=true)=>{const m=new THREE.Mesh(geo);m.userData.role=role;m.castShadow=cast;m.receiveShadow=true;return m;};

export function createProceduralHull(){
  const g=new THREE.Group();
  const hull=part(hullGeometry(),"hull");g.add(hull);
  g.add(part(deckGeometry(),"deck"));
  g.add(part(cabinGeometry(),"cabin"));
  const well=part(new THREE.BoxGeometry(0.92,0.36,1.34),"well",false);well.position.set(0,0.36,1.65);g.add(well);
  const cockpitFloor=part(new THREE.BoxGeometry(0.9,0.02,1.3),"deck",false);cockpitFloor.position.set(0,0.215,1.65);g.add(cockpitFloor);
  [-1,1].forEach(side=>{
    const bench=part(new THREE.BoxGeometry(0.26,0.06,1.2),"cushion");bench.position.set(side*0.33,0.36,1.65);g.add(bench);
    for(let i=0;i<3;i++){
      const w=part(new THREE.BoxGeometry(0.02,0.1,0.34),"window",false);
      w.position.set(side*0.6,0.7,-0.65+i*0.48);g.add(w);
    }
  });
  const hatch=part(new THREE.BoxGeometry(0.5,0.04,0.5),"window",false);hatch.position.set(0,0.86,-0.2);g.add(hatch);
  const keel=part(finGeometry([[-0.55,-0.45],[0.25,-0.45],[0.12,-1.45],[-0.3,-1.45]],0.09),"keel");g.add(keel);
  const bulb=part(new THREE.CapsuleGeometry(0.12,0.6,4,8),"keel");bulb.rotation.x=Math.PI/2;bulb.position.set(0,-1.47,-0.08);g.add(bulb);
  const rudder=part(finGeometry([[2.12,-0.25],[2.42,-0.25],[2.38,-1.0],[2.2,-1.0]],0.05),"hull");g.add(rudder);
  g.add(rod(V(0,0.5,2.32),V(0,0.62,1.5),0.025,"trim"));

  const ts=[0.2,0.36,0.52,0.68,0.84],H=0.55;
  [-1,1].forEach(side=>{
    const tops=ts.map(t=>{const z=zAt(t),x=side*(beam(t)-0.07),y=deckY(x,z);g.add(rod(V(x,y,z),V(x,y+H,z),0.012,"metal"));return V(x,y+H,z);});
    for(let i=0;i<tops.length-1;i++)g.add(rod(tops[i],tops[i+1],0.006,"metal"));
    g.add(rod(tops[0],V(0,sheer(0.03)+H*0.85,zAt(0.03)),0.012,"metal"));
    g.add(rod(tops[tops.length-1],V(side*0.7,sheer(1)+H,STERN_Z-0.05),0.012,"metal"));
  });
  return g;
}

export const RIG={
  mastZ:-0.45,mastTop:6.1,boomY:1.05,
  main:{head:V(0,5.9,-0.45),tack:V(0,1.15,-0.45),clew:V(0,1.15,2.15),pivot:new THREE.Vector2(0,-0.45)},
  jib:{head:V(0,5.2,-0.77),tack:V(0,0.9,-2.49),clew:V(0,1.3,-0.6),pivot:new THREE.Vector2(0,-2.49)}
};

export function createRig({mastBase=0.5}={}){
  const g=new THREE.Group();
  const mastLen=RIG.mastTop-mastBase;
  const mast=part(new THREE.CylinderGeometry(0.045,0.065,mastLen,8),"metal");mast.position.set(0,mastBase+mastLen/2,RIG.mastZ);g.add(mast);
  const boomPivot=new THREE.Group();boomPivot.position.set(0,RIG.boomY,RIG.mastZ);g.add(boomPivot);
  const boom=part(new THREE.CylinderGeometry(0.04,0.04,2.7,8),"metal");boom.rotation.x=Math.PI/2;boom.position.z=1.32;boomPivot.add(boom);
  const sp=3.3;
  [-1,1].forEach(side=>{
    const tip=V(side*0.55,sp,RIG.mastZ+0.05);
    g.add(rod(V(0,sp,RIG.mastZ),tip,0.015,"metal"));
    g.add(rod(V(0,5.6,RIG.mastZ),tip,0.006,"rigging"));
    g.add(rod(tip,V(side*0.95,0.52,RIG.mastZ+0.1),0.006,"rigging"));
  });
  g.add(rod(V(0,RIG.mastTop-0.1,RIG.mastZ),V(0,0.66,-2.62),0.006,"rigging"));
  g.add(rod(V(0,RIG.mastTop-0.1,RIG.mastZ),V(0,0.56,STERN_Z-0.05),0.006,"rigging"));
  const main=sailMesh(RIG.main,8,6);main.userData.role="sail";
  const jib=sailMesh(RIG.jib,7,5);jib.userData.role="jib";
  g.add(main,jib);
  const pennant=part(new THREE.ConeGeometry(0.12,0.6,3),"pennant");pennant.rotation.x=-Math.PI/2;pennant.position.set(0,RIG.mastTop+0.05,RIG.mastZ+0.32);g.add(pennant);
  const fishingRod=part(new THREE.CylinderGeometry(0.012,0.025,1.8,5),"rod");fishingRod.position.set(0.7,0.95,2.1);fishingRod.rotation.set(0.95,0,-0.55);g.add(fishingRod);
  return{group:g,main,jib,boomPivot,pennant,rodTip:V(1.17,1.4,2.73)};
}

export {applyHullBands};
