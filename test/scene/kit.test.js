import {describe,test as base,expect} from "vitest";
import * as THREE from "three";
import {boneFields,kitLandmarks,addKitFields,headShape,rimAngle,createHeadgear,tuckHair,KIT} from "../../src/scene/boat/kit.js";

const V=(x,y,z)=>new THREE.Vector3(x,y,z);
const BIND={pelvis:V(0,0.93,0),spine_02:V(0,1.16,0),neck_01:V(0,1.48,0),upperarm_l:V(0.15,1.42,0),lowerarm_l:V(0.39,1.42,0),hand_l:V(0.64,1.42,0)};

// A T-posed arm: shoulder → elbow → wrist, one vertex per bone sample.
function armMesh(samples){
  const names=["pelvis","spine_02","neck_01","upperarm_l","lowerarm_l","hand_l"];
  const bones=names.map(n=>{const b=new THREE.Bone();b.name=n;b.position.copy(BIND[n]);return b;});
  const g=new THREE.BufferGeometry();
  g.setAttribute("position",new THREE.Float32BufferAttribute(samples.flatMap(s=>s.p),3));
  g.setAttribute("skinIndex",new THREE.Uint16BufferAttribute(samples.flatMap(s=>[names.indexOf(s.bone),0,0,0]),4));
  g.setAttribute("skinWeight",new THREE.Float32BufferAttribute(samples.flatMap(()=>[1,0,0,0]),4));
  const mesh=new THREE.SkinnedMesh(g,new THREE.MeshStandardMaterial());
  const skeleton=new THREE.Skeleton(bones,bones.map(b=>new THREE.Matrix4().makeTranslation(-b.position.x,-b.position.y,-b.position.z)));
  mesh.bind(skeleton,new THREE.Matrix4());
  return mesh;
}

const sphere=(r,center)=>{const pts=[];for(let i=0;i<400;i++){const u=Math.acos(1-2*(i+0.5)/400),v=i*2.39996;pts.push(V(Math.sin(u)*Math.cos(v),Math.cos(u),Math.sin(u)*Math.sin(v)).multiplyScalar(r).add(center));}return pts;};

const test=base.extend({
  lm:async({},use)=>use(kitLandmarks(BIND,0)),
  head:async({},use)=>use({center:V(0,1.66,0),points:sphere(0.1,V(0,1.66,0))})
});

describe("rider kit",()=>{
  test("short sleeves: jersey near the shoulder, skin above the elbow",({lm})=>{
    // given
    const seg={len:0.24,along:p=>(p.x-0.15)/0.24};
    // when
    const shoulder=boneFields("upperarm",V(0.2,1.42,0),seg,lm),elbow=boneFields("upperarm",V(0.36,1.42,0),seg,lm);
    // then
    expect(shoulder[0]).toBeGreaterThan(0);
    expect(elbow[0]).toBeLessThan(0);
  });

  test("bib shorts end above the knee, socks and shoes start at the shin",({lm})=>{
    // given
    const thigh={len:0.41,along:p=>(0.94-p.y)/0.41},calf={len:0.46,along:p=>(0.53-p.y)/0.46};
    // when
    const hip=boneFields("thigh",V(0.1,0.85,0),thigh,lm),knee=boneFields("thigh",V(0.1,0.56,0),thigh,lm);
    const shin=boneFields("calf",V(0.1,0.4,0),calf,lm),ankle=boneFields("calf",V(0.1,0.09,0),calf,lm),foot=boneFields("foot",V(0.1,0.01,0.1),null,lm);
    // then
    expect(hip[1]).toBeGreaterThan(0);
    expect(knee[1]).toBeLessThan(0);
    expect(shin[2]).toBeLessThan(0);
    expect(ankle[2]).toBeGreaterThan(0);
    expect(foot[3]).toBeGreaterThan(0);
    expect(foot[5]).toBeGreaterThan(0);
  });

  test("the jersey covers the trunk between hem and collar",({lm})=>{
    // given
    const chest=V(0,1.25,0.1),neck=V(0,1.56,0),hips=V(0,0.9,0);
    // when
    const [c,n,h]=[chest,neck,hips].map(p=>boneFields("spine_02",p,null,lm)[0]);
    // then
    expect(c).toBeGreaterThan(0);
    expect(n).toBeLessThan(0);
    expect(h).toBeLessThan(0);
  });

  test("skinned vertices get blended garment fields",()=>{
    // given
    const mesh=armMesh([{bone:"upperarm_l",p:[0.2,1.42,0]},{bone:"upperarm_l",p:[0.37,1.42,0]},{bone:"hand_l",p:[0.7,1.42,0]}]);
    // when
    addKitFields(mesh);
    // then
    const a=mesh.geometry.attributes.kitA,b=mesh.geometry.attributes.kitB;
    expect(a.getX(0)).toBeGreaterThan(0);
    expect(a.getX(1)).toBeLessThan(0);
    expect(b.getX(2)).toBeGreaterThan(0);
    expect(b.getZ(2)).toBeCloseTo(1.42);
  });

  test("the head shape follows the head's radius",({head})=>{
    // when
    const shape=headShape(head.points,head.center);
    // then
    for(const [th,ph] of [[0,0.5],[1.5,1],[3,1.4],[4.5,0.8]])expect(shape(th,ph)).toBeCloseTo(0.1,1);
  });

  test("the road kit has glasses and no helmet",({head})=>{
    // when
    const headgear=createHeadgear(head.points,1.66);
    // then
    expect(headgear.children.length).toBeGreaterThan(0);
    expect(headgear.userData.shell).toBeUndefined();
  });

  test("the helmet rim sits higher at the brow than at the back",()=>{
    // when
    const front=rimAngle(0),side=rimAngle(Math.PI/2),back=rimAngle(Math.PI);
    // then
    expect(front).toBeLessThan(side);
    expect(side).toBeLessThan(back);
  });

  test("hair above the rim is tucked inside the shell, hair below it stays",({head})=>{
    // given
    const helmet=createHeadgear(head.points,1.66,{...KIT,helmet:"#ffffff"});
    const g=new THREE.BufferGeometry();
    g.setAttribute("position",new THREE.Float32BufferAttribute([0,1.84,-0.02, 0,1.55,-0.12],3));
    // when
    tuckHair(g,new THREE.Matrix4(),helmet);
    // then
    const pos=g.attributes.position,top=V().fromBufferAttribute(pos,0),nape=V().fromBufferAttribute(pos,1);
    expect(top.distanceTo(head.center)).toBeLessThan(0.115);
    expect(nape.toArray()).toEqual([0,1.55,-0.12].map(v=>expect.closeTo(v,5)));
  });
});
