import {gradeColor} from "../ride/climbs.js";

const pct=g=>(g*100).toFixed(1)+"%";
const km=m=>m>=1000?(m/1000).toFixed(1)+"<small>km</small>":Math.round(m)+"<small>m</small>";

// Garmin ClimbPro-style field: the climb's profile coloured by gradient, where you are, and what is left to the top.
export function createClimbPro({field,title,avg,canvas,toGo,gain,next}){
  const ctx=canvas.getContext("2d");
  let shown=false,drawnKey="";

  function draw(st){
    const dpr=Math.min(2,window.devicePixelRatio||1),w=canvas.clientWidth,h=canvas.clientHeight;
    if(!w||!h)return;
    if(canvas.width!==Math.round(w*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);}
    const c=st.climb,lo=c.bottom-Math.max(5,c.gain*0.08),hi=c.top+Math.max(3,c.gain*0.05);
    const X=d=>d/c.length*w,Y=e=>h-(e-lo)/(hi-lo)*h;
    const at=d=>{const f=Math.min(c.profile.length-1,d/c.step),i=Math.floor(f),j=Math.min(c.profile.length-1,i+1);return c.profile[i]+(c.profile[j]-c.profile[i])*(f-i);};
    ctx.setTransform(dpr,0,0,dpr,0,0);
    ctx.clearRect(0,0,w,h);
    for(const s of c.segments){
      ctx.beginPath();ctx.moveTo(X(s.from),h);
      for(let d=s.from;d<=s.to;d+=c.step)ctx.lineTo(X(d),Y(at(d)));
      ctx.lineTo(X(s.to),Y(at(s.to)));ctx.lineTo(X(s.to),h);ctx.closePath();
      ctx.fillStyle=gradeColor(s.grade);ctx.globalAlpha=st.phase==="on"&&s.to<=st.into?0.35:1;ctx.fill();
    }
    ctx.globalAlpha=1;
    if(st.phase==="on"){
      const x=X(st.into),y=Y(at(st.into));
      ctx.strokeStyle="#fff";ctx.lineWidth=1.5;ctx.beginPath();ctx.moveTo(x,h);ctx.lineTo(x,y);ctx.stroke();
      ctx.fillStyle="#fff";ctx.beginPath();ctx.moveTo(x,y-2);ctx.lineTo(x-6,y-12);ctx.lineTo(x+6,y-12);ctx.closePath();ctx.fill();
    }
  }

  return{
    update(st){
      const visible=!!st&&st.phase!=="far";
      if(visible!==shown){field.style.display=visible?"":"none";shown=visible;}
      if(!visible)return;
      const c=st.climb;
      title.textContent=st.phase==="on"?`Climb ${st.index+1} of ${st.count}`:`Next climb in ${(st.distTo/1000).toFixed(1)} km`;
      avg.textContent=`${(c.length/1000).toFixed(1)} km · ${pct(c.grade)} avg`;
      toGo.innerHTML="<b>To top</b>"+km(st.toGo);
      gain.innerHTML="<b>Elev left</b>"+Math.round(st.gainLeft)+"<small>m</small>";
      const seg=st.phase==="on"?st.segment:c.segments[0];
      const left=st.phase==="on"?seg.to-st.into:seg.to-seg.from;
      next.innerHTML=`<b>Next ${Math.round(left)} m</b><i style="background:${gradeColor(seg.grade)}"></i>${pct(seg.grade)}`;
      const key=c.start+"|"+st.phase+"|"+Math.round(st.into/5);
      if(key!==drawnKey){draw(st);drawnKey=key;}
    }
  };
}
