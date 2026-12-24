import {steady,ramp,pctLabel} from "./shape.js";

// A workout built in the app: blocks of {type, sec, power (constant) or from/to (warm-up, cool-down ramps), rpm}.
export const BLOCK_TYPES={
  warmup:{label:"Warm-up",make:()=>({type:"warmup",sec:600,from:45,to:75})},
  constant:{label:"Constant",make:()=>({type:"constant",sec:600,power:75})},
  cooldown:{label:"Cool-down",make:()=>({type:"cooldown",sec:300,from:70,to:40})}
};
export const LIMITS={minSec:30,maxSec:4*3600,stepSec:30,minPct:20,maxPct:200,minRpm:30,maxRpm:150};

export const newBlock=type=>BLOCK_TYPES[type].make();
export const starterWorkout=()=>({name:"My workout",blocks:[newBlock("warmup"),{...newBlock("constant"),sec:1200},newBlock("cooldown")]});

const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
export const snapSec=sec=>clamp(Math.round(sec/LIMITS.stepSec)*LIMITS.stepSec,LIMITS.minSec,LIMITS.maxSec);
export const clampPct=p=>clamp(Math.round(p),LIMITS.minPct,LIMITS.maxPct);
export const clampRpm=r=>r>0?clamp(Math.round(r),LIMITS.minRpm,LIMITS.maxRpm):null;

// Where a block dropped at `x` goes, given the centres of the blocks in the track.
export const insertIndex=(centres,x)=>centres.filter(c=>c<x).length;

export function moveBlock(blocks,from,to){
  const out=blocks.slice(),[b]=out.splice(from,1);
  out.splice(to>from?to-1:to,0,b);
  return out;
}

export const blockPeak=b=>b.type==="constant"?b.power:Math.max(b.from,b.to);
export const blockText=b=>b.type==="constant"?pctLabel(b.power):pctLabel(b.from)+"→"+pctLabel(b.to);

// The engine's blocks for a built workout.
export function toBlocks(custom){
  return custom.blocks.map(b=>{
    const rpm=b.rpm||undefined,cad=rpm?" at "+rpm+" rpm":"";
    if(b.type==="constant")return steady(b.sec,b.power,"Steady "+pctLabel(b.power)+cad,rpm);
    return ramp(b.sec,b.from,b.to,BLOCK_TYPES[b.type].label+cad,rpm);
  });
}
