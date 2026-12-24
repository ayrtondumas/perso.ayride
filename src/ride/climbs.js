import {smooth} from "../bake/gpx.js";

// Garmin's gradient palette: green < 3 %, yellow < 6 %, orange < 9 %, red < 12 %, dark red beyond.
export const GRADE_COLORS=[[0.03,"#3fbf4f"],[0.06,"#f2d22e"],[0.09,"#f39a1e"],[0.12,"#e53a2f"],[Infinity,"#8e1b2a"]];
export const gradeColor=g=>GRADE_COLORS.find(([max])=>g<max)[1];

export function sampleProfile(route,step=25){
  const n=Math.max(2,Math.ceil(route.length/step)+1),ds=route.length/(n-1);
  const elev=new Float32Array(n);
  for(let i=0;i<n;i++)elev[i]=route.at(i*ds).y??0;
  return{elev:Float32Array.from(smooth([...elev],2,2)),step:ds};
}

export const reverseProfile=({elev,step})=>({elev:elev.slice().reverse(),step});

function segmentsOf(elev,step,i0,i1){
  const len=(i1-i0)*step,target=Math.min(500,Math.max(50,Math.round(len/25/50)*50));
  const k=Math.max(1,Math.round(target/step)),out=[];
  for(let a=i0;a<i1;a+=k){
    const b=Math.min(i1,a+k);
    out.push({from:(a-i0)*step,to:(b-i0)*step,grade:(elev[b]-elev[a])/((b-a)*step)});
  }
  return out;
}

// Climbs along a profile: a rise ends once it dips more than max(`drop`, `dropShare` of the gain so far) or stalls for `lull` meters.
export function findClimbs({elev,step},{minLength=500,minGrade=0.03,minScore=1500,drop=10,dropShare=0.2,lull=800}={}){
  const climbs=[],n=elev.length;
  let i=0;
  while(i<n-1){
    if(elev[i+1]<=elev[i]){i++;continue;}
    let top=i,j=i;
    while(j<n-1){
      j++;
      if(elev[j]>elev[top])top=j;
      else if(elev[top]-elev[j]>Math.max(drop,dropShare*(elev[top]-elev[i]))||(j-top)*step>lull)break;
    }
    let start=i;
    while(start<top-1&&(elev[start+1]-elev[start])/step<0.01)start++;
    const len=(top-start)*step,gain=elev[top]-elev[start],grade=len>0?gain/len:0;
    if(len>=minLength&&grade>=minGrade&&len*grade*100>=minScore){
      const segments=segmentsOf(elev,step,start,top);
      climbs.push({start:start*step,end:top*step,length:len,gain,grade,maxGrade:Math.max(...segments.map(s=>s.grade)),
        bottom:elev[start],top:elev[top],profile:Array.from(elev.slice(start,top+1)),step,segments});
    }
    i=Math.max(top,i+1);
  }
  return climbs;
}

// What ClimbPro shows at `s` meters along the ride direction: the climb you are on, or the next one within `lookahead`.
export function climbStatus(climbs,s,{lookahead=2000}={}){
  const k=climbs.findIndex(c=>s<=c.end);
  if(k<0)return null;
  const c=climbs[k],on=s>=c.start;
  if(!on&&c.start-s>lookahead)return{phase:"far",index:k,count:climbs.length,climb:c,distTo:c.start-s};
  const into=Math.max(0,s-c.start),i=Math.min(c.profile.length-1,Math.floor(into/c.step));
  const here=c.profile[i]+(c.profile[Math.min(c.profile.length-1,i+1)]-c.profile[i])*((into-i*c.step)/c.step);
  const seg=c.segments.find(g=>into<g.to)||c.segments[c.segments.length-1];
  return{phase:on?"on":"next",index:k,count:climbs.length,climb:c,distTo:on?0:c.start-s,
    toGo:c.end-Math.max(s,c.start),gainLeft:c.top-(on?here:c.bottom),into,segment:seg};
}
