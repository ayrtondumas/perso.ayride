import {describe,test as base,expect} from "vitest";
import * as THREE from "three";
import {slim,profile,LEAN} from "../../src/scene/boat/physique.js";

const RIG=[
  ["pelvis",null,[0,0.93,0]],["spine_01","pelvis",[0,0.12,0]],["spine_02","spine_01",[0,0.11,0]],
  ["spine_03","spine_02",[0,0.13,0]],["neck_01","spine_03",[0,0.2,0]],
  ["clavicle_l","spine_03",[0.03,0.18,0]],["upperarm_l","clavicle_l",[0.18,-0.04,0]],["lowerarm_l","upperarm_l",[0.25,0,0]],["hand_l","lowerarm_l",[0.24,0,0]],
  ["clavicle_r","spine_03",[-0.03,0.18,0]],["upperarm_r","clavicle_r",[-0.18,-0.04,0]],["lowerarm_r","upperarm_r",[-0.25,0,0]],["hand_r","lowerarm_r",[-0.24,0,0]]
];

// A T-posed body: one vertex per sample, each skinned to one bone.
function bodyMesh(samples){
  const names=RIG.map(r=>r[0]),bones=RIG.map(([n,,p])=>{const b=new THREE.Bone();b.name=n;b.position.fromArray(p);return b;});
  RIG.forEach(([,parent],i)=>{if(parent)bones[names.indexOf(parent)].add(bones[i]);});
  bones[0].updateMatrixWorld(true);
  const g=new THREE.BufferGeometry();
  g.setAttribute("position",new THREE.Float32BufferAttribute(samples.flatMap(s=>s.p),3));
  g.setAttribute("normal",new THREE.Float32BufferAttribute(samples.flatMap(()=>[0,0,1]),3));
  g.setAttribute("skinIndex",new THREE.Uint16BufferAttribute(samples.flatMap(s=>[names.indexOf(s.bone),0,0,0]),4));
  g.setAttribute("skinWeight",new THREE.Float32BufferAttribute(samples.flatMap(()=>[1,0,0,0]),4));
  const mesh=new THREE.SkinnedMesh(g,new THREE.MeshStandardMaterial());
  mesh.add(bones[0]);
  const skeleton=new THREE.Skeleton(bones);
  mesh.bind(skeleton,new THREE.Matrix4());
  return mesh;
}

const at=(mesh,i)=>new THREE.Vector3().fromBufferAttribute(mesh.geometry.attributes.position,i);

const test=base.extend({
  body:async({},use)=>use(bodyMesh([
    {p:[0.18,1.32,0],bone:"spine_03"},
    {p:[0,1.32,-0.15],bone:"spine_03"},
    {p:[0,1.32,0.11],bone:"spine_03"},
    {p:[0.14,1.0,0],bone:"pelvis"},
    {p:[0.3,1.3,-0.07],bone:"upperarm_l"},
    {p:[0.3,1.42,0],bone:"upperarm_l"},
    {p:[0.6,1.42,0],bone:"hand_l"}
  ]))
});

describe("rider physique",()=>{
  test("profiles interpolate between their points and hold past the ends",()=>{
    // given
    const points=[[0,1],[1,0.8]];
    // when
    const [before,mid,after]=[-1,0.5,2].map(u=>profile(points,u));
    // then
    expect(before).toBe(1);
    expect(mid).toBeCloseTo(0.9);
    expect(after).toBe(0.8);
  });

  test("the chest narrows and the upper back flattens more than the chest front",({body})=>{
    // given
    const [side,back,front]=[0,1,2].map(i=>at(body,i));
    // when
    slim(body);
    // then
    expect(Math.abs(at(body,0).x)).toBeLessThan(side.x*0.9);
    expect(at(body,1).z/back.z).toBeLessThan(at(body,2).z/front.z);
  });

  test("the hips keep their width",({body})=>{
    // given
    const hip=at(body,3);
    // when
    slim(body);
    // then
    expect(at(body,3).distanceTo(hip)).toBeLessThan(1e-6);
  });

  test("the upper arm thins around its bone and moves in with the shoulder",({body})=>{
    // given
    const under=at(body,4),hand=at(body,6);
    // when
    slim(body);
    // then
    expect(at(body,4).y-1.42).toBeGreaterThan(under.y-1.42);
    expect(hand.x-at(body,6).x).toBeCloseTo(LEAN.shoulder);
  });

  test("the moved arm bones still carry their skin at rest",({body})=>{
    // given
    const sk=body.skeleton,hand=sk.bones.find(b=>b.name==="hand_l");
    // when
    slim(body);
    body.updateMatrixWorld(true);
    // then
    const skinned=at(body,6).applyMatrix4(sk.boneInverses[sk.bones.indexOf(hand)]).applyMatrix4(hand.matrixWorld);
    expect(skinned.distanceTo(at(body,6))).toBeLessThan(1e-6);
  });
});
