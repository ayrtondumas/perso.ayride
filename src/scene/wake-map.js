import * as THREE from "three";

const MAX=20000,TAU=1.1,REF_CELL=0.375,MAX_R=0.95,EMPTY=1e-6;

// Wake left on the water: particles drift on the surface and stamp into a world-wrapped
// RGBA texture (R = white foam, G = aerated water, B = crest height) that the water shader samples.
// Bow particles move sideways, so they trace the Kelvin V; wash particles stay in a narrow band.
export function createWakeMap({size=128,res=768}={}){
  const cell=size/res,foam=new Float32Array(res*res),aer=new Float32Array(res*res),wave=new Float32Array(res*res),bytes=new Uint8Array(res*res*4);
  const texture=new THREE.DataTexture(bytes,res,res,THREE.RGBAFormat,THREE.UnsignedByteType);
  texture.wrapS=texture.wrapT=THREE.RepeatWrapping;
  texture.minFilter=texture.magFilter=THREE.LinearFilter;
  texture.needsUpdate=true;
  const px=new Float32Array(MAX),pz=new Float32Array(MAX),vx=new Float32Array(MAX),vz=new Float32Array(MAX);
  const age=new Float32Array(MAX),life=new Float32Array(MAX),sf=new Float32Array(MAX),sa=new Float32Array(MAX),sw=new Float32Array(MAX),grow=new Float32Array(MAX),drg=new Float32Array(MAX);
  const arrays=[px,pz,vx,vz,age,life,sf,sa,sw,grow,drg];
  let n=0,cursor=0,tick=0;
  const wrap=v=>v<0?v%res+(v%res?res:0):v>=res?v%res:v;

  const W={
    texture,size,params:{count:2.5,size:2.15},
    get count(){return n;},
    emit(x,z,velX,velZ,lifetime,{foam:f=0,aer:a=0,wave:h=0,spread=0.25,drag=0.35}={}){
      const i=n<MAX?n++:(cursor=(cursor+1)%MAX);
      px[i]=x;pz[i]=z;vx[i]=velX;vz[i]=velZ;age[i]=0;life[i]=lifetime;sf[i]=f;sa[i]=a;sw[i]=h;grow[i]=spread;drg[i]=drag;
    },
    clear(){foam.fill(0);aer.fill(0);wave.fill(0);n=0;},
    update(dt){
      const f=Math.exp(-dt/TAU),fa=Math.exp(-dt/(TAU*2.5));
      tick++;
      for(let i=0;i<n;i++){
        age[i]+=dt;
        if(age[i]>=life[i]){n--;for(const a of arrays)a[i]=a[n];i--;continue;}
        const drag=Math.exp(-dt*drg[i]);
        px[i]+=vx[i]*dt;pz[i]+=vz[i]*dt;vx[i]*=drag;vz[i]*=drag;
        const fade=1-age[i]/life[i],rm=Math.min(MAX_R,0.34+age[i]*grow[i]*0.13)*W.params.size,r=rm/cell,ri=Math.ceil(r),r2=r*r,norm=(REF_CELL/rm)**2/W.params.count;
        // Wide discs (old, faint, slow) stamp every 2nd or 4th frame at 2× or 4× the weight; the stamps are
        // scaled up by this frame's fade, which the pass below applies to them too.
        const every=ri>8?4:ri>4?2:1;
        if((tick+i)%every)continue;
        const k=fade*dt*norm*every,kf=sf[i]*k/f,ka=sa[i]*k/fa,kw=sw[i]*k/f,inv=1/(r2+1);
        const cx=Math.floor(px[i]/cell),cz=Math.floor(pz[i]/cell),x0=wrap(cx);
        for(let dz=-ri;dz<=ri;dz++){
          const rest=r2-dz*dz;
          if(rest<0)continue;
          const span=Math.min(ri,Math.floor(Math.sqrt(rest))),row=wrap(cz+dz)*res,inside=x0-span>=0&&x0+span<res;
          for(let dx=-span;dx<=span;dx++){
            const w=1-(dx*dx+dz*dz)*inv,j=row+(inside?x0+dx:wrap(x0+dx));
            foam[j]+=kf*w;aer[j]+=ka*w;wave[j]+=kw*w;
          }
        }
      }
      // Fade and pack in one pass; cells faded far below a byte step are cleared so the rest of the map is skipped.
      for(let i=0,k=0;i<foam.length;i++,k+=4){
        let a=foam[i],b=aer[i],c=wave[i];
        if(a===0&&b===0&&c===0)continue;
        a*=f;b*=fa;c*=f;
        if(a<EMPTY)a=0;if(b<EMPTY)b=0;if(c<EMPTY)c=0;
        foam[i]=a;aer[i]=b;wave[i]=c;
        bytes[k]=a>=1?255:a*255;bytes[k+1]=b>=1?255:b*255;bytes[k+2]=c>=1?255:c*255;
      }
      texture.needsUpdate=true;
    },
    sample(x,z){
      const j=(((Math.floor(z/cell))%res+res)%res)*res+((Math.floor(x/cell))%res+res)%res;
      return{foam:foam[j],aer:aer[j],wave:wave[j]};
    },
    // How far the water shader lowers the surface at (x, z) for a wake `height` (its texture saturates at 1).
    dip(x,z,height){
      const {aer:a,wave:w}=W.sample(x,z);
      return Math.min(1,w)*height-Math.min(1,a)*0.03;
    }
  };
  return W;
}

// Emitters in the boat frame: `bows` throw a Kelvin wave each side, `wash` churns behind the drive,
// `quarters` and `sides` shed lacy foam off the hulls that fills the inside of the V.
export function emitWake(wake,{toWorld,forward,right,speed,dt,emitters,power=0,cadence=0}){
  const v=Math.max(0,speed),k=Math.min(1,v/4),c=wake.params.count;
  const {bows,hullHalf,wash,washWidth,quarters=[],sides=[]}=emitters;
  const back=(f)=>[-forward[0]*f,-forward[1]*f];
  for(const [bx,bz] of bows)for(const s of [-1,1]){
    for(let e=40*c*k*dt+Math.random();e>=1;e--){
      const [x,z]=toWorld(bx+s*hullHalf,bz+Math.random()*0.3);
      const out=v*0.36*(0.92+Math.random()*0.16),[bx2,bz2]=back(v*0.04);
      wake.emit(x,z,right[0]*s*out+bx2,right[1]*s*out+bz2,8+Math.random()*6,{foam:0.4*k,aer:0.03*k,wave:0.5*k,spread:0.14,drag:0});
    }
  }
  for(const [qx,qz] of quarters)for(let e=50*c*k*dt+Math.random();e>=1;e--){
    const [x,z]=toWorld(qx+(Math.random()-0.5)*hullHalf*2,qz+Math.random()*0.3);
    const lat=v*(0.05+Math.random()*0.25)*(Math.random()<0.5?-1:1);
    wake.emit(x,z,right[0]*lat,right[1]*lat,6+Math.random()*6,{foam:0.03*k,aer:0.01*k,wave:0.05*k,spread:0.3,drag:0.15});
  }
  for(const [sx,z0,z1] of sides)for(const s of [-1,1])for(let e=30*c*k*dt+Math.random();e>=1;e--){
    const [x,z]=toWorld(sx+s*(hullHalf+0.02),z0+Math.random()*(z1-z0));
    const out=v*(0.08+Math.random()*0.08);
    wake.emit(x,z,right[0]*s*out,right[1]*s*out,2.5+Math.random()*2.5,{foam:0.05*k,spread:0.15,drag:0.6});
  }
  const churn=Math.min(1.6,power*0.9+cadence*0.35+k*0.4);
  for(let e=80*c*churn*dt+Math.random();e>=1;e--){
    const [x,z]=toWorld(wash[0]+(Math.random()-0.5)*washWidth,wash[1]+Math.random()*0.4);
    const push=(0.4+1.6*Math.min(1,power))*Math.random(),side=(Math.random()-0.5)*0.35,[bx2,bz2]=back(push);
    wake.emit(x,z,bx2+right[0]*side,bz2+right[1]*side,14+Math.random()*8,{foam:0.006+0.01*churn,aer:0.035+0.045*churn,spread:0.12,drag:0.4});
  }
}
