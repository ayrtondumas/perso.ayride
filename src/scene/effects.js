import * as THREE from "three";
import {lerp} from "../state.js";

const SP=360,LN=14;

function droplet(size=32){
  const d=new Uint8Array(size*size*4);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const r=Math.hypot(x+0.5-size/2,y+0.5-size/2)/(size/2),k=(y*size+x)*4;
    d[k]=d[k+1]=d[k+2]=255;d[k+3]=Math.max(0,1-r*r)*255;
  }
  const t=new THREE.DataTexture(d,size,size);t.needsUpdate=true;
  return t;
}

// Everything here lives in the boat's heading frame (no heel or pitch); `toWorld` maps local x/z to world.
export function createEffects(frame,waves){
  const toWorld=(lx,lz)=>{
    const h=frame.rotation.y,c=Math.cos(h),s=Math.sin(h);
    return[frame.position.x+lx*c+lz*s,frame.position.z-lx*s+lz*c];
  };
  const hAt=(lx,lz,t)=>{const [x,z]=toWorld(lx,lz);return waves.sampleHeight(x,z,t);};

  const spPos=new Float32Array(SP*3),spVel=new Float32Array(SP*3),spLife=new Float32Array(SP);
  for(let i=0;i<SP;i++)spPos[i*3+1]=-50;
  const spGeo=new THREE.BufferGeometry();spGeo.setAttribute("position",new THREE.BufferAttribute(spPos,3));
  const spray=new THREE.Points(spGeo,new THREE.PointsMaterial({color:0xffffff,size:0.08,map:droplet(),transparent:true,opacity:0.85,depthWrite:false}));
  spray.frustumCulled=false;frame.add(spray);
  let spCursor=0;

  const lineGeo=new THREE.BufferGeometry();
  lineGeo.setAttribute("position",new THREE.BufferAttribute(new Float32Array(LN*3),3));
  const line=new THREE.Line(lineGeo,new THREE.LineBasicMaterial({color:0xf5f5f5,transparent:true,opacity:.85}));
  line.frustumCulled=false;frame.add(line);
  const bobber=new THREE.Mesh(new THREE.SphereGeometry(0.2,10,8),new THREE.MeshStandardMaterial({color:0xe0493e,emissive:0x400a05,roughness:0.5}));frame.add(bobber);
  const tip=new THREE.Vector3(),bob=new THREE.Vector3();

  return{
    bobber,hidden:[spray,line],
    setFishing(on){line.visible=bobber.visible=on;},
    update({dt,t,sf,state,wind,boat,rodTip,fishBite,sprayZ=-2.4,jet=null}){
      const paddle=jet!=null;
      let spawn=(paddle?jet.cadence*1.2+jet.power*2.6:wind*sf*(state==="high"?1.5:1))*60*dt;
      while(spawn>0&&Math.random()<spawn){
        const i=spCursor++%SP,side=Math.random()<0.5?-1:1;
        if(paddle){
          spPos[i*3]=(Math.random()-0.5)*0.46;spPos[i*3+1]=boat.position.y-0.05;spPos[i*3+2]=sprayZ;
          spVel[i*3]=(Math.random()-0.5)*(0.4+jet.power);
          spVel[i*3+1]=0.8+Math.random()*(0.8+2.4*jet.power);
          spVel[i*3+2]=1+jet.speed*0.5+Math.random()*(1+3*jet.power);
        }else{
          spPos[i*3]=side*0.5;spPos[i*3+1]=boat.position.y+0.1;spPos[i*3+2]=sprayZ;
          spVel[i*3]=side*(0.8+Math.random()*1.2);spVel[i*3+1]=2+Math.random()*2.2;spVel[i*3+2]=(2+8*sf)*0.6+Math.random()*2;
        }
        spLife[i]=0.9;spawn-=1;
      }
      for(let i=0;i<SP;i++){
        if(spLife[i]>0){
          spLife[i]-=dt;spVel[i*3+1]-=9*dt;
          spPos[i*3]+=spVel[i*3]*dt;spPos[i*3+1]+=spVel[i*3+1]*dt;spPos[i*3+2]+=spVel[i*3+2]*dt;
        }else spPos[i*3+1]=-50;
      }
      spGeo.attributes.position.needsUpdate=true;

      tip.copy(rodTip);boat.localToWorld(tip);frame.worldToLocal(tip);
      const bz=15,bx=2.4;
      bob.set(bx,hAt(bx,bz,t)+0.1-(fishBite>0?0.35*Math.abs(Math.sin(t*14)):0),bz);
      bobber.position.copy(bob);
      const lp=lineGeo.attributes.position.array;
      for(let i=0;i<LN;i++){
        const u=i/(LN-1);
        lp[i*3]=lerp(tip.x,bob.x,u);lp[i*3+2]=lerp(tip.z,bob.z,u);
        lp[i*3+1]=Math.max(lerp(tip.y,bob.y,u)-Math.sin(Math.PI*u)*1.1,hAt(lp[i*3],lp[i*3+2],t)+0.02);
      }
      lineGeo.attributes.position.needsUpdate=true;
    }
  };
}
