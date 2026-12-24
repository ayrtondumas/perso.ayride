import * as THREE from "three";
import {GLTFLoader} from "three/examples/jsm/loaders/GLTFLoader.js";
import {addKitFields,dressMaterial,fabricMaterial,createHeadgear,tuckHair,bindPositions} from "./kit.js";
import {asset} from "../../asset.js";
import {slim} from "./physique.js";

const BASE=asset("models/quaternius/");
export const RIDER_BODIES={
  female:{label:"Female",url:BASE+"Superhero_Female_FullBody.gltf",skins:{light:"T_Superhero_Female_Light_BaseColor.png",dark:"T_Superhero_Female_Dark_BaseColor.png"}},
  male:{label:"Male",slim:true,url:BASE+"Superhero_Male_FullBody.gltf",skins:{light:"T_Superhero_Male_Light.png",dark:"T_Superhero_Male_Dark.png"}}
};
export const RIDER_SKINS={light:"Light",dark:"Dark"};
export const HAIRSTYLES={buns:"Buns",long:"Long",parted:"Simple parted",buzzed:"Buzzed",buzzedFemale:"Buzzed (soft)",none:"None"};
const HAIR_FILES={buns:"Hair_Buns.gltf",long:"Hair_Long.gltf",parted:"Hair_SimpleParted.gltf",buzzed:"Hair_Buzzed.gltf",buzzedFemale:"Hair_BuzzedFemale.gltf"};
export const DEFAULT_LOOK={body:"male",skin:"dark",hair:"buzzed",beard:false,hairColor:"#6b4a32"};
// Settings only picks the body; each body has its own fixed look.
export const lookFor=body=>({...DEFAULT_LOOK,body:RIDER_BODIES[body]?body:DEFAULT_LOOK.body,hair:body==="female"?"buns":"buzzed"});

const v1=new THREE.Vector3(),v2=new THREE.Vector3(),v3=new THREE.Vector3(),v4=new THREE.Vector3();
const q1=new THREE.Quaternion(),q2=new THREE.Quaternion(),q3=new THREE.Quaternion();

// Rotates `bone` (in world space) so its child points at `target`.
function aim(bone,child,target){
  bone.getWorldPosition(v1);child.getWorldPosition(v2);
  v2.sub(v1).normalize();v3.copy(target).sub(v1).normalize();
  q1.setFromUnitVectors(v2,v3);
  bone.getWorldQuaternion(q2);bone.parent.getWorldQuaternion(q3);
  bone.quaternion.copy(q3.invert().multiply(q1).multiply(q2));
  bone.updateWorldMatrix(false,true);
}

function turn(bone,axis,angle){
  q1.setFromAxisAngle(axis,angle);
  bone.getWorldQuaternion(q2);bone.parent.getWorldQuaternion(q3);
  bone.quaternion.copy(q3.invert().multiply(q1).multiply(q2));
  bone.updateWorldMatrix(false,true);
}

// Two-bone IK: middle joint position for a chain from `a` reaching `t`, bending toward `pole`.
export function twoBone(a,t,l1,l2,pole,out){
  const u=v3.copy(t).sub(a);
  const d=Math.min(l1+l2-1e-4,Math.max(1e-4,u.length()));
  u.normalize();
  const along=(l1*l1-l2*l2+d*d)/(2*d),h=Math.sqrt(Math.max(0,l1*l1-along*along));
  const p=v4.copy(pole).addScaledVector(u,-pole.dot(u)).normalize();
  return out.copy(a).addScaledVector(u,along).addScaledVector(p,h);
}

const ANKLE=[0.075,0.07];

const isHair=m=>/^MI_Hair/.test(m.name||"");

// Paints the kit on the body and builds the glasses (and helmet) around its head (bind space); returns them.
function dress(model,kit){
  let body=null,eyeY=null;
  model.traverse(o=>{
    if(o.isSkinnedMesh&&/^MI_Superhero/.test(o.material.name||""))body=o;
    if(o.isMesh&&/^MI_Eyes/.test(o.material.name||""))eyeY=new THREE.Box3().setFromBufferAttribute(o.geometry.attributes.position).getCenter(new THREE.Vector3()).y;
  });
  if(!body)return null;
  const lm=addKitFields(body);
  const plain=body.material;body.material=fabricMaterial(plain);plain.dispose();
  dressMaterial(body.material,lm,kit);
  const head=bindPositions(body).Head,g=body.geometry,pos=g.attributes.position,idx=g.attributes.skinIndex,wt=g.attributes.skinWeight;
  const headIndex=body.skeleton.bones.findIndex(b=>b.name==="Head"),points=[];
  for(let i=0;i<pos.count;i++){
    let w=0;for(let k=0;k<4;k++)if(idx.getComponent(i,k)===headIndex)w+=wt.getComponent(i,k);
    if(w>=0.5)points.push(new THREE.Vector3().fromBufferAttribute(pos,i).applyMatrix4(body.bindMatrix));
  }
  return createHeadgear(points,eyeY??head.y+0.1,kit);
}

// Body, skin texture, hairstyle, beard and hair tint from the Quaternius Universal Base Characters kit (CC0).
// `height` (m), when given, scales the body to it (estimated from the head bone). `kit` dresses the body for the
// road: cycling kit and glasses (see kit.js).
export async function loadRiderModel(look={},{height=null,kit=null}={}){
  const L0={...DEFAULT_LOOK,...look},spec=RIDER_BODIES[L0.body]||RIDER_BODIES.male;
  const loader=new GLTFLoader(),opt=u=>u?loader.loadAsync(u).catch(()=>null):null;
  const [body,...extras]=await Promise.all([
    loader.loadAsync(spec.url),
    opt(HAIR_FILES[L0.hair]&&BASE+HAIR_FILES[L0.hair]),
    opt(L0.beard&&BASE+"Hair_Beard.gltf")
  ]);
  const skinFile=spec.skins[L0.skin];
  const skin=skinFile?await new THREE.TextureLoader().loadAsync(BASE+skinFile).catch(()=>null):null;
  const tint=new THREE.Color(L0.hairColor);
  const group=new THREE.Group(),model=body.scene;
  model.rotation.y=Math.PI;
  group.add(model);
  const bones={};
  model.traverse(o=>{
    if(o.isBone)bones[o.name]=o;
    if(!o.isMesh)return;
    o.castShadow=true;o.frustumCulled=false;
    if(isHair(o.material))o.material.color.copy(tint);
    else if(/^MI_Superhero/.test(o.material.name||"")){
      if(o.isSkinnedMesh&&spec.slim)slim(o);
      if(!skin)return;
      skin.flipY=false;skin.colorSpace=THREE.SRGBColorSpace;skin.anisotropy=8;
      o.material.map=skin;o.material.needsUpdate=true;
    }
  });
  const rest=Object.values(bones).map(b=>[b,b.quaternion.clone()]);
  group.updateWorldMatrix(true,true);

  const headgear=kit?dress(model,kit):null,helmet=headgear?.userData.shell?headgear:null;
  if(headgear){
    const h=new THREE.Group();h.add(headgear);h.rotation.y=Math.PI;
    group.add(h);group.updateWorldMatrix(true,true);
    bones.Head.attach(h);
  }
  for(const extra of extras){
    if(!extra)continue;
    const h=extra.scene;
    if(helmet){h.updateWorldMatrix(true,true);h.traverse(o=>{if(o.isMesh&&isHair(o.material))tuckHair(o.geometry,o.matrixWorld,helmet);});}
    h.rotation.y=Math.PI;
    group.add(h);group.updateWorldMatrix(true,true);
    h.traverse(o=>{if(o.isMesh){o.castShadow=true;if(isHair(o.material))o.material.color.copy(tint);}});
    bones.Head.attach(h);
  }
  if(height){
    const y=n=>bones[n].getWorldPosition(new THREE.Vector3()).y,top=y("Head")+2.5*(y("Head")-y("neck_01"));
    model.scale.setScalar(height/top);
    group.updateWorldMatrix(true,true);
  }

  const pos=n=>bones[n].getWorldPosition(new THREE.Vector3());
  const len=(a,b)=>pos(a).distanceTo(pos(b));
  const rightIs=pos("thigh_r").x>0?"_r":"_l",leftIs=rightIs==="_r"?"_l":"_r";
  const sides={1:rightIs,[-1]:leftIs};
  const L={
    thigh:len("thigh_l","calf_l"),shin:len("calf_l","foot_l"),
    upper:len("upperarm_l","lowerarm_l"),fore:len("lowerarm_l","hand_l")
  };
  const pelvisRest=pos("pelvis");

  const right=new THREE.Vector3(),fwd=new THREE.Vector3(),up=new THREE.Vector3(),mid=new THREE.Vector3(),tgt=new THREE.Vector3(),pole=new THREE.Vector3();
  const toWorld=(parent,x,y,z,out)=>parent.localToWorld(out.set(x,y,z));
  const dirWorld=(parent,x,y,z,out)=>out.set(x,y,z).transformDirection(parent.matrixWorld);

  return{
    group,lengths:L,look:L0,
    dispose(){
      group.traverse(o=>{
        if(!o.isMesh)return;
        o.geometry.dispose();
        for(const m of [o.material].flat()){Object.values(m).forEach(v=>{if(v?.isTexture)v.dispose();});m.dispose();}
      });
    },
    seat(pelvisAt){group.position.copy(pelvisAt).sub(pelvisRest);},
    // `frame` is the vehicle group; pedals/grips are given in its local space. `lean` bends the spine forward (rad),
    // `tilt` rolls the pelvis forward, `ankle` is where the ankle sits above and behind the pedal axle.
    pose({frame,pedal,grip,lean=0.5,rock=0,tilt=0,ankle=ANKLE}){
      rest.forEach(([b,q])=>b.quaternion.copy(q));
      frame.updateWorldMatrix(true,false);
      group.updateWorldMatrix(false,true);
      dirWorld(frame,1,0,0,right);dirWorld(frame,0,0,-1,fwd);dirWorld(frame,0,1,0,up);
      turn(bones.pelvis,fwd,rock*0.05);
      if(tilt)turn(bones.pelvis,right,-tilt);
      turn(bones.spine_01,right,-lean*0.55);
      turn(bones.spine_02,right,-lean*0.3);
      turn(bones.spine_03,right,-lean*0.15);
      turn(bones.neck_01,right,lean*0.5);
      turn(bones.Head,right,lean*0.45);
      for(const s of [1,-1]){
        const k=sides[s];
        const p=pedal(s);
        toWorld(frame,p.x,p.y+ankle[0],p.z+ankle[1],tgt);
        const hip=bones["thigh"+k].getWorldPosition(new THREE.Vector3());
        pole.copy(fwd).multiplyScalar(1).addScaledVector(up,0.35).addScaledVector(right,s*0.12);
        twoBone(hip,tgt,L.thigh,L.shin,pole,mid);
        aim(bones["thigh"+k],bones["calf"+k],mid);
        aim(bones["calf"+k],bones["foot"+k],tgt);
        toWorld(frame,p.x,p.y-0.01,p.z-0.08,mid);
        aim(bones["foot"+k],bones["ball"+k],mid);

        toWorld(frame,s*(grip.x-0.04),grip.y+0.02,grip.z+0.05,tgt);
        const shoulder=bones["upperarm"+k].getWorldPosition(new THREE.Vector3());
        pole.copy(fwd).multiplyScalar(-0.6).addScaledVector(up,-0.7).addScaledVector(right,s*0.7);
        twoBone(shoulder,tgt,L.upper,L.fore,pole,mid);
        aim(bones["upperarm"+k],bones["lowerarm"+k],mid);
        aim(bones["lowerarm"+k],bones["hand"+k],tgt);
      }
    }
  };
}
