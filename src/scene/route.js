import {blockPct} from "../workout/blocks.js";

export const CRUISE_MPS=4.1;

const heading=(dx,dz)=>Math.atan2(-dx,-dz);

function catmull(p0,p1,p2,p3,t){
  const t2=t*t,t3=t2*t;
  return p1.map((_,i)=>0.5*((2*p1[i])+(-p0[i]+p2[i])*t+(2*p0[i]-5*p1[i]+4*p2[i]-p3[i])*t2+(-p0[i]+3*p1[i]-3*p2[i]+p3[i])*t3));
}

export function createRoute(points,samplesPerSegment=24){
  if(points.length<2)throw new Error("A route needs at least two points.");
  const pts=[];
  for(let i=0;i<points.length-1;i++){
    const p0=points[Math.max(0,i-1)],p1=points[i],p2=points[i+1],p3=points[Math.min(points.length-1,i+2)];
    for(let s=0;s<samplesPerSegment;s++)pts.push(catmull(p0,p1,p2,p3,s/samplesPerSegment));
  }
  pts.push(points[points.length-1]);
  const cum=[0];
  for(let i=1;i<pts.length;i++)cum.push(cum[i-1]+Math.hypot(pts[i][0]-pts[i-1][0],pts[i][1]-pts[i-1][1]));
  const length=cum[cum.length-1];
  return{
    length,
    at(d){
      d=Math.min(length,Math.max(0,d));
      let lo=0,hi=cum.length-1;
      while(hi-lo>1){const m=(lo+hi)>>1;if(cum[m]<=d)lo=m;else hi=m;}
      const seg=cum[hi]-cum[lo]||1,f=(d-cum[lo])/seg;
      const a=pts[lo],b=pts[hi];
      const p={x:a[0]+(b[0]-a[0])*f,z:a[1]+(b[1]-a[1])*f,heading:heading(b[0]-a[0],b[1]-a[1])};
      if(a.length>2)p.y=a[2]+(b[2]-a[2])*f;
      return p;
    },
    gradeAt(d,span=40){
      const a=Math.max(0,d-span/2),b=Math.min(length,d+span/2);
      return b>a?(this.at(b).y-this.at(a).y)/(b-a):0;
    }
  };
}

// How a rider sits on the road at distance `d`, travelling forward (dir 1) or back (-1) at `speed` m/s: pitch from
// the road's own slope over ±`arm` m, and a lean into the turn (tan lean = v²·curvature/g) capped at `maxLean`.
export function attitudeAt(route,d,{dir=1,speed=0,arm=4,maxLean=0.2}={}){
  const a=route.at(d-arm),m=route.at(d),b=route.at(d+arm),span=Math.min(route.length,d+arm)-Math.max(0,d-arm);
  if(span<=0)return{pitch:0,lean:0};
  const h=heading(b.x-m.x,b.z-m.z)-heading(m.x-a.x,m.z-a.z);
  const pitch=Math.atan2(((b.y??0)-(a.y??0))*dir,span),turn=Math.atan2(Math.sin(h),Math.cos(h))/(span/2)*dir;
  return{pitch,lean:Math.max(-maxLean,Math.min(maxLean,Math.atan(speed*speed*turn/9.81)))};
}

// Highest safe speed at each point (cornering grip, brakes, top speed), riding forward or back.
export function speedLimits(route,{lateral=3,brake=3,vmax=22,step=10,arm=12}={}){
  const n=Math.max(2,Math.ceil(route.length/step)+1),ds=route.length/(n-1),corner=new Float32Array(n);
  for(let i=0;i<n;i++){
    const d=i*ds,a=route.at(Math.max(0,d-arm)).heading,b=route.at(Math.min(route.length,d+arm)).heading;
    const turn=Math.abs(Math.atan2(Math.sin(b-a),Math.cos(b-a)))/(2*arm);
    corner[i]=Math.min(vmax,turn>1e-5?Math.sqrt(lateral/turn):vmax);
  }
  const fwd=corner.slice(),rev=corner.slice(),k=2*brake*ds;
  for(let i=n-2;i>=0;i--)fwd[i]=Math.min(fwd[i],Math.sqrt(fwd[i+1]*fwd[i+1]+k));
  for(let i=1;i<n;i++)rev[i]=Math.min(rev[i],Math.sqrt(rev[i-1]*rev[i-1]+k));
  const at=arr=>d=>{const f=Math.min(n-1,Math.max(0,d/ds)),i=Math.floor(f),j=Math.min(n-1,i+1);return arr[i]+(arr[j]-arr[i])*(f-i);};
  return{forward:at(fwd),back:at(rev)};
}

// Where an odometer reading puts you: laps a loop, rides back and forth with "uturn", else stops at the end.
export function routePosition(length,odometer,end="finish"){
  if(end==="loop"){const lap=Math.floor(odometer/length);return{d:odometer-lap*length,reversed:false,lap};}
  if(end==="uturn"){
    const leg=Math.floor(odometer/length),r=odometer-leg*length;
    return leg%2?{d:length-r,reversed:true,lap:leg}:{d:r,reversed:false,lap:leg};
  }
  return{d:Math.min(odometer,length),reversed:false,lap:0,arrived:odometer>=length};
}

export function createOpenRoute(){
  return{length:Infinity,at:d=>({x:0,z:-d,heading:0})};
}

export const REF_POWER=0.65;

// Boat speed grows with the cube root of power, like drag-limited hulls; 1 at 65% FTP.
export const powerFactor=(watts,ftp)=>Math.min(1.7,Math.cbrt(Math.max(0,watts)/(REF_POWER*ftp)));

export const meanFactor=(blocks,ftp)=>{
  const total=blocks.reduce((s,b)=>s+b.sec,0)||1;
  return blocks.reduce((s,b)=>{const mid=blockPct(b,b.end?(b.lo+b.hi+b.end.lo+b.end.hi)/4:(b.lo+b.hi)/2,ftp)/100;return s+b.sec*Math.cbrt(mid/REF_POWER);},0)/total;
};

// Riding the workout's targets lands you exactly at the end of the route.
export function planVoyage(routeLength,totalSec,factor=1){
  const speed=Math.min(CRUISE_MPS,routeLength/Math.max(1,totalSec*factor));
  const needed=speed*factor*totalSec;
  return{speed,start:Number.isFinite(routeLength)?Math.max(0,routeLength-needed):0};
}
