const DB="windward",STORE="courses";

function open(idb){
  return new Promise((resolve,reject)=>{
    const req=idb.open(DB,1);
    req.onupgradeneeded=()=>req.result.createObjectStore(STORE,{keyPath:"id"});
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
}

// Asks the browser, once, to keep this site's storage (the bakes here, the download cache) instead of clearing it
// when the disk runs low; Safari otherwise clears it after a week without a visit. Resolves to whether it will.
export function persistOnce(storage){
  let asked=null;
  return()=>asked??=Promise.resolve().then(()=>storage?.persist?.()??false).catch(()=>false);
}

// Per-browser fallback when no local app server is running (e.g. a static deploy). A course's record holds its GPX
// and meta; each baked file is a record of its own ("<id>\0<file>"), so saving a section's files never rewrites the
// rest of the bake (bakes from before kept their files inside the course record, which still count).
const FILE_SEP="\u0000";
export function idbStore({idb=globalThis.indexedDB,storage=globalThis.navigator?.storage,keyRange=globalThis.IDBKeyRange}={}){
  const persist=persistOnce(storage);
  async function run(mode,fn){
    const db=await open(idb);
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(STORE,mode),req=fn(tx.objectStore(STORE));
      tx.oncomplete=()=>{db.close();resolve(req?.result);};
      tx.onerror=tx.onabort=()=>{db.close();reject(tx.error);};
    });
  }
  const get=id=>run("readonly",s=>s.get(id));
  const put=rec=>{persist();return run("readwrite",s=>s.put(rec));};
  const blob=v=>v instanceof Blob?v:new Blob([v]);
  const putFiles=(id,files)=>{persist();return run("readwrite",s=>{for(const [f,v] of Object.entries(files))s.put({id:id+FILE_SEP+f,blob:blob(v)});});};
  const filesOf=async id=>Object.fromEntries((await run("readonly",s=>s.getAll(keyRange.bound(id+FILE_SEP,id+FILE_SEP+"￿")))).map(r=>[r.id.slice(id.length+1),r.blob]));
  return{
    name:"browser",proxy:null,
    available:async()=>!!idb,
    list:async()=>(await run("readonly",s=>s.getAll())).filter(r=>!r.id.includes(FILE_SEP)).map(({id,name})=>({id,name})),
    source:async id=>{const r=await get(id);return r?{name:r.name,gpx:r.gpx}:null;},
    saveSource:async(id,name,gpx)=>put({...await get(id),id,name,gpx}),
    baked:async id=>{
      const b=(await get(id))?.baked;
      if(!b)return null;
      const files={...b.files,...await filesOf(id),"meta.json":new Blob([JSON.stringify(b.meta)],{type:"application/json"})};
      const urls=new Map(),resolve=f=>{if(!urls.has(f)&&files[f])urls.set(f,URL.createObjectURL(files[f]));return urls.get(f);};
      return{meta:b.meta,files,resolve};
    },
    saveBaked:async(id,meta,files)=>{
      const {"meta.json":_,...rest}=files;
      await putFiles(id,rest);
      await put({...await get(id),id,baked:{meta,files:{}}});
    },
    saveFiles:(id,files)=>putFiles(id,files),
    saveMeta:async(id,meta)=>{
      const r=await get(id);
      await put({...r,baked:{meta,files:r.baked?.files??{}}});
    }
  };
}
