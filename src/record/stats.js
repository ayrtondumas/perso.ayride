const avg=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:0;

// Summary of one-second records: moving time leaves out pauses, normalized power is the 4th-power mean of the 30 s
// rolling average, climbing counts rises past a 2 m dead band so altitude noise adds nothing.
export function rideStats(records){
  if(!records.length)return null;
  const p=records.map(r=>r.power),hr=records.map(r=>r.heartRate).filter(Boolean),cad=records.map(r=>r.cadence).filter(c=>c>0);
  let moving=1;
  for(let i=1;i<records.length;i++)moving+=Math.min(1,(records[i].timestamp-records[i-1].timestamp)/1000);
  const roll=[];let sum=0;
  p.forEach((w,i)=>{sum+=w;if(i>=30)sum-=p[i-30];if(i>=29)roll.push(sum/30);});
  const np=roll.length?Math.pow(avg(roll.map(v=>v**4)),0.25):avg(p);
  let gain=0,ref=null;
  for(const r of records){
    if(r.altitude==null)continue;
    if(ref==null||r.altitude<ref-2)ref=r.altitude;
    else if(r.altitude>ref+2){gain+=r.altitude-ref;ref=r.altitude;}
  }
  return{
    seconds:moving,distance:records[records.length-1].distance,gain:records.some(r=>r.altitude!=null)?gain:null,
    avgPower:avg(p),maxPower:Math.max(...p),np,kj:p.reduce((a,w)=>a+w,0)/1000,
    avgHr:hr.length?avg(hr):null,maxHr:hr.length?Math.max(...hr):null,avgCadence:cad.length?avg(cad):null
  };
}
