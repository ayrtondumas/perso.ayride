// Courses kept on disk by the local app server (`scripts/course-server.mjs`), shared by every browser.
export function remoteStore({base="/api",fetchImpl=(...a)=>fetch(...a)}={}){
  const url=(id,f)=>`${base}/courses/${encodeURIComponent(id)}/${f}`;
  const json=async u=>{const r=await fetchImpl(u);return r.ok?r.json():null;};
  const put=async(u,body)=>{const r=await fetchImpl(u,{method:"PUT",body});if(!r.ok)throw new Error("Couldn’t save "+u+" (HTTP "+r.status+").");};
  let up=null;
  return{
    name:"app",proxy:base+"/fetch",
    available:()=>up??=fetchImpl(base+"/health").then(r=>r.ok,()=>false),
    list:async()=>(await json(base+"/courses"))||[],
    source:async id=>{
      const info=await json(url(id,"course.json"));
      if(!info)return null;
      const r=await fetchImpl(url(id,"source.gpx"));
      return r.ok?{name:info.name,gpx:await r.text()}:null;
    },
    saveSource:async(id,name,gpx)=>{
      await put(url(id,"source.gpx"),gpx);
      await put(url(id,"course.json"),JSON.stringify({id,name}));
    },
    baked:async id=>{
      const meta=await json(url(id,"meta.json"));
      return meta?{meta,resolve:f=>url(id,f)}:null;
    },
    // meta.json goes last, so a half-written course never looks complete.
    saveBaked:async(id,meta,files)=>{
      for(const [f,blob] of Object.entries(files))if(f!=="meta.json")await put(url(id,f),blob);
      await put(url(id,"meta.json"),JSON.stringify(meta));
    },
    saveFiles:async(id,files)=>{for(const [f,blob] of Object.entries(files))await put(url(id,f),blob);},
    saveMeta:(id,meta)=>put(url(id,"meta.json"),JSON.stringify(meta))
  };
}
