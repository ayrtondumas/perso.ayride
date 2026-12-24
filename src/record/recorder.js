import {speedFromPower} from "../ride/physics.js";

export {speedFromPower};

// One record per wall-clock second, one lap per workout block. A pause leaves a gap in the timestamps (stopped
// time) without adding distance.
export function createRecorder({now=()=>Date.now()}={}){
  let startMs=null,lastSec=-1,distance=0,records=[],laps=[],latest={},paused=false;
  const R={
    get active(){return startMs!=null;},
    get paused(){return paused;},
    get records(){return records;},
    get laps(){return laps;},
    start(){
      startMs=now();lastSec=-1;distance=0;records=[];latest={};paused=false;
      laps=[{startIndex:0,label:null}];
    },
    sample(s){
      if(startMs==null||paused)return;
      latest={...latest,...s};
      const sec=Math.floor((now()-startMs)/1000);
      if(sec<=lastSec)return;
      const steps=lastSec<0?1:sec-lastSec;
      lastSec=sec;
      const speed=latest.speedKmh!=null?latest.speedKmh/3.6:speedFromPower(latest.power);
      distance+=speed*steps;
      records.push({
        timestamp:new Date(startMs+sec*1000),
        power:Math.max(0,Math.round(latest.power||0)),
        cadence:latest.cadence!=null?Math.round(latest.cadence):undefined,
        heartRate:latest.heartRate||undefined,
        lat:latest.lat,lon:latest.lon,altitude:latest.altitude,
        speed,distance
      });
    },
    lap(label){
      if(startMs==null||!records.length)return;
      laps.push({startIndex:records.length,label});
    },
    pause(){if(startMs!=null)paused=true;},
    resume(){
      if(!paused)return;
      paused=false;
      lastSec=Math.max(lastSec,Math.floor((now()-startMs)/1000)-1);
    },
    stop(){startMs=null;paused=false;}
  };
  return R;
}
