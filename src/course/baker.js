// Bake jobs run in up to `size` long-lived workers (each keeps its course's elevation between jobs); a job waits for
// a free one. `run(job, onProgress)` resolves to {meta, files, parts, failed}; `close()` ends the workers.
export function workerBaker(size=4,spawn=()=>new Worker(new URL("./bake-worker.js",import.meta.url),{type:"module"})){
  const idle=[],busy=new Set(),queue=[];
  const take=()=>new Promise(resolve=>{
    if(idle.length)return resolve(idle.pop());
    if(idle.length+busy.size<size){const w=spawn();return resolve(w);}
    queue.push(resolve);
  });
  const give=w=>{busy.delete(w);const next=queue.shift();if(next){busy.add(w);next(w);}else idle.push(w);};
  return{
    async run(job,onProgress=()=>{}){
      const w=await take();busy.add(w);
      return new Promise((resolve,reject)=>{
        w.onmessage=({data})=>{
          if(data.type==="progress"){onProgress(data);return;}
          give(w);
          if(data.type==="error"){reject(new Error(data.message));return;}
          const files=Object.fromEntries(Object.entries(data.files).map(([k,v])=>[k,v instanceof Blob?v:new Blob([v])]));
          resolve({meta:data.meta,files,parts:data.parts??{},failed:data.failed??[]});
        };
        w.onerror=e=>{busy.delete(w);w.terminate();reject(new Error(e.message||"The course bake crashed."));};
        w.postMessage(job);
      });
    },
    close(){for(const w of [...idle,...busy])w.terminate();idle.length=0;busy.clear();queue.length=0;}
  };
}
