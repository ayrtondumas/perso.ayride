import {parseGpx,trackSummary} from "../bake/gpx.js";
import {COURSE_BAKE_VERSION,UPGRADABLE_FROM,upgradeCourseMeta,missingStages} from "../bake/course.js";
import {loadRegion,loadPart,loadGlobal} from "../scene/terrain.js";
import {createStream,WORKERS} from "./stream.js";
import {workerBaker} from "./baker.js";
import {remoteStore} from "./remote-store.js";
import {idbStore} from "./store.js";
import {staticStore} from "./static-store.js";
import {asset,FRESH} from "../asset.js";

export const COURSE_PREFIX="course:";
export const isCourse=id=>!!id&&id.startsWith(COURSE_PREFIX);

const slug=s=>s.normalize("NFD").replace(/[̀-ͯ]/g,"").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"")||"course";
const shortHash=text=>{let h=2166136261;for(let i=0;i<text.length;i++){h^=text.charCodeAt(i);h=Math.imul(h,16777619);}return(h>>>0).toString(36);};

const defaultStores=()=>[remoteStore(),staticStore(),idbStore()];

async function activeStores(stores){
  const ok=await Promise.all(stores.map(s=>s.available().catch(()=>false)));
  return stores.filter((_,i)=>ok[i]);
}

async function builtinCourses(fetchImpl=fetch){
  try{return(await(await fetchImpl(asset("courses/index.json"),FRESH)).json()).map(c=>({...c,id:COURSE_PREFIX+c.id}));}
  catch{return[];}
}

export async function availableCourses({stores=defaultStores(),fetchImpl}={}){
  const list=new Map((await builtinCourses(fetchImpl)).map(c=>[c.id,{id:c.id,name:c.name,...(c.water?{water:true}:{})}]));
  for(const s of await activeStores(stores)){
    const saved=await s.list().catch(()=>[]);
    saved.forEach(c=>{if(!list.has(c.id))list.set(c.id,{id:c.id,name:c.name});});
  }
  return[...list.values()];
}

// Length, climbing, outline and profile of a course, from its GPX (see trackSummary).
export async function courseSummary(id,{parser,stores=defaultStores(),fetchImpl=(...a)=>fetch(...a)}){
  const src=await findSource(id,await activeStores(stores),fetchImpl);
  return trackSummary(parseGpx(src.gpx,parser).points);
}

export async function importGpx(text,parser,{stores=defaultStores()}={}){
  const {name}=parseGpx(text,parser);
  const id=COURSE_PREFIX+slug(name)+"-"+shortHash(text);
  const primary=(await activeStores(stores)).find(s=>!s.readonly);
  if(!primary)throw new Error("No place to store the course.");
  await primary.saveSource(id,name,text);
  return id;
}

async function upgrade(id,store,b,active,parser,fetchImpl){
  try{
    const meta=upgradeCourseMeta(b.meta,parseGpx((await findSource(id,active,fetchImpl)).gpx,parser).points);
    if(!meta)return b;
    await store.saveMeta(id,meta);
    return{...b,meta,files:b.files&&{...b.files,"meta.json":new Blob([JSON.stringify(meta)],{type:"application/json"})}};
  }catch{return b;}
}

async function findSource(id,stores,fetchImpl){
  for(const s of stores){const src=await s.source(id).catch(()=>null);if(src)return src;}
  const builtin=(await builtinCourses(fetchImpl)).find(c=>c.id===id);
  if(!builtin)throw new Error("No course “"+id.slice(COURSE_PREFIX.length)+"”.");
  const res=await fetchImpl(asset("courses/")+encodeURIComponent(builtin.file),FRESH);
  if(!res.ok)throw new Error("Couldn’t read "+builtin.file+".");
  return{name:builtin.name,gpx:await res.text(),builtin:true};
}

// Every GPX gets every bake stage it lacks the first time it is opened: an existing bake (app disk first, then this
// browser, which is copied to the app) only bakes what it is missing; a GPX never baked gets the base (terrain and
// road) first. A bake published with the site is only used complete: it can't take new stages, so a stale one is
// baked again here. The ride starts once the whole-course stages and the sections around route distance `at` are
// in; the rest is baked while riding: the returned region then has a `stream` (see createStream) for it.
export async function loadCourse(id,{parser,onProgress=()=>{},rebake=false,at=0,stores=defaultStores(),baker=null,load=loadRegion,loadSection=loadPart,loadStages=loadGlobal,fetchImpl=(...a)=>fetch(...a)}){
  const active=await activeStores(stores),primary=active.find(s=>!s.readonly);
  if(!primary)throw new Error("No place to store the course.");
  let found=null;
  if(!rebake)for(const s of active){
    let b=await s.baked(id).catch(()=>null);
    if(b?.meta.bakeVersion===UPGRADABLE_FROM)b=await upgrade(id,s,b,active,parser,fetchImpl);
    if(b?.meta.bakeVersion!==COURSE_BAKE_VERSION||missingStages(b.meta).includes("base"))continue;
    if(s.readonly&&missingStages(b.meta).length)continue;
    const src=await s.source(id).catch(()=>null);
    if(s!==primary&&b.files){
      try{
        if(src)await primary.saveSource(id,src.name,src.gpx);
        await primary.saveBaked(id,b.meta,b.files);
        b=await primary.baked(id);
      }catch{}
    }
    found={store:s===primary||!b.files?s:primary,b};
    break;
  }
  if(found&&!missingStages(found.b.meta).length)return load(id,{resolve:found.b.resolve});
  const source=await findSource(id,active,fetchImpl);
  const {points,water,start,end}=parseGpx(source.gpx,parser);
  const job={id,name:source.name,points,water,start,end};
  baker??=workerBaker(WORKERS);
  if(!found){
    onProgress({stage:"terrain",text:"Building the terrain and the road…"});
    const r=await baker.run({...job,meta:null,stages:["base"],exact:true,proxy:primary.proxy},onProgress);
    if(!source.builtin)await primary.saveSource(id,source.name,source.gpx);
    await primary.saveBaked(id,r.meta,{...r.files,"meta.json":new Blob([JSON.stringify(r.meta)],{type:"application/json"})});
    found={store:primary,b:await primary.baked(id)};
  }
  const {store}=found;
  const stream=createStream({id,job,meta:structuredClone(found.b.meta),store,baker,onProgress,loadSection,loadGlobal:loadStages});
  const sections=await stream.ready(at);
  onProgress({stage:"save",text:"Loading the course…"});
  const region=await load(id,{resolve:(await store.baked(id)).resolve,sections});
  return{...region,stream};
}
