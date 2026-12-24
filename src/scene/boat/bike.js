import * as THREE from "three";
import {KIT} from "./kit.js";

const V=(x,y,z)=>new THREE.Vector3(x,y,z);
const UP=V(0,1,0);
const deg=d=>d*Math.PI/180;

// The rider's road bike from the bike fit (Specialized Aethos 54 cm): frame stack/reach, head and seat angles,
// saddle height and setback, stem, bar and hood positions, 165 mm cranks. Metres, the bike's own space: bottom
// bracket over the origin, -z forward, +x right, ground at y = 0.
export const FIT={
  wheelR:0.34,bbDrop:0.072,chainstay:0.41,stack:0.545,reach:0.384,headAngle:73.5,headTube:0.14,rake:0.047,
  seatAngle:74,seatTube:0.5,saddleHeight:0.753,crank:0.165,stem:0.09,stemAngle:-6,spacers:0.055,
  barWidth:0.4,hoodWidth:0.372,hoodReach:0.555,hoodDrop:0.066,riderHeight:1.755
};

// Key points of the bike, all derived from FIT.
export function bikeGeometry(f=FIT){
  const bb=V(0,f.wheelR-f.bbDrop,0);
  const rear=V(0,f.wheelR,Math.sqrt(f.chainstay**2-f.bbDrop**2));
  const htTop=V(0,bb.y+f.stack,-f.reach);
  const down=V(0,-Math.sin(deg(f.headAngle)),-Math.cos(deg(f.headAngle))),ahead=V(0,-down.z,down.y);
  const htBottom=htTop.clone().addScaledVector(down,f.headTube);
  const t=(htTop.y+f.rake*ahead.y-f.wheelR)/-down.y;
  const front=htTop.clone().addScaledVector(down,t).addScaledVector(ahead,f.rake);
  const seatDir=V(0,Math.sin(deg(f.seatAngle)),Math.cos(deg(f.seatAngle)));
  const stTop=bb.clone().addScaledVector(seatDir,f.seatTube),saddle=bb.clone().addScaledVector(seatDir,f.saddleHeight);
  const clamp=htTop.clone().addScaledVector(down,-f.spacers);
  const rise=90-f.headAngle+f.stemAngle,stemDir=V(0,Math.sin(deg(rise)),-Math.cos(deg(rise)));
  const bar=clamp.clone().addScaledVector(stemDir,f.stem);
  const hood=V(f.hoodWidth/2,saddle.y-f.hoodDrop,-f.hoodReach);
  return{bb,rear,front,htTop,htBottom,down,ahead,seatDir,stTop,saddle,clamp,bar,hood};
}

const mat={
  frame:new THREE.MeshPhysicalMaterial({color:0x1d2126,roughness:0.42,metalness:0.15,clearcoat:1,clearcoatRoughness:0.12}),
  accent:new THREE.MeshStandardMaterial({color:0xb8bcc2,roughness:0.35,metalness:0.8}),
  black:new THREE.MeshStandardMaterial({color:0x121314,roughness:0.6}),
  tyre:new THREE.MeshStandardMaterial({color:0x1a1a1a,roughness:0.85}),
  wall:new THREE.MeshStandardMaterial({color:0x8a6b45,roughness:0.8}),
  rim:new THREE.MeshPhysicalMaterial({color:0x191a1c,roughness:0.35,metalness:0.2,clearcoat:0.8}),
  metal:new THREE.MeshStandardMaterial({color:0xc9ccd0,roughness:0.28,metalness:0.95}),
  chain:new THREE.MeshStandardMaterial({color:0x4a4c50,roughness:0.45,metalness:0.85}),
  tape:new THREE.MeshStandardMaterial({color:0x141414,roughness:0.9}),
  saddle:new THREE.MeshStandardMaterial({color:0x101011,roughness:0.55}),
  bottle:new THREE.MeshPhysicalMaterial({color:0xf2f2ef,roughness:0.5,transmission:0,clearcoat:0.3})
};

const mesh=(geo,m,cast=true)=>{const o=new THREE.Mesh(geo,m);o.castShadow=cast;o.receiveShadow=true;return o;};

const dir=new THREE.Vector3();
// Cylinder from a to b, radius r0 at a tapering to r1 at b.
function tube(a,b,r0,m,r1=r0,seg=12){
  const o=mesh(new THREE.CylinderGeometry(r1,r0,1,seg,1),m);
  dir.subVectors(b,a);
  const len=dir.length()||1e-4;
  o.position.copy(a).addScaledVector(dir,0.5);
  o.quaternion.setFromUnitVectors(UP,dir.divideScalar(len));
  o.scale.set(1,len,1);
  return o;
}

// Disc in the bike's plane (axis along x).
function disc(r,w,m,seg=32){const o=mesh(new THREE.CylinderGeometry(r,r,w,seg),m);o.rotation.z=Math.PI/2;return o;}

// Swept round tube along a smooth path (bars, stays with a bend).
function path(points,r,m){
  const curve=new THREE.CatmullRomCurve3(points,false,"centripetal");
  return mesh(new THREE.TubeGeometry(curve,Math.max(8,points.length*10),r,8,false),m);
}

// Spokes painted on a disc: mipmapped, so they never shimmer; a blurred copy takes over as the wheel spins up.
function spokeTextures(n){
  const make=blur=>{
    const S=512,c=document.createElement("canvas");c.width=c.height=S;
    const g=c.getContext("2d");g.translate(S/2,S/2);
    if(blur){
      const grd=g.createRadialGradient(0,0,S*0.05,0,0,S*0.5);
      grd.addColorStop(0,"rgba(40,40,42,0.55)");grd.addColorStop(1,"rgba(40,40,42,0.22)");
      g.fillStyle=grd;g.beginPath();g.arc(0,0,S*0.5,0,Math.PI*2);g.arc(0,0,S*0.06,0,Math.PI*2,true);g.fill();
    }else{
      g.strokeStyle="rgba(30,30,32,1)";g.lineWidth=3;
      for(let i=0;i<n;i++){
        const a=i/n*Math.PI*2,h=(i%2?1:-1)*0.07;
        g.beginPath();g.moveTo(Math.cos(a+h)*S*0.06,Math.sin(a+h)*S*0.06);g.lineTo(Math.cos(a)*S*0.5,Math.sin(a)*S*0.5);g.stroke();
      }
    }
    const t=new THREE.CanvasTexture(c);t.anisotropy=8;t.colorSpace=THREE.SRGBColorSpace;
    return t;
  };
  return[make(false),make(true)];
}

function wheel(f,spokes,rotor){
  const g=new THREE.Group(),R=f.wheelR,tyreR=0.0145,rimR=R-2*tyreR+0.003;
  const tyre=mesh(new THREE.TorusGeometry(R-tyreR,tyreR,12,64),mat.tyre);tyre.rotation.y=Math.PI/2;g.add(tyre);
  const wall=mesh(new THREE.TorusGeometry(R-tyreR*1.35,tyreR*0.72,8,64),mat.wall,false);wall.rotation.y=Math.PI/2;wall.scale.set(1,1,1.22);g.add(wall);
  const rimProfile=[[rimR-0.033,-0.0085],[rimR-0.004,-0.0105],[rimR,-0.0105],[rimR,0.0105],[rimR-0.004,0.0105],[rimR-0.033,0.0085]].map(([r,y])=>new THREE.Vector2(r,y));
  const rim=mesh(new THREE.LatheGeometry(rimProfile,64),mat.rim);rim.rotation.z=Math.PI/2;g.add(rim);
  const hub=disc(0.02,0.1,mat.metal,16);g.add(hub);
  const [sharp,blur]=spokes;
  const spokeMat=new THREE.MeshStandardMaterial({map:sharp,transparent:true,alphaTest:0.02,side:THREE.DoubleSide,roughness:0.4,metalness:0.6,depthWrite:false});
  const blurMat=new THREE.MeshBasicMaterial({map:blur,transparent:true,opacity:0,side:THREE.DoubleSide,depthWrite:false});
  for(const [m,x] of [[spokeMat,0.012],[spokeMat,-0.012],[blurMat,0]]){
    const s=mesh(new THREE.CircleGeometry(rimR-0.03,48),m,false);s.rotation.y=Math.PI/2;s.position.x=x;g.add(s);
  }
  const rot=disc(rotor,0.002,mat.metal,40);rot.position.x=-0.055;g.add(rot);
  const spider=disc(0.03,0.004,mat.black,6);spider.position.x=-0.054;g.add(spider);
  return{group:g,spokeMat,blurMat};
}

// Power-style short saddle: outline from above, extruded with a rounded edge.
function saddleGeometry(){
  const s=new THREE.Shape();
  s.moveTo(0,-0.12);
  s.bezierCurveTo(0.014,-0.12,0.022,-0.1,0.024,-0.06);
  s.bezierCurveTo(0.03,-0.01,0.07,0.04,0.072,0.08);
  s.bezierCurveTo(0.074,0.115,0.04,0.124,0,0.12);
  s.bezierCurveTo(-0.04,0.124,-0.074,0.115,-0.072,0.08);
  s.bezierCurveTo(-0.07,0.04,-0.03,-0.01,-0.024,-0.06);
  s.bezierCurveTo(-0.022,-0.1,-0.014,-0.12,0,-0.12);
  const g=new THREE.ExtrudeGeometry(s,{depth:0.02,bevelEnabled:true,bevelThickness:0.012,bevelSize:0.008,bevelSegments:3,curveSegments:16});
  g.rotateX(Math.PI/2);g.translate(0,-0.012,0);
  return g;
}

function dropBar(G,f,side){
  const b=G.bar,h=G.hood,s=side,x=s*f.barWidth/2;
  return path([
    V(0,b.y,b.z),V(s*0.06,b.y,b.z),V(s*0.15,b.y+0.002,b.z-0.004),V(x,b.y,b.z-0.03),V(x,b.y-0.005,b.z-0.075),
    V(x+s*0.004,b.y-0.04,b.z-0.09),V(x+s*0.006,b.y-0.1,b.z-0.06),V(x+s*0.008,b.y-0.125,b.z),V(x+s*0.008,b.y-0.13,b.z+0.06)
  ],0.0115,mat.tape);
}

function hoodBody(G,side){
  const g=new THREE.Group(),h=G.hood;
  const body=mesh(new THREE.CapsuleGeometry(0.016,0.07,4,10),mat.black);body.rotation.x=Math.PI/2-0.35;g.add(body);
  const lever=mesh(new THREE.BoxGeometry(0.012,0.11,0.018),mat.black);lever.position.set(0,-0.06,-0.035);lever.rotation.x=0.25;g.add(lever);
  g.position.set(side*h.x,h.y-0.012,h.z+0.005);
  return g;
}

export function createBike(f=FIT){
  const G=bikeGeometry(f),g=new THREE.Group(),{bb,rear,front,htTop,htBottom,down,stTop,saddle,clamp,bar}=G;

  g.add(tube(htTop.clone().addScaledVector(down,-0.005),htBottom,0.021,mat.frame,0.024));
  g.add(tube(bb.clone().add(V(0,0.01,-0.02)),htBottom.clone().addScaledVector(down,-0.02),0.024,mat.frame,0.021));
  g.add(tube(stTop,htTop.clone().addScaledVector(down,0.02),0.017,mat.frame,0.016));
  g.add(tube(bb,stTop.clone().add(V(0,0.01,0.003)),0.017,mat.frame,0.015));
  const bbShell=disc(0.022,0.07,mat.frame,16);bbShell.position.copy(bb);g.add(bbShell);
  for(const s of [-1,1]){
    g.add(path([bb.clone().add(V(s*0.03,0,0.02)),V(s*0.05,bb.y+0.01,(bb.z+rear.z)/2),rear.clone().add(V(s*0.064,0,-0.01))],0.0105,mat.frame));
    g.add(path([stTop.clone().add(V(s*0.014,-0.04,0.004)),V(s*0.045,(stTop.y+rear.y)/2+0.01,(stTop.z+rear.z)/2+0.01),rear.clone().add(V(s*0.064,0.01,-0.005))],0.0085,mat.frame));
    const crown=htBottom.clone().addScaledVector(down,0.025);
    g.add(tube(crown.clone().add(V(s*0.035,0,0)),front.clone().add(V(s*0.054,0,0)),0.017,mat.frame,0.01));
    const drop=mesh(new THREE.BoxGeometry(0.01,0.025,0.02),mat.frame);drop.position.copy(rear).add(V(s*0.064,0,0));g.add(drop);
  }
  const crownBox=mesh(new THREE.BoxGeometry(0.085,0.03,0.05),mat.frame);crownBox.position.copy(htBottom).addScaledVector(down,0.025);crownBox.quaternion.setFromUnitVectors(UP,down.clone().negate());g.add(crownBox);

  g.add(tube(htTop,clamp,0.0175,mat.black));
  g.add(tube(clamp.clone().addScaledVector(down,0.012),bar,0.016,mat.black,0.015));
  const cap=mesh(new THREE.CylinderGeometry(0.019,0.019,0.04,16),mat.black);cap.position.copy(clamp);cap.quaternion.setFromUnitVectors(UP,down.clone().negate());g.add(cap);
  for(const s of [-1,1]){g.add(dropBar(G,f,s));g.add(hoodBody(G,s));}

  const post=G.saddle.clone().addScaledVector(G.seatDir,-0.05);
  g.add(tube(stTop,post,0.0136,mat.black));
  const sad=mesh(saddleGeometry(),mat.saddle);sad.position.copy(saddle).add(V(0,0,0));g.add(sad);
  const rails=mesh(new THREE.BoxGeometry(0.04,0.012,0.1),mat.metal);rails.position.copy(post).add(V(0,0.015,0));g.add(rails);

  const cage=G.bb.clone().lerp(G.htBottom,0.45).add(V(0,0.035,0.012));
  const bottle=mesh(new THREE.CapsuleGeometry(0.035,0.14,4,14),mat.bottle);bottle.position.copy(cage);bottle.quaternion.setFromUnitVectors(UP,htBottom.clone().sub(bb).normalize());g.add(bottle);

  const spokes=spokeTextures(24),wheels=[[rear,0.07],[front,0.08]].map(([at,rotor])=>{const w=wheel(f,spokes,rotor);w.group.position.copy(at);g.add(w.group);return w;});
  const cassette=new THREE.Group();cassette.position.copy(rear);g.add(cassette);
  for(let i=0;i<12;i++){const c=disc(0.027+i*0.0032,0.0022,mat.metal,24);c.position.x=0.022+(11-i)*0.0038;cassette.add(c);}
  const caliper=(at,off)=>{const c=mesh(new THREE.BoxGeometry(0.03,0.05,0.07),mat.black);c.position.copy(at).add(off);g.add(c);};
  caliper(rear,V(-0.06,0.055,-0.04));caliper(front,V(-0.06,0.06,0.02));

  const chainY=0.105,ring=new THREE.Group();ring.position.copy(bb);g.add(ring);
  [[0.105,0.051],[0.072,0.044]].forEach(([r,x])=>{const c=mesh(new THREE.TorusGeometry(r,0.003,6,48),mat.metal);c.rotation.y=Math.PI/2;c.position.x=x;ring.add(c);});
  const spider=disc(0.06,0.006,mat.black,5);spider.position.x=0.047;ring.add(spider);
  g.add(tube(bb.clone().add(V(0.051,chainY,0)),rear.clone().add(V(0.04,0.04,0)),0.003,mat.chain,0.003,6));
  g.add(tube(bb.clone().add(V(0.051,-chainY,0)),rear.clone().add(V(0.05,-0.075,0.02)),0.003,mat.chain,0.003,6));
  const derailleur=mesh(new THREE.BoxGeometry(0.018,0.08,0.035),mat.black);derailleur.position.copy(rear).add(V(0.055,-0.045,0.025));derailleur.rotation.x=0.3;g.add(derailleur);

  const crank=new THREE.Group();crank.position.copy(bb);g.add(crank);
  for(const s of [1,-1]){
    const arm=mesh(new THREE.BoxGeometry(0.012,f.crank,0.028),mat.black);arm.position.set(s*0.064,s*f.crank/2,0);crank.add(arm);
    const pedal=mesh(new THREE.BoxGeometry(0.075,0.016,0.085),mat.black);pedal.position.set(s*0.1,s*f.crank,0);crank.add(pedal);
  }
  const spindle=disc(0.011,0.14,mat.metal,12);crank.add(spindle);

  let phase=0,roll=0,model=null;
  const pedal=V(),grip=V(G.hood.x,G.hood.y,G.hood.z);
  const pedalAt=s=>{const a=phase+(s>0?0:Math.PI);return pedal.set(s*0.1,bb.y+f.crank*Math.cos(a),bb.z-f.crank*Math.sin(a));};

  return{
    group:g,geometry:G,
    riderHeight:f.riderHeight,
    kit:KIT,
    setRider(m){
      if(model){g.remove(model.group);model.dispose?.();}
      model=m;g.add(m.group);
      m.seat(saddle.clone().add(V(0,0.085,0.035)));
    },
    camera:{offset:[0,2,4.7],look:[0,1,-8],sway:0.05},
    sprayZ:0,
    wakeEmitters:{bows:[],hullHalf:0,wash:[0,0],washWidth:0,quarters:[],sides:[]},
    rodTip:V(0,1,0),
    get crankAngle(){return phase;},
    parts:{crank,wheels:wheels.map(w=>w.group)},
    update({dt,cadence,speed=0}){
      phase+=(cadence||0)/60*Math.PI*2*dt;
      roll+=speed/f.wheelR*dt;
      crank.rotation.x=-phase;
      const spin=Math.abs(speed/f.wheelR),blur=THREE.MathUtils.smoothstep(spin,4,14);
      for(const w of wheels){w.group.rotation.x=-roll;w.spokeMat.opacity=1-blur;w.blurMat.opacity=blur;}
      if(model)model.pose({frame:g,pedal:pedalAt,grip,lean:1.25,tilt:0.3,rock:0.2*Math.sin(phase),ankle:[0.07,0.1]});
    }
  };
}
