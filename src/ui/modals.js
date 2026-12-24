import {fmtTime} from "../state.js";

const $=id=>document.getElementById(id);

// Dialogs open on top of each other (pause → devices); Escape closes the top one.
export function createModals({onClose=()=>{}}={}){
  const stack=[];
  const M={
    open(id){if(!stack.includes(id))stack.push(id);$(id).hidden=false;$(id).querySelector("button")?.focus({preventScroll:true});},
    close(id){const i=stack.indexOf(id);if(i<0)return;stack.splice(i,1);$(id).hidden=true;onClose(id);},
    closeTop(){const id=stack[stack.length-1];if(!id)return false;M.close(id);return true;},
    isOpen:id=>stack.includes(id),
    get top(){return stack[stack.length-1]??null;}
  };
  document.querySelectorAll(".modal-wrap").forEach(w=>{
    w.querySelectorAll("[data-close]").forEach(b=>b.addEventListener("click",()=>M.close(w.id)));
    w.addEventListener("click",e=>{if(e.target===w&&w.id!=="saveRide")M.close(w.id);});
  });
  return M;
}

const STATUS={connected:"Connected",reconnecting:"Reconnecting…",connecting:"Pairing…",disconnected:"Not paired"};

export function renderDevices({trainer,hrm,pedals}){
  const card=(prefix,s,live,dotIds)=>{
    const on=s.state==="connected";
    $(prefix+"Card").classList.toggle("on",on);
    $(prefix+"Status").textContent=on?(s.name||"Connected")+(s.detail?" · "+s.detail:""):STATUS[s.state]||STATUS.disconnected;
    $(prefix+"Live").textContent=on?live:"";
    dotIds.forEach(id=>{$(id).className="dot"+(on?" on":s.state==="reconnecting"||s.state==="connecting"?" wait":"");});
  };
  card("trainer",trainer,trainer.live||"",["rideTrainerDot"]);
  card("hrm",hrm,hrm.bpm?hrm.bpm+" bpm":"waiting for a beat…",["rideHrmDot"]);
  card("pedals",pedals,pedals.live||"turn the cranks…",[]);
  $("connect").textContent=trainer.state==="disconnected"?"Pair":"Disconnect";
  $("connectPedals").textContent=pedals.state==="disconnected"?"Pair":"Disconnect";
  $("connectHrm").textContent=hrm.state==="disconnected"?"Pair":"Disconnect";
}

const kmText=m=>(m/1000).toFixed(m<100000?2:1);

export function statsList(s){
  const rows=[["Time",fmtTime(s.seconds),""],["Distance",kmText(s.distance),"km"]];
  if(s.gain!=null)rows.push(["Climbing",Math.round(s.gain),"m"]);
  rows.push(["Avg power",Math.round(s.avgPower),"W"],["Norm. power",Math.round(s.np),"W"],["Max power",Math.round(s.maxPower),"W"],["Energy",Math.round(s.kj),"kJ"]);
  if(s.avgHr)rows.push(["Avg heart rate",Math.round(s.avgHr),"bpm"],["Max heart rate",Math.round(s.maxHr),"bpm"]);
  if(s.avgCadence)rows.push(["Avg cadence",Math.round(s.avgCadence),"rpm"]);
  return rows;
}

// The save screen: ride summary, the photos to keep (two suggested), downloads.
const STRAVA_TEXT={ready:"Upload to Strava",uploading:"Uploading…",processing:"Strava is processing…",sent:"Sent to Strava ✓",done:"View on Strava ↗"};

export function createSaveScreen({onTcx,onFit,onStrava,onBack,onDone}){
  let picked=new Set();
  const countText=()=>{$("photoCount").textContent=picked.size?picked.size+" selected":"";};
  $("downloadTcx").addEventListener("click",()=>onTcx([...picked]));
  $("downloadFit").addEventListener("click",onFit);
  $("stravaUpload").addEventListener("click",e=>{
    const url=e.currentTarget.dataset.url;
    if(url)window.open(url,"_blank","noopener");else onStrava([...picked]);
  });
  $("saveBack").addEventListener("click",onBack);
  $("saveDone").addEventListener("click",onDone);
  return{
    show({title,text,stats,photos,picks,canGoBack}){
      $("saveTitle").textContent=title;$("saveText").textContent=text;
      const dl=$("saveStats");dl.innerHTML="";
      if(stats)statsList(stats).forEach(([k,v,u])=>{
        const d=document.createElement("div");d.innerHTML="<dt></dt><dd></dd>";
        d.querySelector("dt").textContent=k;d.querySelector("dd").textContent=v;
        if(u){const sm=document.createElement("small");sm.textContent=u;d.querySelector("dd").append(sm);}
        dl.append(d);
      });
      picked=new Set(picks);
      const strip=$("photoStrip");strip.innerHTML="";
      photos.forEach(p=>{
        const b=document.createElement("button");b.className="photo";b.setAttribute("aria-pressed",String(picked.has(p)));
        b.title="Keep this photo";
        const img=document.createElement("img");img.src=p.url;img.alt="Ride photo at "+fmtTime(p.t);
        const label=document.createElement("span");label.textContent=fmtTime(p.t)+(p.km!=null?" · "+p.km.toFixed(1)+" km":"");
        b.append(img,label);
        b.addEventListener("click",()=>{if(picked.has(p))picked.delete(p);else picked.add(p);b.setAttribute("aria-pressed",String(picked.has(p)));countText();});
        strip.append(b);
      });
      countText();
      $("downloadTcx").disabled=!stats;$("downloadFit").disabled=!stats;
      $("downloadTcx").textContent="Download .tcx"+(photos.length?" and photos":"");
      $("saveBack").hidden=!canGoBack;
    },
    saved(){$("downloadTcx").textContent="Saved ✓";},
    strava({state,url=""}){
      const b=$("stravaUpload");
      b.hidden=!STRAVA_TEXT[state];b.textContent=STRAVA_TEXT[state]||"";
      b.disabled=state==="uploading"||state==="processing"||state==="sent";
      b.dataset.url=state==="done"?url:"";
    }
  };
}
