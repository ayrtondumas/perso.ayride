import {bakeCourse} from "../bake/course.js";
import {browserDeps} from "./browser-deps.js";

// Lives across jobs: the fetchers (and the GeoTIFF headers they read) and the elevation of the course being baked
// are made once, not for every section.
let dem=null,deps=null;
const cachedDem=(id,fetch)=>{if(dem?.id!==id)dem={id,heights:fetch()};return dem.heights;};
const say=p=>self.postMessage({type:"progress",...p});

self.onmessage=async({data})=>{
  try{
    const {proxy,options,...job}=data;
    if(deps?.proxy!==proxy)deps={proxy,...browserDeps(say,proxy),cachedDem};
    const {meta,files,parts,failed}=await bakeCourse(job,deps,options);
    const transfer=Object.values(files).filter(f=>f instanceof ArrayBuffer);
    self.postMessage({type:"done",meta,files,parts,failed},transfer);
  }catch(err){
    self.postMessage({type:"error",message:err.message||String(err)});
  }
};
