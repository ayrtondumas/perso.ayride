// The ride waits for the first pedal strokes, then pauses itself `pauseAfter` s after the pedals stop and picks up
// again `startAfter` s into pedalling. `step` returns "start", "pause" or "resume" when that happens.
export function createAutoPause({startAfter=0.5,pauseAfter=3}={}){
  let started=false,moving=false,on=0,off=0;
  const A={
    get started(){return started;},
    get moving(){return moving;},
    step(dt,pedalling){
      if(pedalling){on+=dt;off=0;}else{off+=dt;on=0;}
      if(!moving&&on>=startAfter){moving=true;const first=!started;started=true;return first?"start":"resume";}
      if(moving&&off>=pauseAfter){moving=false;return"pause";}
      return null;
    },
    // Back from a manual pause: moving again only once the pedals turn.
    hold(){moving=false;on=0;},
    reset(){started=false;moving=false;on=0;off=0;}
  };
  return A;
}

// Pedalling: cadence or power from the trainer while its data is fresh, else the demo or manual power.
export const isPedalling=({cadence,power,fresh,fallback})=>fresh?(cadence??0)>15||(power??0)>25:fallback>25;
