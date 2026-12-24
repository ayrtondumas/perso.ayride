import {STAGES,SECTIONED,SECTION_GROUPS,GLOBAL_GROUPS,SWISS_STAGES,SWISS_KEYS,STAGE_META,stagesOf,mergeBakes} from "../bake/course.js";
import {routeSections,sectionIndex,SECTION_LENGTH} from "../bake/sections.js";
import {toLv95,inSwitzerland} from "../bake/lv95.js";
import {OVERPASS_SLOTS} from "../bake/grid.js";

// Earlier sections whose things can stand on a section's detail tiles (see TILE_CLAIM): they go into the world first.
export const DEP_REACH=2200;
// Sections (with what they stand on) baked before the ride starts: the rider's own; its tiles reach 1.1 km round it
// (TILE_CLAIM), and the next section is baked within the first minute of riding.
export const START_SECTIONS=1;
// Workers baking at once.
export const WORKERS=4;
// Whole-course stages baked while riding wait until this many sections lie ready ahead.
const LATE_AFTER=3;

const isMissing=(meta,s)=>(stagesOf(meta)[s]??0)<STAGES[s];

// How a stage's files are laid out: per section (meta.parts), for the whole course (a bake from before sections),
// or not usable (missing, or parts of an older version).
export function stageLayout(meta,stage){
  const p=meta.parts?.[stage];
  if(p)return p.v===STAGES[stage]?"sections":"none";
  return isMissing(meta,stage)?"none":"whole";
}

export function sectionsOf(meta){
  const ranges=routeSections(meta.route,meta.sectionLength??SECTION_LENGTH);
  return{ranges,index:sectionIndex(meta.route,ranges)};
}

// Distance along the route where each section starts.
export function sectionStarts(route,ranges){
  const cum=[0];
  for(let i=1;i<route.length;i++)cum.push(cum[i-1]+Math.hypot(route[i][0]-route[i-1][0],route[i][1]-route[i-1][1]));
  return ranges.map(([a])=>cum[a]);
}

// Makes `meta` ready to bake by sections: Swiss stages outside Switzerland done with nothing, every missing
// sectioned stage given fresh parts (a whole-course bake of it dropped), land cover redone with new detail tiles.
export function prepareSections(meta){
  meta.sectionLength??=SECTION_LENGTH;
  meta.stages={...stagesOf(meta)};
  if(!inSwitzerland(toLv95(...meta.center)))for(const s of SWISS_STAGES)if(isMissing(meta,s)){
    meta[SWISS_KEYS[s]]={available:false};meta.stages[s]=STAGES[s];delete meta.parts?.[s];
  }
  if(isMissing(meta,"detail")&&!isMissing(meta,"landcover"))delete meta.stages.landcover;
  for(const s of SECTIONED)if(isMissing(meta,s)&&meta.parts?.[s]?.v!==STAGES[s]){
    meta.parts={...meta.parts,[s]:{v:STAGES[s],done:{}}};
    for(const key of STAGE_META[s]??[])delete meta[key];
  }
  return meta;
}

// Every job still to bake: whole-course groups and, per section, the stages of each section group it lacks.
export function pendingJobs(meta,count){
  const jobs=[];
  for(const g of GLOBAL_GROUPS){
    const stages=g.stages.filter(s=>isMissing(meta,s));
    if(stages.length)jobs.push({kind:"global",stages,options:g.options,before:!!g.before});
  }
  for(const g of SECTION_GROUPS)for(let k=0;k<count;k++){
    const stages=g.stages.filter(s=>isMissing(meta,s)&&!meta.parts?.[s]?.done[k]);
    if(stages.includes("detail")&&g.stages.includes("landcover")&&!stages.includes("landcover"))stages.push("landcover");
    if(stages.length)jobs.push({kind:"section",k,stages,options:g.options});
  }
  return jobs;
}

// Sections from the rider's (`focus`) onwards; a loop wraps round, an open course then goes back from the focus.
// With `deps`, each section comes after the earlier sections it stands on (their ground, which needs nothing).
export function sectionOrder(focus,count,deps=null,closed=false){
  const ahead=[];
  for(let k=focus;k<count;k++)ahead.push(k);
  if(closed)for(let k=0;k<focus;k++)ahead.push(k);
  else for(let k=focus-1;k>=0;k--)ahead.push(k);
  if(!deps)return ahead;
  const out=[],seen=new Set(),add=k=>{if(!seen.has(k)){seen.add(k);out.push(k);}};
  for(const k of ahead){deps[k].forEach(add);add(k);}
  return out;
}

// Stages whose parts are a section's ground (detail tiles, land cover, lakes): everything else stands on it.
export const GROUND_STAGES=["detail","landcover"];

// One section job's result into the meta: each baked stage's part, its credits, the stage complete once every
// section has its part (the whole-course key of an older bake goes).
export function mergeSection(meta,{k,stages},{parts,meta:m},count){
  for(const s of stages){
    if(!parts?.[s])continue;
    meta.parts[s].done[k]=parts[s];
    if(m.credits?.[s])meta.credits={...meta.credits,[s]:m.credits[s]};
    if(Object.keys(meta.parts[s].done).length>=count)meta.stages[s]=STAGES[s];
  }
  return meta;
}

// Bakes what a course lacks while it is ridden: the whole-course stages before the ride and the section around
// the rider first (`ready`), then the rest ahead of it. A section goes into the world (`listen`) in two parts: its
// ground (detail tiles, land cover, lakes) once that is baked, then its things (buildings, trees, streets…) once
// all its stages are in and the ground of the earlier sections they can stand on is there. Until `listen` is
// called parts are only counted (the world loads those itself). `focus(d)` moves the rider to route distance d.
export function createStream({id,job,meta,store,baker,onProgress=()=>{},loadSection,loadGlobal,workers=WORKERS}){
  prepareSections(meta);
  const {ranges,index}=sectionsOf(meta),count=ranges.length,starts=sectionStarts(meta.route,ranges);
  const deps=ranges.map((_,k)=>index.near(k,DEP_REACH));
  const swiss=inSwitzerland(toLv95(...meta.center)),budget=swiss?OVERPASS_SLOTS.swiss:OVERPASS_SLOTS.global;
  const skipped=new Set(),running=new Set(),waiting=[],ground=new Set(),things=new Set(),sent=[];
  let jobs=pendingJobs(meta,count),focusAt=0,groundRank=new Map(),thingRank=new Map();
  let slots=0,stopped=false,listener=null,saving=Promise.resolve(),delivering=Promise.resolve(),statusCb=()=>{};
  const lateGlobals=[];

  const has=(s,k)=>stageLayout(meta,s)==="whole"||meta.parts?.[s]?.done[k]||skipped.has(s+":"+k);
  const groundIn=k=>GROUND_STAGES.every(s=>has(s,k)),complete=k=>SECTIONED.every(s=>has(s,k));
  const isGround=j=>j.stages.some(s=>GROUND_STAGES.includes(s));
  const priority=j=>j.kind==="global"?(j.before?-1:LATE_AFTER-0.5):(isGround(j)?groundRank:thingRank).get(j.k);
  const needs=j=>j.options?.overpassSlots?(swiss?j.options.overpassSlots.swiss:j.options.overpassSlots.global):0;
  const status=()=>({done:things.size,total:count,baking:jobs.length+running.size>0});
  const reorder=k=>{
    groundRank=new Map(sectionOrder(k,count,deps,meta.closed).map((s,i)=>[s,i]));
    thingRank=new Map(sectionOrder(k,count,null,meta.closed).map((s,i)=>[s,i]));
  };
  reorder(0);

  function emitReady(){
    for(const k of [...thingRank.keys()]){
      if(!ground.has(k)&&groundIn(k)){ground.add(k);emit(k,"ground");}
      if(!things.has(k)&&ground.has(k)&&complete(k)&&deps[k].every(j=>ground.has(j))){things.add(k);emit(k,"things");}
    }
    statusCb(status());
    for(const w of waiting.splice(0))w();
  }
  function emit(k,mode){sent.push({k,mode});if(listener)deliver(k,mode);}
  function deliver(k,mode){
    const snapshot=structuredClone(meta);
    delivering=delivering.then(async()=>{
      if(stopped)return;
      const b=await store.baked(id);
      const part=await loadSection(snapshot,b.resolve,k,{mode});
      if(!stopped&&part)listener.part(part);
    }).catch(err=>console.warn("Couldn’t load section "+k+": "+err.message));
  }
  function deliverGlobal(stages){
    if(!listener){lateGlobals.push(stages);return;}
    const snapshot=structuredClone(meta);
    delivering=delivering.then(async()=>{
      if(stopped)return;
      const b=await store.baked(id);
      const data=await loadGlobal(snapshot,b.resolve,stages);
      if(!stopped)listener.global(data);
    }).catch(err=>console.warn("Couldn’t load "+stages.join(", ")+": "+err.message));
  }

  function save(files){
    const snapshot=structuredClone(meta);
    return saving=saving.then(()=>store.saveFiles(id,files)).then(()=>store.saveMeta(id,snapshot));
  }

  function finish(j,r){
    if(j.kind==="global"){
      Object.assign(meta,mergeBakes(meta,[{stages:j.stages,meta:r.meta}]));
      return save(r.files).then(()=>{if(j.before)return;deliverGlobal(j.stages);});
    }
    Object.assign(meta,mergeBakes(mergeSection(meta,j,r,count),[]));
    for(const s of r.failed??[])skipped.add(s+":"+j.k);
    return save(r.files);
  }

  function pump(){
    if(stopped)return;
    while(running.size<workers&&jobs.length){
      // In priority order; once an Overpass job has to wait for slots, no later one takes them before it.
      const free=budget-slots;let held=false,pick=null;
      for(const j of [...jobs].sort((a,b)=>priority(a)-priority(b))){
        const n=needs(j);
        if(n&&(held||n>free)){held=true;continue;}
        pick=j;break;
      }
      if(!pick)break;
      jobs.splice(jobs.indexOf(pick),1);running.add(pick);slots+=needs(pick);
      const say=p=>{if(!listener)onProgress(p);else if(p.warning)console.warn(p.text);},began=performance.now();
      baker.run({...job,meta:structuredClone(meta),stages:pick.stages,exact:true,section:pick.kind==="section"?pick.k:null,options:pick.options,proxy:store.proxy},say)
        .then(r=>{console.info(`Baked ${pick.stages.join(", ")}${pick.kind==="section"?" of section "+pick.k:""} in ${((performance.now()-began)/1000).toFixed(1)} s`);return finish(pick,r);})
        .catch(err=>{
          console.warn(`Baking ${pick.stages.join(", ")}${pick.kind==="section"?" of section "+pick.k:""} failed: ${err.message}`);
          if(pick.kind==="section")pick.stages.forEach(s=>skipped.add(s+":"+pick.k));
        })
        .finally(()=>{
          running.delete(pick);slots-=needs(pick);
          emitReady();pump();
          if(!jobs.length&&!running.size)baker.close?.();
        });
    }
  }

  const until=test=>new Promise(resolve=>{const check=()=>{if(test()||stopped)resolve();else waiting.push(check);};check();});

  // What has gone into the world so far, as the world loads it: {k, mode} with mode "all", or "ground" alone.
  const parts=()=>{
    const out=new Map();
    for(const {k,mode} of sent)out.set(k,mode==="things"?"all":out.get(k)??mode);
    return[...out].map(([k,mode])=>({k,mode}));
  };

  const stream={
    count,deps,ranges,starts,
    // The section under route distance d.
    sectionAt(d){let k=0;while(k+1<count&&starts[k+1]<=d)k++;return k;},
    focus(d){
      focusAt=stream.sectionAt(d);reorder(focusAt);
      pump();
    },
    // Resolves to the parts in (see `parts`) once the whole-course stages for the start and the sections around
    // route distance `at` are.
    async ready(at=0){
      stream.focus(at);
      const ahead=sectionOrder(focusAt,count,null,meta.closed).slice(0,START_SECTIONS);
      onProgress({stage:"sections",text:`Building the course around the start (${ahead.length} of ${count} sections)…`});
      emitReady();
      await until(()=>!jobs.some(j=>j.before)&&![...running].some(j=>j.before)&&ahead.every(k=>things.has(k)));
      await saving;
      return parts();
    },
    // Parts and whole-course stages from now on go to `part(data)` and `global(data)`, and those ready since the
    // world loaded its `sections` ({k, mode}) and `stages`.
    listen(l,{sections=[],stages=[]}={}){
      listener=l;
      const had=new Map(sections.map(({k,mode})=>[k,mode]));
      for(const {k,mode} of parts()){
        const before=had.get(k);
        if(before==="all")continue;
        if(before==="ground"){if(mode==="all")deliver(k,"things");continue;}
        if(mode==="all"){deliver(k,"ground");deliver(k,"things");}else deliver(k,mode);
      }
      for(const g of lateGlobals.splice(0))if(!g.every(s=>stages.includes(s)))deliverGlobal(g);
    },
    onStatus(cb){statusCb=cb;cb(status());},
    status,
    get emitted(){return[...things];},
    stop(){stopped=true;jobs=[];baker.close?.();for(const w of waiting.splice(0))w();}
  };
  emitReady();
  return stream;
}
