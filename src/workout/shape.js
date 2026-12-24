// Blocks from a power in % FTP: the band is ±3% held in ERG, ±5% in Zone 2 (which rides in SIM in mixed mode).
// `rpm` is an optional target cadence.
export const ERG_BAND=3,SIM_BAND=5;

export const kindFor=pct=>pct<80?"z2":pct<=100?"under":"over";
export const pctLabel=p=>Math.round(p)+"%";

const band=(p,kind)=>{const w=kind==="z2"?SIM_BAND:ERG_BAND;return{lo:Math.max(1,p-w),hi:p+w};};
const withRpm=(b,rpm)=>rpm>0?{...b,rpm:Math.round(rpm)}:b;

export function steady(sec,p,label,rpm){
  const kind=kindFor(p);
  return withRpm({kind,sec,...band(p,kind),label:label||"Steady "+pctLabel(p)},rpm);
}

export function ramp(sec,from,to,label,rpm){
  const kind=kindFor((from+to)/2);
  return withRpm({kind,sec,...band(from,kind),end:band(to,kind),label:label||"Ramp "+pctLabel(from)+"→"+pctLabel(to)},rpm);
}

// A profile bar for a block whose height goes from `a` to `b` (% of the chart): as tall as its highest end, its top
// cut along the slope (CSS clip-path) when it ramps.
export function barShape(a,b=a){
  const top=Math.max(a,b),cut=h=>((1-h/top)*100).toFixed(1)+"%";
  return{height:top+"%",clip:Math.abs(a-b)<0.5?"":`polygon(0 ${cut(a)},100% ${cut(b)},100% 100%,0 100%)`};
}
