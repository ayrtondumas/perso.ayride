import {Encoder,Profile} from "@garmin/fitsdk";

const M=Profile.MesgNum;
const SEMICIRCLES=2**31/180;
const avg=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:0;

function summary(recs){
  const first=recs[0],last=recs[recs.length-1];
  const elapsed=(last.timestamp-first.timestamp)/1000+1;
  const p=recs.map(r=>r.power),cad=recs.map(r=>r.cadence).filter(c=>c!=null);
  const hr=recs.map(r=>r.heartRate).filter(h=>h!=null);
  return{
    startTime:first.timestamp,timestamp:last.timestamp,
    totalElapsedTime:elapsed,totalTimerTime:elapsed,
    totalDistance:last.distance,
    avgPower:Math.round(avg(p)),maxPower:Math.max(...p),
    ...(cad.length?{avgCadence:Math.round(avg(cad)),maxCadence:Math.max(...cad)}:{}),
    ...(hr.length?{avgHeartRate:Math.round(avg(hr)),maxHeartRate:Math.max(...hr)}:{}),
    avgSpeed:avg(recs.map(r=>r.speed)),maxSpeed:Math.max(...recs.map(r=>r.speed))
  };
}

export function encodeActivity({records,laps=[{startIndex:0}]},{product="Ayride",version=0.1}={}){
  if(!records.length)throw new Error("Nothing recorded yet.");
  const e=new Encoder();
  const start=records[0].timestamp,end=records[records.length-1].timestamp;
  e.onMesg(M.FILE_ID,{type:"activity",manufacturer:"development",product:1,timeCreated:start,serialNumber:0x57d});
  e.onMesg(M.DEVICE_INFO,{timestamp:start,deviceIndex:"creator",manufacturer:"development",product:1,productName:product,softwareVersion:version});
  e.onMesg(M.EVENT,{timestamp:start,event:"timer",eventType:"start"});
  records.forEach(r=>{
    const m={timestamp:r.timestamp,power:r.power,speed:r.speed,distance:r.distance};
    if(r.cadence!=null)m.cadence=r.cadence;
    if(r.heartRate!=null)m.heartRate=r.heartRate;
    if(r.lat!=null&&r.lon!=null){m.positionLat=Math.round(r.lat*SEMICIRCLES);m.positionLong=Math.round(r.lon*SEMICIRCLES);}
    if(r.altitude!=null)m.enhancedAltitude=m.altitude=r.altitude;
    e.onMesg(M.RECORD,m);
  });
  e.onMesg(M.EVENT,{timestamp:end,event:"timer",eventType:"stopAll"});
  const spans=laps.map((l,i)=>records.slice(l.startIndex,i+1<laps.length?laps[i+1].startIndex:records.length)).filter(s=>s.length);
  let prevDist=0;
  spans.forEach((s,i)=>{
    const sm=summary(s);
    const lapDist=s[s.length-1].distance-prevDist;prevDist=s[s.length-1].distance;
    e.onMesg(M.LAP,{...sm,totalDistance:lapDist,messageIndex:i,event:"lap",eventType:"stop",sport:"cycling",subSport:"virtualActivity"});
  });
  const all=summary(records);
  e.onMesg(M.SESSION,{...all,messageIndex:0,event:"session",eventType:"stop",sport:"cycling",subSport:"virtualActivity",firstLapIndex:0,numLaps:spans.length});
  e.onMesg(M.ACTIVITY,{timestamp:end,numSessions:1,totalTimerTime:all.totalTimerTime,type:"manual",event:"activity",eventType:"stop"});
  return e.close();
}
