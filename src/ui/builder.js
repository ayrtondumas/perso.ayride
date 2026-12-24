import {fmtTime} from "../state.js";
import {BLOCK_TYPES,newBlock,starterWorkout,snapSec,clampPct,clampRpm,insertIndex,moveBlock,blockPeak,blockText} from "../workout/custom.js";
import {kindFor} from "../workout/shape.js";

const $=id=>document.getElementById(id);
// The track's top is 160% FTP; it spans at least an hour, and 15% past the workout's end, so it never scrolls
// (stretching a block past the edge rescales it on release).
const TRACK_PCT=160,MIN_SPAN=3600,SPAN_PAD=1.15,DRAG_PX=4;

const el=(tag,props={},kids=[])=>{
  const e=document.createElement(tag);
  Object.entries(props).forEach(([k,v])=>{if(k==="class")e.className=v;else if(k==="text")e.textContent=v;else e.setAttribute(k,v);});
  kids.forEach(k=>e.append(k));
  return e;
};
const kindOf=b=>kindFor(b.type==="constant"?b.power:(b.from+b.to)/2);
const copy=o=>JSON.parse(JSON.stringify(o));

// The workout builder: blocks dragged in from the palette, moved, stretched (right edge) and raised (top edge of a
// constant block) on a timeline, each edited below (duration, power, target cadence). `onSave` gets {id, name, blocks}.
export function createBuilder({onSave,ftp=()=>250}){
  const track=$("bTrack"),lane=$("bLane"),marker=$("bMarker"),ghost=$("bGhost"),edit=$("bEdit");
  let draft=starterWorkout(),id=null,sel=-1,scale=null,drag=null;

  const total=()=>draft.blocks.reduce((a,b)=>a+b.sec,0);
  const pxPerSec=()=>scale??track.clientWidth/Math.max(MIN_SPAN,total()*SPAN_PAD);
  const laneX=clientX=>clientX-lane.getBoundingClientRect().left;
  const overTrack=(x,y)=>{const r=track.getBoundingClientRect();return x>=r.left&&x<=r.right&&y>=r.top&&y<=r.bottom;};
  const centres=()=>{let x=0;const k=pxPerSec();return draft.blocks.map(b=>{const c=x+b.sec*k/2;x+=b.sec*k;return c;});};
  const edgeAt=i=>draft.blocks.slice(0,i).reduce((a,b)=>a+b.sec,0)*pxPerSec();

  function renderTrack(){
    lane.innerHTML="";
    const k=pxPerSec();let x=0;
    draft.blocks.forEach((b,i)=>{
      const peak=blockPeak(b),d=el("div",{class:"b-block "+kindOf(b)+(i===sel?" sel":"")+(drag?.mode==="move"&&drag.moved&&drag.i===i?" lift":""),"data-i":String(i)});
      d.style.left=x+"px";d.style.width=b.sec*k+"px";d.style.height=Math.min(100,peak/TRACK_PCT*100)+"%";
      const shape=el("div",{class:"b-shape"});
      if(b.type!=="constant")shape.style.clipPath=`polygon(0 ${100-b.from/peak*100}%,100% ${100-b.to/peak*100}%,100% 100%,0 100%)`;
      d.append(shape,el("span",{class:"b-label",text:fmtTime(b.sec)+" · "+blockText(b)+(b.rpm?" · "+b.rpm+" rpm":"")}),el("span",{class:"b-w",title:"Drag to stretch"}));
      if(b.type==="constant")d.append(el("span",{class:"b-h",title:"Drag to change the power"}));
      lane.append(d);
      x+=b.sec*k;
    });
    $("bEmpty").hidden=draft.blocks.length>0;
    const sec=total(),avg=sec?draft.blocks.reduce((a,b)=>a+b.sec*(b.type==="constant"?b.power:(b.from+b.to)/2),0)/sec:0;
    $("bTotal").textContent=sec?"Total "+fmtTime(sec)+" · average "+Math.round(avg)+"% FTP ≈ "+Math.round(avg/100*ftp())+" W":"No blocks yet";
    $("bSave").disabled=!draft.blocks.length;
  }

  const numField=(label,value,{min,max,step=1,unit,placeholder},onChange)=>{
    const input=el("input",{class:"num",type:"number",min:String(min),max:String(max),step:String(step)});
    if(value!=null)input.value=String(value);
    if(placeholder)input.placeholder=placeholder;
    input.addEventListener("change",()=>onChange(input.value===""?null:+input.value));
    return el("label",{},[label,input,unit]);
  };
  const watts=p=>"≈ "+Math.round(p/100*ftp())+" W";

  function renderEdit(){
    edit.innerHTML="";
    const b=draft.blocks[sel];
    if(!b){edit.append(el("span",{class:"set-note",text:"Select a block to edit it."}));return;}
    const set=patch=>{Object.assign(b,patch);renderTrack();renderEdit();};
    const min=Math.floor(b.sec/60),s=b.sec%60;
    edit.append(el("h4",{text:BLOCK_TYPES[b.type].label+" · "+(sel+1)+" of "+draft.blocks.length}));
    edit.append(numField("Duration",min,{min:0,max:240,unit:"min"},v=>set({sec:snapSec((v??0)*60+s)})));
    edit.append(numField("",s,{min:0,max:59,step:30,unit:"s"},v=>set({sec:snapSec(min*60+(v??0))})));
    if(b.type==="constant")edit.append(numField("Power",b.power,{min:20,max:200,unit:"% FTP"},v=>set({power:clampPct(v??b.power)})),el("span",{class:"hint",text:watts(b.power)}));
    else{
      edit.append(numField("From",b.from,{min:20,max:200,unit:"%"},v=>set({from:clampPct(v??b.from)})));
      edit.append(numField("to",b.to,{min:20,max:200,unit:"% FTP"},v=>set({to:clampPct(v??b.to)})),el("span",{class:"hint",text:watts(b.from)+" → "+Math.round(b.to/100*ftp())+" W"}));
    }
    edit.append(numField("Target cadence",b.rpm,{min:30,max:150,unit:"rpm",placeholder:"any"},v=>set({rpm:clampRpm(v)||undefined})));
    const del=el("button",{class:"btn small",text:"Delete block"});
    del.addEventListener("click",remove);
    edit.append(del);
  }

  function render(){renderTrack();renderEdit();}
  function select(i){sel=i;render();}
  function remove(){
    if(sel<0)return;
    draft.blocks.splice(sel,1);
    sel=Math.min(sel,draft.blocks.length-1);
    render();
  }
  function insert(type,at){
    draft.blocks.splice(at,0,newBlock(type));
    sel=at;render();
  }
  function showMarker(x){
    const i=insertIndex(centres(),x);
    marker.hidden=false;marker.style.left=edgeAt(i)+"px";
    return i;
  }

  lane.addEventListener("pointerdown",e=>{
    const d=e.target.closest(".b-block");if(!d)return;
    const i=+d.dataset.i,b=draft.blocks[i];
    scale=pxPerSec();
    const mode=e.target.classList.contains("b-w")?"width":e.target.classList.contains("b-h")?"power":"move";
    drag={mode,i,x0:e.clientX,y0:e.clientY,sec0:b.sec,power0:b.power,moved:false};
    lane.setPointerCapture(e.pointerId);
    if(sel!==i)select(i);
    e.preventDefault();
  });
  lane.addEventListener("pointermove",e=>{
    if(!drag)return;
    const b=draft.blocks[drag.i];
    if(drag.mode==="width"){b.sec=snapSec(drag.sec0+(e.clientX-drag.x0)/scale);render();}
    else if(drag.mode==="power"){b.power=clampPct(drag.power0-(e.clientY-drag.y0)/track.clientHeight*TRACK_PCT);render();}
    else{
      if(!drag.moved&&Math.hypot(e.clientX-drag.x0,e.clientY-drag.y0)<DRAG_PX)return;
      if(!drag.moved){drag.moved=true;renderTrack();}
      drag.to=showMarker(laneX(e.clientX));
    }
  });
  const endLaneDrag=()=>{
    if(!drag)return;
    const d=drag;drag=null;scale=null;marker.hidden=true;
    if(d.mode==="move"&&d.moved&&d.to!=null){
      draft.blocks=moveBlock(draft.blocks,d.i,d.to);
      sel=d.to>d.i?d.to-1:d.to;
    }
    render();
  };
  lane.addEventListener("pointerup",endLaneDrag);
  lane.addEventListener("pointercancel",endLaneDrag);

  $("bPalette").querySelectorAll("[data-type]").forEach(chip=>{
    let add=null;
    chip.addEventListener("pointerdown",e=>{
      add={type:chip.dataset.type,x0:e.clientX,y0:e.clientY,moved:false,at:null};
      scale=pxPerSec();
      chip.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    chip.addEventListener("pointermove",e=>{
      if(!add)return;
      if(!add.moved&&Math.hypot(e.clientX-add.x0,e.clientY-add.y0)<DRAG_PX)return;
      add.moved=true;
      ghost.hidden=false;ghost.textContent=chip.textContent;ghost.className="b-ghost chip "+chip.classList[2];
      ghost.style.left=e.clientX+"px";ghost.style.top=e.clientY+"px";
      if(overTrack(e.clientX,e.clientY))add.at=showMarker(laneX(e.clientX));
      else{add.at=null;marker.hidden=true;}
    });
    const finish=e=>{
      if(!add)return;
      const a=add;add=null;scale=null;ghost.hidden=true;marker.hidden=true;
      if(e.type==="pointercancel")return;
      if(!a.moved)insert(a.type,draft.blocks.length);
      else if(a.at!=null)insert(a.type,a.at);
    };
    chip.addEventListener("pointerup",finish);
    chip.addEventListener("pointercancel",finish);
  });

  window.addEventListener("keydown",e=>{
    if($("builder").hidden||e.target.tagName==="INPUT")return;
    if(e.key==="Delete"||e.key==="Backspace"){e.preventDefault();remove();}
    if(e.key==="ArrowLeft"&&sel>0)select(sel-1);
    if(e.key==="ArrowRight"&&sel<draft.blocks.length-1)select(sel+1);
  });
  new ResizeObserver(()=>{if(!$("builder").hidden&&!drag)renderTrack();}).observe(track);

  $("bSave").addEventListener("click",()=>{
    if(!draft.blocks.length)return;
    onSave({id,name:$("bName").value,blocks:copy(draft.blocks)});
  });

  return{
    // Opens on a copy of a built workout ({id, name, blocks}), or on a new one.
    open(source){
      draft=source?copy({name:source.name,blocks:source.blocks}):starterWorkout();
      id=source?.id??null;sel=draft.blocks.length?0:-1;
      $("builderTitle").textContent=source?"Edit workout":"Build a workout";
      $("bName").value=draft.name;
      render();
    }
  };
}
