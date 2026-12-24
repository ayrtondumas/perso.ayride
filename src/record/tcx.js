const NS="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2";
const AX="http://www.garmin.com/xmlschemas/ActivityExtension/v2";
const XSI="http://www.w3.org/2001/XMLSchema-instance";
const SCHEMAS=NS+" http://www.garmin.com/xmlschemas/TrainingCenterDatabasev2.xsd";

const iso=d=>d.toISOString().replace(/\.\d{3}Z$/,"Z");
const esc=s=>String(s).replace(/[<>&"]/g,c=>({"<":"&lt;",">":"&gt;","&":"&amp;",'"':"&quot;"}[c]));
const avg=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:0;
const bpm=v=>Math.round(Math.min(255,Math.max(1,v)));

function trackpoint(r){
  const x=["<Trackpoint>","<Time>"+iso(r.timestamp)+"</Time>"];
  if(r.lat!=null&&r.lon!=null)x.push("<Position><LatitudeDegrees>"+r.lat.toFixed(7)+"</LatitudeDegrees><LongitudeDegrees>"+r.lon.toFixed(7)+"</LongitudeDegrees></Position>");
  if(r.altitude!=null)x.push("<AltitudeMeters>"+r.altitude.toFixed(1)+"</AltitudeMeters>");
  x.push("<DistanceMeters>"+r.distance.toFixed(1)+"</DistanceMeters>");
  if(r.heartRate)x.push("<HeartRateBpm><Value>"+bpm(r.heartRate)+"</Value></HeartRateBpm>");
  if(r.cadence!=null)x.push("<Cadence>"+Math.min(254,Math.round(r.cadence))+"</Cadence>");
  x.push("<Extensions><ns3:TPX><ns3:Speed>"+r.speed.toFixed(2)+"</ns3:Speed><ns3:Watts>"+Math.round(r.power)+"</ns3:Watts></ns3:TPX></Extensions>","</Trackpoint>");
  return x.join("");
}

function lap(recs,startDistance){
  const first=recs[0],last=recs[recs.length-1];
  const seconds=(last.timestamp-first.timestamp)/1000+1;
  const p=recs.map(r=>r.power),hr=recs.map(r=>r.heartRate).filter(Boolean),cad=recs.map(r=>r.cadence).filter(c=>c!=null);
  const kj=p.reduce((a,w)=>a+w,0)/1000;
  const x=['<Lap StartTime="'+iso(first.timestamp)+'">',
    "<TotalTimeSeconds>"+seconds.toFixed(0)+"</TotalTimeSeconds>",
    "<DistanceMeters>"+(last.distance-startDistance).toFixed(1)+"</DistanceMeters>",
    "<MaximumSpeed>"+Math.max(...recs.map(r=>r.speed)).toFixed(2)+"</MaximumSpeed>",
    "<Calories>"+Math.round(kj)+"</Calories>"];
  if(hr.length)x.push("<AverageHeartRateBpm><Value>"+bpm(avg(hr))+"</Value></AverageHeartRateBpm>","<MaximumHeartRateBpm><Value>"+bpm(Math.max(...hr))+"</Value></MaximumHeartRateBpm>");
  x.push("<Intensity>Active</Intensity>");
  if(cad.length)x.push("<Cadence>"+Math.min(254,Math.round(avg(cad)))+"</Cadence>");
  x.push("<TriggerMethod>Manual</TriggerMethod>","<Track>",...recs.map(trackpoint),"</Track>",
    "<Extensions><ns3:LX><ns3:AvgSpeed>"+avg(recs.map(r=>r.speed)).toFixed(2)+"</ns3:AvgSpeed><ns3:AvgWatts>"+Math.round(avg(p))+"</ns3:AvgWatts><ns3:MaxWatts>"+Math.max(...p)+"</ns3:MaxWatts></ns3:LX></Extensions>",
    "</Lap>");
  return x.join("\n");
}

// Garmin Training Center v2 with the ActivityExtension for power and speed; one lap per workout block.
export function encodeTcx({records,laps=[{startIndex:0}]},{notes="",product="Ayride"}={}){
  if(!records.length)throw new Error("Nothing recorded yet.");
  const spans=laps.map((l,i)=>records.slice(l.startIndex,i+1<laps.length?laps[i+1].startIndex:records.length)).filter(s=>s.length);
  let dist=0;
  const lapXml=spans.map(s=>{const x=lap(s,dist);dist=s[s.length-1].distance;return x;});
  return['<?xml version="1.0" encoding="UTF-8"?>',
    '<TrainingCenterDatabase xmlns="'+NS+'" xmlns:ns3="'+AX+'" xmlns:xsi="'+XSI+'" xsi:schemaLocation="'+SCHEMAS+'">',
    "<Activities>",'<Activity Sport="Biking">',"<Id>"+iso(records[0].timestamp)+"</Id>",
    ...lapXml,
    ...(notes?["<Notes>"+esc(notes)+"</Notes>"]:[]),
    '<Creator xsi:type="Device_t"><Name>'+esc(product)+"</Name><UnitId>0</UnitId><ProductID>0</ProductID><Version><VersionMajor>0</VersionMajor><VersionMinor>1</VersionMinor></Version></Creator>",
    "</Activity>","</Activities>","</TrainingCenterDatabase>",""].join("\n");
}
