import * as THREE from "three";
import {bindPositions} from "./kit.js";

// The Quaternius "Superhero" bodies are built like bodybuilders: lats 39 cm across, an upper back 16 cm behind the
// spine, 41 cm upper arms. `slim` reshapes the body in bind space, before skinning (bones, pose and IK untouched),
// towards an ordinary lean rider: chest and lats narrowed, the upper back flattened, the upper arms thinned around
// their bone, the shoulder joints moved in by `shoulder` (m, the arm bones and their bind matrices with them).
// Profiles are [u, factor] along the trunk, u = 0 at the waist (spine_02) and 1 at the shoulder joint;
// the arm's along its upper arm bone, 0 at the shoulder and 1 at the elbow (the forearm beyond, the arm straight in
// the T-pose).
export const LEAN={
  width:[[0,1],[0.5,0.88],[0.75,0.85],[1,0.9],[1.25,0.95],[1.6,1]],
  back:[[0,1],[0.5,0.86],[0.8,0.8],[1,0.82],[1.3,0.9],[1.6,1]],
  front:[[0,1],[0.6,0.95],[1,0.95],[1.4,1]],
  arm:[[-0.25,1],[0,0.8],[0.15,0.78],[0.5,0.8],[0.85,0.88],[1.1,0.86],[1.35,0.86],[1.7,0.94],[1.95,1]],
  shoulder:0.03,
  narrow:[[0.2,0],[0.8,1],[1.4,1],[1.8,0]]
};

const TRUNK=/^(pelvis|spine_0\d|clavicle_[lr])$/,ARM=/^(upperarm|lowerarm)_[lr]$/;
const smooth=(a,b,x)=>{const t=Math.min(1,Math.max(0,(x-a)/(b-a)));return t*t*(3-2*t);};

// Bones from the upper arms down.
function armChains(bones){
  const chain=new Set();
  for(const b of bones)for(let o=b;o;o=o.parent)if(/^upperarm_[lr]$/.test(o.name)){chain.add(b);break;}
  return chain;
}

// Moves each upper arm bone `d` metres towards the spine: local position in its clavicle and the inverse bind
// matrices of the whole arm, so the skin follows.
function moveShoulders(mesh,d){
  const sk=mesh.skeleton,delta=new THREE.Vector3(),m=new THREE.Matrix4(),lin=new THREE.Matrix3();
  for(const b of armChains(sk.bones)){
    const i=sk.bones.indexOf(b),at=new THREE.Vector3().setFromMatrixPosition(m.copy(sk.boneInverses[i]).invert());
    delta.set(-Math.sign(at.x)*d,0,0);
    sk.boneInverses[i].multiply(m.makeTranslation(-delta.x,0,0));
    if(/^upperarm_/.test(b.name)){
      const pi=sk.bones.indexOf(b.parent);
      lin.setFromMatrix4(sk.boneInverses[pi]);
      b.position.add(delta.clone().applyMatrix3(lin));
    }
  }
}

export function profile(points,u){
  if(u<=points[0][0])return points[0][1];
  for(let i=1;i<points.length;i++){
    const [u1,f1]=points[i];
    if(u<=u1){const [u0,f0]=points[i-1];return f0+(f1-f0)*(u-u0)/(u1-u0);}
  }
  return points[points.length-1][1];
}

export function slim(mesh,shape=LEAN){
  const g=mesh.geometry,pos=g.attributes.position,nrm=g.attributes.normal,idx=g.attributes.skinIndex,wt=g.attributes.skinWeight;
  const bones=mesh.skeleton.bones,bind=bindPositions(mesh),inv=mesh.bindMatrixInverse;
  const trunk=bones.map(b=>TRUNK.test(b.name)),arm=bones.map(b=>ARM.test(b.name)),chain=armChains(bones),limb=bones.map(b=>chain.has(b));
  const joint=Math.abs(bind.upperarm_l.x);
  const waist=bind.spine_02.y,shoulder=bind.upperarm_l.y,zSpine=bind.spine_03.z;
  const arms=["_l","_r"].map(s=>{
    const a=bind["upperarm"+s],d=bind["lowerarm"+s].clone().sub(a);
    return{a,dir:d.clone().normalize(),len:d.length(),side:Math.sign(a.x)};
  });
  const p=new THREE.Vector3(),n=new THREE.Vector3(),r=new THREE.Vector3();
  for(let i=0;i<pos.count;i++){
    let wTrunk=0,wArm=0,wLimb=0;
    for(let k=0;k<4;k++){
      const b=idx.getComponent(i,k),w=wt.getComponent(i,k);
      if(trunk[b])wTrunk+=w;
      if(arm[b])wArm+=w;
      if(limb[b])wLimb+=w;
    }
    if(wTrunk+wLimb===0)continue;
    p.fromBufferAttribute(pos,i).applyMatrix4(mesh.bindMatrix);
    if(nrm)n.fromBufferAttribute(nrm,i).transformDirection(mesh.bindMatrix);
    if(wArm>0){
      const {a,dir,len}=arms.find(s=>s.side===Math.sign(p.x))??arms[0];
      const along=r.copy(p).sub(a).dot(dir);
      const f=1-wArm*(1-profile(shape.arm,along/len));
      r.copy(p).sub(a).addScaledVector(dir,-along);
      p.addScaledVector(r,f-1);
    }
    if(wTrunk>0){
      const u=(p.y-waist)/(shoulder-waist);
      const sx=1-wTrunk*(1-profile(shape.width,u));
      const sz=1-wTrunk*(1-profile(p.z<zSpine?shape.back:shape.front,u));
      p.x*=sx;p.z=zSpine+(p.z-zSpine)*sz;
      n.x/=sx;n.z/=sz;
    }
    const inward=wLimb+wTrunk*profile(shape.narrow,(p.y-waist)/(shoulder-waist))*smooth(0.06,joint,Math.abs(p.x));
    p.x-=Math.sign(p.x)*shape.shoulder*inward;
    p.applyMatrix4(inv);
    pos.setXYZ(i,p.x,p.y,p.z);
    if(nrm){n.transformDirection(inv);nrm.setXYZ(i,n.x,n.y,n.z);}
  }
  moveShoulders(mesh,shape.shoulder);
  pos.needsUpdate=true;
  if(nrm)nrm.needsUpdate=true;
  g.computeBoundingBox();g.computeBoundingSphere();
}
