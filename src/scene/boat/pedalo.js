import * as THREE from "three";

const V=(x,y,z)=>new THREE.Vector3(x,y,z);
const UP=V(0,1,0);

export const PEDALO={
  bb:V(0,0.6,0.05),crank:0.17,axle:V(0,0.34,1.38),wheelR:0.46,ratio:1,
  seat:V(0,1.12,0.42),grip:V(0.28,1.34,-0.1),
  pontoonX:0.64,length:3.1,radius:0.21,
  thigh:0.46,shin:0.47,hipW:0.1
};

const MINT=new THREE.Color("#5fd6c4"),WHITE=new THREE.Color("#f6f7f5");

const part=(geo,role,cast=true)=>{const m=new THREE.Mesh(geo);m.userData.role=role;m.castShadow=cast;m.receiveShadow=true;return m;};

function tube(a,b,r,role){
  const m=part(new THREE.CylinderGeometry(r,r,1,8,1),role);
  place(m,a,b);
  return m;
}

const dir=new THREE.Vector3();
function place(m,a,b){
  dir.subVectors(b,a);
  const len=dir.length()||1e-4;
  m.position.copy(a).addScaledVector(dir,0.5);
  m.quaternion.setFromUnitVectors(UP,dir.divideScalar(len));
  m.scale.set(1,len,1);
}

// Inflatable pontoon lofted along z: rounded stern, tapered and upturned bow, mint below the seam, white above.
function pontoonGeometry(){
  const P=PEDALO,NS=40,NR=24,pos=[],col=[],idx=[];
  const z0=-P.length/2,z1=P.length/2;
  for(let i=0;i<=NS;i++){
    const t=i/NS,z=z0+(z1-z0)*t;
    const bow=Math.min(1,t/0.22),stern=Math.min(1,(1-t)/0.08);
    const r=P.radius*Math.sqrt(1-(1-bow)**2)*Math.sqrt(1-(1-stern)**2)*(0.82+0.18*bow);
    const yc=0.06+0.2*Math.max(0,1-t/0.28)**2;
    for(let j=0;j<=NR;j++){
      const a=j/NR*Math.PI*2,x=Math.cos(a)*r*1.08,y=Math.sin(a)*r;
      pos.push(x,yc+y,z);
      const c=y<r*0.18?MINT:WHITE;col.push(c.r,c.g,c.b);
    }
  }
  for(let i=0;i<NS;i++)for(let j=0;j<NR;j++){
    const a=i*(NR+1)+j,b=a+1,c=a+NR+1,d=c+1;
    idx.push(a,b,c,b,d,c);
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute("color",new THREE.Float32BufferAttribute(col,3));
  g.setIndex(idx);g.computeVertexNormals();
  return g;
}

// Two-bone IK in the y/z plane: knee (or elbow) bends toward `bend` (−1 = forward/−z).
function solve(root,end,l1,l2,bend,out){
  const dy=end.y-root.y,dz=end.z-root.z,d=Math.min(l1+l2-1e-3,Math.max(1e-3,Math.hypot(dy,dz)));
  const a=(l1*l1-l2*l2+d*d)/(2*d),h=Math.sqrt(Math.max(0,l1*l1-a*a));
  const uy=dy/d,uz=dz/d;
  let py=-uz,pz=uy;
  if(Math.sign(pz)!==Math.sign(bend))py=-py,pz=-pz;
  return out.set(end.x*0.5+root.x*0.5,root.y+uy*a+py*h,root.z+uz*a+pz*h);
}

function rider(){
  const g=new THREE.Group();
  const bone=(r,role)=>{const m=part(new THREE.CylinderGeometry(r,r*0.85,1,8,1),role);g.add(m);return m;};
  const torso=part(new THREE.CapsuleGeometry(0.15,0.32,4,10),"shirt");g.add(torso);
  const hips=part(new THREE.BoxGeometry(0.32,0.16,0.26),"shorts");g.add(hips);
  const head=part(new THREE.SphereGeometry(0.11,14,10),"skin");g.add(head);
  const hair=part(new THREE.SphereGeometry(0.118,14,10,0,Math.PI*2,0,Math.PI*0.55),"hair");g.add(hair);
  const parts={torso,hips,head,hair,limbs:[]};
  for(const side of [-1,1]){
    parts.limbs.push({side,thigh:bone(0.075,"shorts"),shin:bone(0.055,"skin"),foot:(()=>{const f=part(new THREE.BoxGeometry(0.09,0.06,0.22),"shoe");g.add(f);return f;})(),
      upper:bone(0.048,"shirt"),fore:bone(0.04,"skin")});
  }
  return{group:g,parts};
}

export function createPedalo(){
  const P=PEDALO,g=new THREE.Group(),X=P.pontoonX,top=0.3;
  const pontoon=pontoonGeometry();
  [-X,X].forEach(x=>{const m=part(pontoon,"pontoon");m.position.x=x;g.add(m);});
  [-X,X].forEach(x=>[-0.95,0.95].forEach(z=>{const pad=part(new THREE.BoxGeometry(0.2,0.03,0.16),"pad",false);pad.position.set(x,top-0.02,z);g.add(pad);}));

  const spine0=V(0,top+0.04,-0.95),spine1=V(0,top+0.04,0.95),seatBase=V(0,top+0.04,0.5),stemBase=V(0,top+0.04,-0.62);
  [
    [V(-X,top,-0.95),V(X,top,-0.95),0.032],[V(-X,top,0.95),V(X,top,0.95),0.032],[spine0,spine1,0.036],
    [V(-X*0.75,top,0.95),seatBase,0.022],[V(X*0.75,top,0.95),seatBase,0.022],
    [V(-X*0.75,top,-0.95),stemBase,0.022],[V(X*0.75,top,-0.95),stemBase,0.022],
    [seatBase,P.seat.clone().add(V(0,-0.04,0)),0.03],[stemBase,V(0,P.grip.y,P.grip.z+0.02),0.03],
    [V(-P.grip.x,P.grip.y,P.grip.z),V(P.grip.x,P.grip.y,P.grip.z),0.02],
    [V(0,top+0.04,P.bb.z),P.bb,0.03],[P.bb,P.seat.clone().add(V(0,-0.1,0.02)),0.026],[P.bb,V(0,P.grip.y-0.25,P.grip.z+0.05),0.026]
  ].forEach(([a,b,r])=>g.add(tube(a,b,r,"frame")));
  const saddle=part(new THREE.BoxGeometry(0.17,0.06,0.27),"saddle");saddle.position.copy(P.seat).add(V(0,0,0.02));g.add(saddle);
  [-1,1].forEach(s=>{const grip=part(new THREE.CylinderGeometry(0.028,0.028,0.11,8),"saddle");grip.rotation.z=Math.PI/2;grip.position.set(s*(P.grip.x-0.04),P.grip.y,P.grip.z);g.add(grip);});

  const ring=part(new THREE.CylinderGeometry(0.1,0.1,0.014,20),"metal");ring.rotation.z=Math.PI/2;ring.position.copy(P.bb).add(V(0.07,0,0));g.add(ring);
  const sprocket=part(new THREE.CylinderGeometry(0.1,0.1,0.014,20),"metal");sprocket.rotation.z=Math.PI/2;sprocket.position.copy(P.axle).add(V(0.07,0,0));g.add(sprocket);
  g.add(tube(V(0.07,P.bb.y+0.1,P.bb.z),V(0.07,P.axle.y+0.1,P.axle.z),0.006,"chain"));
  g.add(tube(V(0.07,P.bb.y-0.1,P.bb.z),V(0.07,P.axle.y-0.1,P.axle.z),0.006,"chain"));
  [-1,1].forEach(s=>g.add(tube(V(s*0.32,top,0.95),V(s*0.3,P.axle.y,P.axle.z),0.022,"frame")));
  g.add(tube(V(-0.3,P.axle.y,P.axle.z),V(0.3,P.axle.y,P.axle.z),0.03,"metal"));

  const crank=new THREE.Group();crank.position.copy(P.bb);g.add(crank);
  for(const s of [1,-1]){
    const arm=part(new THREE.BoxGeometry(0.025,P.crank,0.035),"metal");arm.position.set(s*0.1,s*P.crank/2,0);crank.add(arm);
    const pedal=part(new THREE.BoxGeometry(0.1,0.025,0.07),"saddle");pedal.position.set(s*0.16,s*P.crank,0);crank.add(pedal);
  }

  const wheel=new THREE.Group();wheel.position.copy(P.axle);g.add(wheel);
  [-0.27,0.27].forEach(x=>{const hub=part(new THREE.CylinderGeometry(0.07,0.07,0.04,12),"saddle");hub.rotation.z=Math.PI/2;hub.position.x=x;wheel.add(hub);});
  for(let i=0;i<8;i++){
    const spoke=new THREE.Group();spoke.rotation.x=i/8*Math.PI*2;wheel.add(spoke);
    const blade=part(new THREE.BoxGeometry(0.5,0.2,0.022),"paddle");blade.position.y=P.wheelR-0.1;spoke.add(blade);
    [-0.25,0.25].forEach(x=>{const r=part(new THREE.BoxGeometry(0.018,P.wheelR,0.018),"metal");r.position.set(x,P.wheelR/2,0);spoke.add(r);});
  }

  const holder=tube(V(-X,top,0.95),V(-X-0.12,1.05,1.35),0.012,"rod");g.add(holder);
  const {group:riderGroup,parts}=rider();g.add(riderGroup);
  let model=null;
  let phase=0;
  const hip=V(),pedal=V(),knee=V(),shoulder=V(),hand=V(),elbow=V(),pelvis=V(),neck=V();

  function pose(){
    pelvis.copy(P.seat).add(V(0,0.12,0.02));
    neck.set(0,pelvis.y+0.48,pelvis.z-0.3);
    parts.hips.position.copy(pelvis);parts.hips.rotation.x=-0.15;
    place(parts.torso,pelvis.clone().add(V(0,0.08,0)),neck);parts.torso.scale.set(1,1,1);
    parts.torso.position.lerpVectors(pelvis,neck,0.5);
    parts.head.position.copy(neck).add(V(0,0.16,-0.06));
    parts.hair.position.copy(parts.head.position).add(V(0,0.012,0.012));parts.hair.rotation.x=-0.5;
    for(const L of parts.limbs){
      const s=L.side,a=phase+(s>0?0:Math.PI);
      hip.set(s*P.hipW,pelvis.y-0.03,pelvis.z);
      pedal.set(s*0.16,P.bb.y+P.crank*Math.cos(a),P.bb.z-P.crank*Math.sin(a));
      const ankle=pedal.clone().add(V(0,0.05,0.03));
      solve(hip,ankle,P.thigh,P.shin,-1,knee);knee.x=s*(P.hipW+0.02);
      place(L.thigh,hip,knee);place(L.shin,knee,ankle);
      L.foot.position.copy(pedal).add(V(0,0.04,0));L.foot.rotation.x=-0.25*Math.sin(a);
      shoulder.set(s*0.19,neck.y-0.05,neck.z+0.02);
      hand.set(s*(P.grip.x-0.05),P.grip.y+0.03,P.grip.z+0.02);
      solve(shoulder,hand,0.3,0.28,1,elbow);elbow.x=s*0.24;elbow.y-=0.02;
      place(L.upper,shoulder,elbow);place(L.fore,elbow,hand);
    }
  }
  pose();

  const pedalAt=s=>{const a=phase+(s>0?0:Math.PI);return pedal.set(s*0.16,P.bb.y+P.crank*Math.cos(a),P.bb.z-P.crank*Math.sin(a));};
  const grip=V(P.grip.x,P.grip.y,P.grip.z);

  return{
    group:g,
    setRider(m){
      if(model){g.remove(model.group);model.dispose?.();}
      model=m;g.add(m.group);
      m.seat(P.seat.clone().add(V(0,0.1,0.02)));
      riderGroup.visible=false;
    },
    rodTip:V(-X-0.12,1.05,1.35),
    camera:{offset:[0,4.1,11],look:[0,0.4,-11]},
    sprayZ:P.axle.z+P.wheelR*0.5,
    wakeEmitters:{bows:[[-X,-1.42],[X,-1.42]],hullHalf:0.22,wash:[0,P.axle.z+0.35],washWidth:0.5,quarters:[[-X,1.5],[X,1.5]],sides:[[-X,-1.2,1.4],[X,-1.2,1.4]]},
    get crankAngle(){return phase;},
    get wheelAngle(){return phase*P.ratio;},
    parts:{crank,wheel},
    update({dt,cadence}){
      phase+=(cadence||0)/60*Math.PI*2*dt;
      crank.rotation.x=-phase;
      wheel.rotation.x=-phase*P.ratio;
      if(model)model.pose({frame:g,pedal:pedalAt,grip,rock:Math.sin(phase)});
      else pose();
    }
  };
}
