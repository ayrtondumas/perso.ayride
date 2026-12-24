import {clamp} from "../state.js";
import {blockPct} from "../workout/blocks.js";
import {barShape} from "../workout/shape.js";

const $=id=>document.getElementById(id);
const SVG="http://www.w3.org/2000/svg";

const el=(tag,props={},kids=[])=>{
  const e=document.createElement(tag);
  Object.entries(props).forEach(([k,v])=>{if(k==="class")e.className=v;else if(k==="text")e.textContent=v;else e.setAttribute(k,v);});
  kids.forEach(k=>e.append(k));
  return e;
};
const svg=(cls,viewBox,d,extra=[])=>{
  const s=document.createElementNS(SVG,"svg");s.setAttribute("class",cls);s.setAttribute("viewBox",viewBox);s.setAttribute("preserveAspectRatio","none");
  const p=document.createElementNS(SVG,"path");p.setAttribute("d",d);s.append(p,...extra);
  return s;
};

export const fmtDuration=sec=>{
  const m=Math.round(sec/60);
  return m<60?m+" min":Math.floor(m/60)+" h"+(m%60?" "+String(m%60).padStart(2,"0"):"");
};
const fmtKm=m=>(m>=10000?Math.round(m/1000):(m/1000).toFixed(1))+" km";
const totalSec=w=>w.blocks.reduce((a,b)=>a+b.sec,0);

function profileBars(blocks,ftp){
  const box=el("div",{class:"mini-profile","aria-hidden":"true"}),total=blocks.reduce((a,b)=>a+b.sec,0);
  blocks.forEach(b=>{
    const h=v=>b.kind==="free"?30:clamp(blockPct(b,v,ftp)/120*100,14,100),bar=barShape(h((b.lo+b.hi)/2),b.end?h((b.end.lo+b.end.hi)/2):undefined);
    const i=el("i",{class:b.kind});
    i.style.flexGrow=b.sec/total;i.style.height=bar.height;i.style.clipPath=bar.clip;
    box.append(i);
  });
  return box;
}

function courseArt(s,water){
  const box=el("div",{class:"course-art","aria-hidden":"true"});
  const xs=s.outline.map(p=>p[0]),ys=s.outline.map(p=>p[1]);
  const x0=Math.min(...xs),y0=Math.min(...ys),span=Math.max(Math.max(...xs)-x0,Math.max(...ys)-y0,1);
  const ox=(span-(Math.max(...xs)-x0))/2,oy=(span-(Math.max(...ys)-y0))/2;
  const pt=([x,y])=>((x-x0+ox)/span*92+4).toFixed(1)+" "+((y-y0+oy)/span*92+4).toFixed(1);
  const start=document.createElementNS(SVG,"circle");
  const [sx,sy]=pt(s.outline[0]).split(" ");start.setAttribute("cx",sx);start.setAttribute("cy",sy);start.setAttribute("r","4");
  const outline=svg("outline","0 0 100 100","M"+s.outline.map(pt).join("L"),[start]);
  outline.setAttribute("preserveAspectRatio","xMidYMid meet");
  box.append(outline);
  const prof=s.profile??s.outline.map(()=>0),lo=Math.min(...prof),hi=Math.max(...prof),range=Math.max(hi-lo,s.profile?150:1);
  const py=v=>(56-(v-lo)/range*48).toFixed(1);
  const d="M0 60L"+prof.map((v,i)=>(i/(prof.length-1)*200).toFixed(1)+" "+py(v)).join("L")+"L200 60Z";
  box.append(svg("profile"+(water?" water":""),"0 0 200 60",d));
  return box;
}

// The opening screen: pick a workout, then a course, then start.
export function createMenu({library,store,listCourses,summarize,onStart,onDevices,onSettings,onImportGpx,onBuild,onError}){
  let workoutId=store.get("windward.workout","z2"),courseId=(id=>id==="leman"?"course:leman":id)(store.get("windward.region","course:leman")),courses=[];
  const summaries=new Map();

  function step(page){
    $("pageWorkout").hidden=page!=="workout";$("pageCourse").hidden=page!=="course";
    $("stepWorkout").className=page==="workout"?"on":"done";
    $("stepCourse").className=page==="course"?"on":"";
    $("menuFoot").hidden=page!=="course";
    $("menu").querySelector(".menu-body").scrollTop=0;
    if(page==="course")renderCourses();
    footer();
  }

  function renderWorkouts(){
    const box=$("workoutCards");box.innerHTML="";
    library.list().forEach(w=>{
      const free=w.id==="free";
      const card=el("button",{class:"card","aria-pressed":String(w.id===workoutId),"data-workout":w.id},[
        el("h3",{text:w.name}),
        el("div",{class:"meta"},[el("b",{text:free?"Open-ended":fmtDuration(totalSec(w))}),el("span",{text:free?"SIM, road grade":w.blocks.length+" block"+(w.blocks.length>1?"s":"")})]),
        ...(w.about?[el("p",{text:w.about})]:[]),
        profileBars(w.blocks,+store.get("windward.ftp",250)||250)
      ]);
      if(w.custom){
        const pen=el("span",{class:"edit",role:"button",title:"Edit this workout","aria-label":"Edit "+w.name,text:"✎"});
        pen.addEventListener("click",e=>{e.stopPropagation();onBuild(w.source);});
        card.append(pen);
      }
      if(w.imported||w.custom){
        const x=el("span",{class:"remove",role:"button",title:"Remove this workout","aria-label":"Remove "+w.name,text:"×"});
        x.addEventListener("click",e=>{e.stopPropagation();library.remove(w.id);if(workoutId===w.id)workoutId="z2";renderWorkouts();});
        card.append(x);
      }
      card.addEventListener("click",()=>{workoutId=w.id;store.set("windward.workout",w.id);renderWorkouts();step("course");});
      box.append(card);
    });
    const build=el("button",{class:"card add"},[el("b",{text:"+"}),el("span",{text:"Build your own workout"})]);
    build.addEventListener("click",()=>onBuild(null));
    const add=el("button",{class:"card add"},[el("b",{text:"+"}),el("span",{text:"Import a Zwift .zwo workout"})]);
    add.addEventListener("click",()=>$("zwoFile").click());
    box.append(build,add);
  }

  async function renderCourses(){
    const box=$("courseCards");box.innerHTML="";
    if(!courses.length)courses=await listCourses();
    courses.forEach(c=>{
      const meta=el("div",{class:"meta"},[el("span",{text:c.water?"On the water · pedalo":"Road · bike"})]);
      const card=el("button",{class:"card","aria-pressed":String(c.id===courseId),"data-course":c.id},[el("h3",{text:c.name}),meta]);
      const fill=s=>{
        meta.innerHTML="";
        meta.append(el("b",{text:fmtKm(s.distance)+(s.laps>1?" · "+s.laps+" laps":"")}),el("span",{text:s.gain!=null?"↗ "+Math.round(s.gain)+" m":c.water?"Flat water":""}));
        card.append(courseArt(s,c.water));
        footer();
      };
      if(summaries.has(c.id))fill(summaries.get(c.id));
      else summarize(c).then(s=>{if(!s)return;summaries.set(c.id,s);fill(s);}).catch(()=>{});
      card.addEventListener("click",()=>{courseId=c.id;store.set("windward.region",c.id);box.querySelectorAll(".card").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.course===c.id)));footer();});
      card.addEventListener("dblclick",start);
      box.append(card);
    });
    const add=el("button",{class:"card add"},[el("b",{text:"+"}),el("span",{text:"Load a GPX course"})]);
    add.addEventListener("click",()=>$("gpxFile").click());
    box.append(add);
    footer();
  }

  function footer(){
    const w=library.get(workoutId),c=courses.find(x=>x.id===courseId);
    $("chosenWorkout").textContent=w?w.name:"";
    $("startRide").disabled=!w||!c;
    const sum=$("rideSummary");sum.innerHTML="";
    if(!w||!c)return;
    const s=summaries.get(c.id),free=w.id==="free";
    sum.append(el("b",{text:w.name}),(free?"":" · "+fmtDuration(totalSec(w)))+" on ",el("b",{text:c.name}));
    if(s&&!c.water)sum.append(" · "+fmtKm(s.distance)+(free?"":s.laps>1?", laps until the workout ends":", U-turn at the end until the workout is done"));
  }

  function start(){
    const w=library.get(workoutId),c=courses.find(x=>x.id===courseId);
    if(w&&c)onStart({workout:w,course:c});
  }

  $("backToWorkout").addEventListener("click",()=>step("workout"));
  $("startRide").addEventListener("click",start);
  $("menuDevices").addEventListener("click",onDevices);
  $("menuSettings").addEventListener("click",onSettings);
  $("zwoFile").addEventListener("change",async e=>{
    const f=e.target.files[0];e.target.value="";
    if(!f)return;
    try{const w=library.add(await f.text());workoutId=w.id;store.set("windward.workout",w.id);renderWorkouts();}
    catch(err){onError("Couldn’t import that workout: "+err.message);}
  });
  $("gpxFile").addEventListener("change",async e=>{
    const f=e.target.files[0];e.target.value="";
    if(!f)return;
    try{courseId=await onImportGpx(await f.text());store.set("windward.region",courseId);courses=[];renderCourses();}
    catch(err){onError("Couldn’t import that GPX: "+err.message);}
  });

  const M={
    get open(){return !$("menu").hidden;},
    show(){
      $("menu").hidden=false;document.body.dataset.screen="menu";
      try{const shot=store.get("windward.backdrop");$("menuBg").style.setProperty("--shot",shot?"url("+shot+")":"none");}catch{}
      courses=[];renderWorkouts();step("workout");
    },
    hide(){$("menu").hidden=true;},
    // Selects a workout (e.g. one just built) and shows it in the list.
    pick(id){workoutId=id;store.set("windward.workout",id);renderWorkouts();},
    back(){if(!$("pageCourse").hidden){step("workout");return true;}return false;},
    devices({trainer,hrm}){
      const dot=(id,s)=>{$(id).className="dot"+(s.state==="connected"?" on":s.state==="reconnecting"||s.state==="connecting"?" wait":"");};
      dot("menuTrainerDot",trainer);dot("menuHrmDot",hrm);
      $("menuTrainerText").textContent=trainer.state==="connected"?trainer.name||"Trainer":"Trainer";
      $("menuHrmText").textContent=hrm.state==="connected"?(hrm.bpm?hrm.bpm+" bpm":hrm.name||"Heart rate"):"Heart rate";
    }
  };
  return M;
}
