import {steady,ramp} from "./shape.js";

// lo/hi are percent of FTP, or watts for a block with `watts`. The band is where the boat sails at full speed.
// A block with `end` ramps its band linearly from {lo,hi} to end.{lo,hi}. `rpm` is an optional target cadence.
export const blockWatts=(b,v,ftp)=>b.watts?v:v/100*ftp;
export const blockPct=(b,v,ftp)=>b.watts?v/ftp*100:v;

const MIN=60;
const warmUp=(min,to)=>ramp(min*MIN,45,to,"Warm-up");
const coolDown=(min,from=65)=>ramp(min*MIN,from,40,"Cool-down");
const recovery=(sec,pct=55,label="Recovery, easy spin",rpm)=>steady(sec,pct,label,rpm);
// `n` efforts from `make(i)`, each followed by `rest(i)` except the last.
const efforts=(n,make,rest)=>Array.from({length:n},(_,k)=>[make(k+1),...(k+1<n?[rest(k+1)].flat():[])]).flat(2);

export function buildOU(){
  return[
    warmUp(10,75),
    ...efforts(4,i=>[steady(180,95,"Under "+i+" of 4 · 95%"),steady(120,105,"Over "+i+" of 4 · 105%")],()=>[]),
    coolDown(8)
  ];
}

const zone2=sec=>({kind:"z2",sec,lo:56,hi:75,label:"Zone 2 cruise · 56–75% FTP"});

export const WORKOUTS={
  z2:{name:"Zone 2",about:"One steady hour of endurance at 56–75% FTP, the base the whole week is built on.",
    blocks:[warmUp(8,60),zone2(46*MIN),coolDown(6,60)]},
  z2long:{name:"Long Zone 2 + tempo",about:"Two hours: a long Zone 2 block, then three 8′ tempo efforts at 85% on tired legs.",
    blocks:[warmUp(10,62),zone2(70*MIN),...efforts(3,i=>steady(8*MIN,85,"Tempo "+i+" of 3 · 85%"),()=>steady(4*MIN,65,"Zone 2 between efforts")),coolDown(8)]},
  w90:{name:"Steady 90 W",about:"One easy hour held at 90 W, whatever your FTP.",blocks:[
    {kind:"z2",sec:5*MIN,lo:55,hi:65,end:{lo:80,hi:90},watts:true,label:"Warm-up"},
    {kind:"z2",sec:50*MIN,lo:85,hi:95,watts:true,label:"Steady · 90 W"},
    {kind:"z2",sec:5*MIN,lo:80,hi:90,end:{lo:55,hi:65},watts:true,label:"Cool-down"}]},
  ou:{name:"Over-under",about:"Four 3′ unders at 95% with 2′ overs at 105%: clearing lactate while staying near threshold.",blocks:buildOU()},
  t2040:{name:"20/40s",about:"Two sets of ten 20″ surges at 150% with 40″ easy: VO₂ work in small, repeatable bites.",
    blocks:[warmUp(12,75),...efforts(2,s=>efforts(10,i=>steady(20,150,"Set "+s+" · surge "+i+" of 10 · 150%"),()=>recovery(40,50,"40″ easy")),()=>recovery(6*MIN,55,"Easy between sets")),coolDown(8)]},
  threshold:{name:"Threshold 2×20",about:"Two 20′ blocks at 96% FTP with 6′ easy between: the classic threshold session.",
    blocks:[warmUp(12,75),...efforts(2,i=>steady(20*MIN,96,"Threshold "+i+" of 2 · 96%"),()=>recovery(6*MIN)),coolDown(10)]},
  sweetspot:{name:"Sweet spot 3×15",about:"Three 15′ efforts at 89% FTP: a lot of time just under threshold for little fatigue.",
    blocks:[warmUp(10,72),...efforts(3,i=>steady(15*MIN,89,"Sweet spot "+i+" of 3 · 89%"),()=>recovery(5*MIN)),coolDown(8)]},
  vo2:{name:"VO₂ max 5×4",about:"Five 4′ efforts at 115% FTP with equal recovery: the hardest session of the week.",
    blocks:[warmUp(12,75),steady(MIN,100,"Opener · 100%"),recovery(3*MIN),...efforts(5,i=>steady(4*MIN,115,"VO₂ "+i+" of 5 · 115%"),()=>recovery(4*MIN,50)),coolDown(10)]},
  torque:{name:"Low-cadence torque 5×6",about:"Five 6′ efforts at 85% FTP and 55 rpm, spun out at 90 rpm between: strength on the bike.",
    blocks:[warmUp(10,70),...efforts(5,i=>steady(6*MIN,85,"Torque "+i+" of 5 · 85% at 55 rpm",55),()=>recovery(4*MIN,60,"Spin it out",90)),coolDown(8)]},
  free:{name:"Free ride",about:"No target: the trainer simulates the road’s grade.",blocks:[{kind:"free",sec:4*3600,lo:0,hi:400,control:"sim",label:"Free ride · no target"}]}
};
export const BUILTIN_ORDER=["z2","z2long","w90","ou","t2040","threshold","sweetspot","vo2","torque"];

export const CONTROL_PREFS=["erg","mixed"];

// Blocks with an explicit control keep it; otherwise "erg" holds every block, "mixed" rides Zone 2 in SIM.
export const controlFor=(b,pref="erg")=>b.control||(pref==="erg"||b.kind!=="z2"?"erg":"sim");
