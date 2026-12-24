// Frame timing by section: lap(name) charges the time since start() or the previous lap to `name`, so a frame is
// cut into consecutive parts. Smoothed averages and slowly decaying peaks; every call is a no-op while off.
export function createPerf({now=()=>performance.now(),smooth=0.05}={}){
  const rows=new Map();
  let on=false,last=0;
  const charge=(name,ms)=>{
    const r=rows.get(name);
    if(!r){rows.set(name,{avg:ms,peak:ms});return;}
    r.avg+=(ms-r.avg)*smooth;r.peak=Math.max(ms,r.peak*(1-smooth));
  };
  return{
    get on(){return on;},
    set on(v){on=!!v;rows.clear();},
    start(){if(on)last=now();},
    lap(name){
      if(!on)return;
      const t=now();charge(name,t-last);last=t;
    },
    add(name,ms){if(on)charge(name,ms);},
    report(){return[...rows].map(([name,r])=>({name,avg:r.avg,peak:r.peak}));}
  };
}

// GPU time per pass from WebGL2 timer queries (EXT_disjoint_timer_query_webgl2), read back a few frames later.
// null where the browser doesn't expose them.
export function createGpuTimer(gl,{onTime}){
  const ext=gl.getExtension("EXT_disjoint_timer_query_webgl2");
  if(!ext)return null;
  const pending=[],free=[];
  let open=null;
  return{
    begin(name){
      if(open)return;
      const q=free.pop()??gl.createQuery();
      gl.beginQuery(ext.TIME_ELAPSED_EXT,q);open={name,q};
    },
    end(){
      if(!open)return;
      gl.endQuery(ext.TIME_ELAPSED_EXT);pending.push(open);open=null;
    },
    poll(){
      const lost=gl.getParameter(ext.GPU_DISJOINT_EXT);
      while(pending.length&&gl.getQueryParameter(pending[0].q,gl.QUERY_RESULT_AVAILABLE)){
        const {name,q}=pending.shift();
        if(!lost)onTime(name,gl.getQueryParameter(q,gl.QUERY_RESULT)/1e6);
        free.push(q);
      }
    }
  };
}

// Wall-clock laps of a one-off sequence (building a course): lap(name) charges the time since the previous lap.
export function createStopwatch(now=()=>performance.now()){
  const laps=[];
  let last=now();
  return{
    laps,
    lap(name){const t=now();laps.push({name,ms:t-last});last=t;},
    total:()=>laps.reduce((a,l)=>a+l.ms,0)
  };
}
