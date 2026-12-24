export const GRAVITY=9.81;
export const WAVE_COUNT=8;

// [direction offset from wind (rad), wavelength m, amplitude m at amp=1, steepness]
const BASE=[
  [0.00,38,0.42,0.55],
  [0.35,23,0.26,0.60],
  [-0.40,15,0.16,0.60],
  [0.90,9.5,0.09,0.55],
  [-1.10,6.1,0.055,0.50],
  [1.60,3.7,0.03,0.45],
  [-0.20,57,0.30,0.40],
  [2.30,4.6,0.025,0.40]
];

export function createWaves(windDir=[0,-1]){
  const base=Math.atan2(windDir[1],windDir[0]);
  const list=BASE.map(([off,L,A,Q],i)=>{
    const a=base+off,k=2*Math.PI/L;
    return{dx:Math.cos(a),dz:Math.sin(a),k,w:Math.sqrt(GRAVITY*k),A,Q,L,phase:i*1.7};
  });
  const W={list,amp:1,choppy:1};
  const tmp={x:0,y:0,z:0};

  W.displace=(x,z,t,out=tmp)=>{
    let ox=0,oy=0,oz=0;
    for(const v of list){
      const th=v.k*(v.dx*x+v.dz*z)-v.w*t+v.phase,A=v.A*W.amp,c=Math.cos(th),qa=v.Q*W.choppy*A*c;
      ox+=qa*v.dx;oz+=qa*v.dz;oy+=A*Math.sin(th);
    }
    out.x=ox;out.y=oy;out.z=oz;
    return out;
  };

  // Gerstner waves move points sideways too, so find the undisplaced point that lands on (x,z).
  W.sampleHeight=(x,z,t)=>{
    let px=x,pz=z;
    for(let i=0;i<3;i++){const d=W.displace(px,pz,t);px=x-d.x;pz=z-d.z;}
    return W.displace(px,pz,t).y;
  };

  W.maxHeight=()=>list.reduce((s,v)=>s+v.A,0)*W.amp;

  W.uniformArrays=()=>({
    a:list.map(v=>[v.dx,v.dz,v.k,v.A]),
    b:list.map(v=>[v.w,v.Q,v.phase,v.L])
  });
  return W;
}
