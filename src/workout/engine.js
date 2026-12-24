import {clamp,lerp,damp} from "../state.js";
import {blockWatts} from "./blocks.js";

export const FISH_STREAK_SEC=240;
// With `open`, a workout never finishes on its own: past its last block the rider keeps riding in an open free
// block (SIM on the road's grade), grown by OVERTIME_SEC each time it runs out, until they stop the ride. Band
// stats and fish stay the workout's.
export const OVERTIME_SEC=600;
const OVERTIME={kind:"free",lo:0,hi:400,control:"sim",label:"Keep riding · no target",overtime:true};

export function bandState(p,lo,hi){
  if(p<lo)return{state:"low",sf:0.1+0.62*Math.pow(clamp(p/lo,0,1),2),excess:0};
  if(p>hi){const excess=clamp((p-hi)/(hi*0.3),0,1);return{state:"high",sf:Math.max(0.45,1-0.55*excess),excess};}
  return{state:"in",sf:0.72+0.28*clamp((p-lo)/(hi-lo),0,1),excess:0};
}

// `bias` (W) is the rider's difficulty offset; free ride has no target to move.
export function bandAt(block,frac,ftp,bias=0){
  const lo=block.end?lerp(block.lo,block.end.lo,frac):block.lo;
  const hi=block.end?lerp(block.hi,block.end.hi,frac):block.hi;
  const d=block.kind==="free"?0:bias;
  return{lo:Math.max(0,blockWatts(block,lo,ftp)+d),hi:Math.max(0,blockWatts(block,hi,ftp)+d)};
}

export function createEngine(blocks,ftp,{open=false}={}){
  const E={blocks:[],ftp,scale:1,bias:0,t:0,bi:0,sf:1,inBand:0,total:0,streak:0,fish:0,done:false,open};
  E.overtime=()=>!!E.block()?.overtime;
  E.totalSec=()=>E.blocks.reduce((a,b)=>a+b.sec,0);
  E.block=()=>E.blocks[Math.min(E.bi,E.blocks.length-1)];
  E.blockStart=i=>E.blocks.slice(0,i).reduce((a,b)=>a+b.sec,0);
  E.blockFrac=()=>{const b=E.block();return clamp((E.t-E.blockStart(E.bi))/b.sec,0,1);};
  E.band=()=>bandAt(E.block(),E.blockFrac(),E.ftp,E.bias);
  E.reset=bl=>{
    Object.assign(E,{blocks:bl||E.blocks,bias:0,t:0,bi:0,sf:1,inBand:0,total:0,streak:0,fish:0,done:false});
  };
  E.indexAt=t=>{
    let acc=0;
    for(let i=0;i<E.blocks.length;i++){acc+=E.blocks[i].sec;if(t<acc)return i;}
    return E.blocks.length-1;
  };
  E.step=(dt,power)=>{
    const {lo,hi}=E.band();
    const band=bandState(power,lo,hi);
    E.sf=lerp(E.sf,band.sf,damp(1.6,dt));
    const out={...band,lo,hi,blockChanged:false,fishCaught:false,finished:false,workoutDone:false,extended:false};
    if(E.done)return out;
    const wdt=dt*E.scale;
    E.t+=wdt;
    if(!E.overtime()){
      E.total+=wdt;
      if(band.state==="in"){E.inBand+=wdt;E.streak+=wdt;}else E.streak=0;
      if(E.streak>=FISH_STREAK_SEC){E.streak=0;E.fish++;out.fishCaught=true;}
    }
    const total=E.totalSec();
    if(E.t>=total){
      if(!E.open){E.t=total;E.done=true;out.finished=true;}
      else if(E.overtime()){E.block().sec+=OVERTIME_SEC;out.extended=true;}
      else{E.blocks=[...E.blocks,{...OVERTIME,sec:OVERTIME_SEC}];out.workoutDone=out.extended=true;}
    }
    const idx=E.indexAt(E.t);
    if(idx!==E.bi){E.bi=idx;out.blockChanged=true;}
    return out;
  };
  E.reset(blocks);
  return E;
}
