// Advances the ride by wall-clock time, in sub-steps of at most `maxStep` s, however often it is called and however
// long the last frame took. A gap over `maxGap` s (a sleeping laptop) is dropped rather than replayed.
export function createRideClock({now=()=>performance.now(),maxStep=0.1,maxGap=5}={}){
  let at=null;
  return{
    advance(step){
      const t=now();
      let left=at==null?0:(t-at)/1000;
      at=t;
      if(left>maxGap)left=0;
      while(left>1e-6){const h=Math.min(maxStep,left);step(h);left-=h;}
    },
    reset(){at=null;}
  };
}

// Calls `fn` every `ms` from a worker's timer: a hidden tab throttles the page's own timers (to once a minute after
// a few minutes) and stops requestAnimationFrame, a worker's timers keep their pace.
export function createTicker(fn,ms,{makeWorker=workerTimer}={}){
  try{
    const w=makeWorker(ms);
    w.onmessage=()=>fn();
    return{stop:()=>w.terminate()};
  }catch{
    const id=setInterval(fn,ms);
    return{stop:()=>clearInterval(id)};
  }
}

const workerTimer=ms=>{
  const url=URL.createObjectURL(new Blob([`setInterval(()=>postMessage(0),${ms});`],{type:"text/javascript"}));
  return new Worker(url);
};
