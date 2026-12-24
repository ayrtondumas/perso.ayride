import {clamp,fmtTime} from "../state.js";
import {createClimbPro} from "./climb-pro.js";
import {blockWatts,blockPct} from "../workout/blocks.js";
import {barShape} from "../workout/shape.js";

const $=id=>document.getElementById(id);
const kindColor={z2:"var(--z2)",under:"var(--under)",over:"var(--over)",free:"var(--free)"};
const STATE_TEXT={in:"In the groove",low:"Pedal a little harder",high:"Ease off"};

const watts=(b,v,ftp,bias)=>Math.max(0,Math.round(blockWatts(b,v,ftp)+bias));
const fmtBias=bias=>bias?(bias>0?"+":"−")+Math.abs(bias)+" W":"±0 W";
function targetText(b,ftp,bias){
  const mid=(lo,hi)=>watts(b,(lo+hi)/2,ftp,bias);
  if(b.kind==="free")return"SIM, road grade";
  if(b.control==="sim"&&b.kind!=="z2")return b.label;
  return(b.end?mid(b.lo,b.hi)+"→"+mid(b.end.lo,b.end.hi)+" W":"@ "+mid(b.lo,b.hi)+" W")+rpmText(b);
}
const rpmText=b=>b.rpm?" · "+b.rpm+" rpm":"";

export function createHud(){
  const stripEl=$("strip"),playhead=$("playhead"),vig=$("vig"),list=$("splitList");
  let toastTimer=0,msgTimer=0,rows=[],lastBi=-1,starts=[];
  new ResizeObserver(()=>document.documentElement.style.setProperty("--top-h",$("top").offsetHeight+"px")).observe($("top"));
  new ResizeObserver(()=>document.documentElement.style.setProperty("--garmin-h",$("garmin").offsetHeight+"px")).observe($("garmin"));
  const climbPro=createClimbPro({field:$("gClimb"),title:$("gClimbTitle"),avg:$("gClimbAvg"),canvas:$("gClimbCanvas"),toGo:$("gClimbToGo"),gain:$("gClimbGain"),next:$("gClimbNext")});
  let groundMode=false;

  const H={
    $,
    setPressed(attr,value){document.querySelectorAll("["+attr+"]").forEach(b=>b.setAttribute("aria-pressed",b.getAttribute(attr)===String(value)));},
    setWorkout(name,blocks,ftp,bias=0){
      $("workoutName").textContent=name;
      $("difficulty").hidden=blocks.every(b=>b.kind==="free");
      H.difficulty(bias);
      [...stripEl.querySelectorAll(".seg")].forEach(e=>e.remove());
      list.innerHTML="";starts=[];lastBi=-1;
      let t=0;
      rows=blocks.map(b=>{
        starts.push(t);t+=b.sec;
        const d=document.createElement("div");
        d.className="seg "+b.kind;d.style.flexGrow=b.sec;d.style.flexBasis="0";
        const h=v=>clamp(blockPct(b,v,ftp)/115*100,20,100),bar=barShape(h((b.lo+b.hi)/2),b.end?h((b.end.lo+b.end.hi)/2):undefined);
        d.style.height=bar.height;d.style.clipPath=bar.clip;d.title=b.label;
        stripEl.insertBefore(d,playhead);
        const li=document.createElement("li");
        li.className="split "+b.kind;li.title=b.label;
        li.innerHTML='<span class="sd"></span><span class="st"></span><span class="sr"></span><div class="sp"></div>';
        li.querySelector(".sd").textContent=fmtTime(b.sec);
        li.querySelector(".st").textContent=targetText(b,ftp,bias);
        list.appendChild(li);
        return{li,seg:d,b,sr:li.querySelector(".sr"),sp:li.querySelector(".sp")};
      });
    },
    retarget(ftp,bias=0){rows.forEach(r=>{r.li.querySelector(".st").textContent=targetText(r.b,ftp,bias);});H.difficulty(bias);},
    difficulty(bias){$("diffOut").textContent=fmtBias(bias);$("diffOut").classList.toggle("on",!!bias);},
    toast(text,color){
      const el=$("toast");el.textContent=text;el.style.borderColor=color||"var(--glass-edge)";
      el.classList.add("show");clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove("show"),2600);
    },
    message(text){
      $("msgBox").textContent=text;$("msg").style.display="flex";
      clearTimeout(msgTimer);msgTimer=setTimeout(()=>{$("msg").style.display="none";},6000);
    },
    blockToast(b,ftp,bias=0){
      const r=watts(b,b.lo,ftp,bias)+"–"+watts(b,b.hi,ftp,bias)+" W";
      if(b.kind==="free")return;
      H.toast((b.kind==="over"?"Over: push up to "+r:b.kind==="under"?"Under: settle to "+r:"Easy water: "+r)+rpmText(b),kindColor[b.kind]);
    },
    vignette(state,excess,lowFrac){
      if(state==="high"){vig.style.setProperty("--vc","#ff6a5c");vig.style.opacity=(0.35+0.5*excess).toFixed(2);}
      else if(state==="low"){vig.style.setProperty("--vc","#4a7fb0");vig.style.opacity=(0.5*(1-lowFrac)).toFixed(2);}
      else vig.style.opacity="0";
    },
    update(d){
      const {block,lo,hi,state,ftp,t,total,scale,bi}=d;
      $("gPower").innerHTML=Math.round(d.power3s)+"<small>W</small>";
      $("gPowerField").className="gf wide power "+state;
      $("gTarget").textContent=d.trainerText||Math.round(lo)+"–"+Math.round(hi)+" W";
      $("gState").textContent=STATE_TEXT[state];
      const max=1.5*ftp;
      $("zoneBand").style.left=(lo/max*100)+"%";$("zoneBand").style.width=((hi-lo)/max*100)+"%";$("zoneBand").style.background=kindColor[block.kind];
      $("zoneNeedle").style.left=clamp(d.power3s/max,0,1)*100+"%";
      $("gCad").innerHTML=Math.round(d.cadence)+"<small>"+(block.rpm?"/ "+block.rpm+" ":"")+"rpm</small>";
      $("gSpeed").innerHTML=d.speedKmh.toFixed(1)+"<small>km/h</small>";
      $("gLapTime").textContent=fmtTime(d.intervalLeft);
      $("gLapAvg").innerHTML=Math.round(d.lapAvg)+"<small>W</small>";
      $("gHr").innerHTML=(d.heartRate?Math.round(d.heartRate):"--")+"<small>bpm</small>";
      $("gAvg").innerHTML=Math.round(d.avg)+"<small>W</small>";
      $("gTime").textContent=fmtTime(t);
      $("gDist").innerHTML=d.distKm.toFixed(2)+"<small>km</small>";
      $("gBand").innerHTML=d.inBandPct+"<small>%</small>";
      if(groundMode)$("gFish").innerHTML=(d.gradePct>=0.05?"+":"")+d.gradePct.toFixed(1)+"<small>%</small>";
      else $("gFish").textContent=d.fish;
      $("workoutTime").textContent=fmtTime(t)+" / "+fmtTime(total)+(scale>1?" · "+scale+"×":"");
      playhead.style.left=(t/total*100)+"%";
      rows.forEach((r,i)=>{
        r.seg.classList.toggle("now",i===bi);
        r.li.classList.toggle("now",i===bi);
        r.li.classList.toggle("done",i<bi||(d.done&&i===bi));
      });
      const cur=rows[bi];
      if(cur){
        const into=t-starts[bi];
        cur.sr.textContent=fmtTime(cur.b.sec-into);
        cur.sp.style.width=clamp(into/cur.b.sec,0,1)*100+"%";
        if(bi!==lastBi){
          rows.forEach((r,i)=>{if(i!==bi)r.sp.style.width=i<bi?"100%":"0";});
          list.scrollTo({top:Math.max(0,cur.li.offsetTop-list.offsetTop-cur.li.offsetHeight*1.2),behavior:lastBi<0?"auto":"smooth"});
          lastBi=bi;
        }
      }
    },
    trainer(text){$("trainerMode").textContent=text||"";},
    recording(on){$("rec").hidden=!on;},
    loading(on,text){$("loading").hidden=!on;if(text)$("loading").textContent=text;},
    attribution(text){$("attrib").textContent=text||"";},
    courseMode(ground,closed){
      groundMode=ground;
      $("endField").hidden=!(ground&&!closed);
      $("gFishLabel").textContent=ground?"Grade":"Fish";
    },
    climb(status){climbPro.update(status);}
  };
  return H;
}
