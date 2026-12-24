import {asset,FRESH} from "../asset.js";

// Courses baked ahead and published with the site (`scripts/deploy-pages.mjs`), shared by every visitor. Read-only:
// whatever a visitor bakes goes to the next store (this browser).
export function staticStore({base=asset("baked/"),fetchImpl=(...a)=>fetch(...a)}={}){
  const dir=id=>base+id.replace(":","-")+"/";
  let ids=null;
  const published=()=>ids??=fetchImpl(base+"index.json",FRESH).then(r=>r.ok?r.json():[]).then(l=>Array.isArray(l)?l:[],()=>[]);
  return{
    name:"site",proxy:null,readonly:true,
    available:async()=>(await published()).length>0,
    list:async()=>[],
    source:async()=>null,
    baked:async id=>{
      if(!(await published()).includes(id))return null;
      const r=await fetchImpl(dir(id)+"meta.json",FRESH);
      return r.ok?{meta:await r.json(),resolve:f=>dir(id)+f}:null;
    }
  };
}
