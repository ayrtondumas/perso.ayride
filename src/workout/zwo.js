import {steady,ramp,pctLabel} from "./shape.js";

export {kindFor} from "./shape.js";

export class ZwoError extends Error{}

const num=(el,...names)=>{
  for(const n of names){
    const v=el.getAttribute(n);
    if(v!=null&&v!==""&&isFinite(+v))return +v;
  }
  return null;
};
const pct=v=>v==null?NaN:Math.round(v*1000)/10;
const mean=(a,b)=>a==null||b==null?null:(a+b)/2;

function requireDuration(el,name="Duration"){
  const d=num(el,name);
  if(!(d>0))throw new ZwoError("<"+el.tagName+"> is missing a positive "+name);
  return d;
}

const HANDLERS={
  warmup:el=>[ramp(requireDuration(el),pct(num(el,"PowerLow")),pct(num(el,"PowerHigh")),"Warm-up",num(el,"Cadence"))],
  cooldown:el=>{
    const a=pct(num(el,"PowerLow")),b=pct(num(el,"PowerHigh"));
    return[ramp(requireDuration(el),Math.max(a,b),Math.min(a,b),"Cool-down",num(el,"Cadence"))];
  },
  ramp:el=>[ramp(requireDuration(el),pct(num(el,"PowerLow")),pct(num(el,"PowerHigh")),undefined,num(el,"Cadence"))],
  steadystate:el=>[steady(requireDuration(el),pct(num(el,"Power")??mean(num(el,"PowerLow"),num(el,"PowerHigh"))),undefined,num(el,"Cadence"))],
  intervalst:el=>{
    const n=Math.max(1,Math.round(num(el,"Repeat")??1));
    const on=requireDuration(el,"OnDuration"),off=requireDuration(el,"OffDuration");
    const onP=pct(num(el,"OnPower")??mean(num(el,"PowerOnLow"),num(el,"PowerOnHigh")));
    const offP=pct(num(el,"OffPower")??mean(num(el,"PowerOffLow"),num(el,"PowerOffHigh")));
    const out=[];
    for(let i=1;i<=n;i++){
      out.push(steady(on,onP,"Interval "+i+" of "+n+" · on "+pctLabel(onP),num(el,"Cadence")));
      out.push(steady(off,offP,"Interval "+i+" of "+n+" · off "+pctLabel(offP),num(el,"CadenceResting")));
    }
    return out;
  },
  freeride:el=>[{kind:"z2",sec:requireDuration(el),lo:50,hi:80,control:"sim",label:"Free ride"}],
  maxeffort:el=>[{kind:"over",sec:requireDuration(el),lo:110,hi:160,control:"sim",label:"Max effort"}]
};

export function parseZwo(text,parser){
  const doc=parser.parseFromString(text,"application/xml");
  if(doc.getElementsByTagName("parsererror").length)throw new ZwoError("The file isn’t valid XML.");
  const root=doc.documentElement;
  if(!root||root.tagName.toLowerCase()!=="workout_file")throw new ZwoError("Not a ZWO file: expected a <workout_file> root.");
  const workout=[...root.children].find(c=>c.tagName.toLowerCase()==="workout");
  if(!workout)throw new ZwoError("The file has no <workout> section.");
  const blocks=[];
  for(const el of workout.children){
    const h=HANDLERS[el.tagName.toLowerCase()];
    if(h)blocks.push(...h(el));
  }
  blocks.forEach(b=>{
    if(![b.lo,b.hi].every(Number.isFinite))throw new ZwoError("A block in the file has no usable power target.");
  });
  if(!blocks.length)throw new ZwoError("The workout has no blocks Ayride understands.");
  const text_=tag=>[...root.children].find(c=>c.tagName.toLowerCase()===tag)?.textContent.trim()||"";
  return{name:text_("name")||"Imported workout",description:text_("description"),blocks};
}
