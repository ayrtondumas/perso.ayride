import fs from "node:fs/promises";
import {toLv95} from "../src/bake/lv95.js";
import {resample,polylineLength} from "../src/bake/gpx.js";

// usage: node scripts/rail-route.mjs <OSM route relation id | saved Overpass .json> <out.gpx> <name> <"A to B">
// A course along a Swiss railway: the relation's track ways chained in order, every STEP m, at the swissALTI3D
// height (swisstopo profile service); tunnels and bridges run straight between their portals and abutments, as the
// train does, and the profile is smoothed like a railway's grade (at most MAX_GRADE).
const STEP=10,CHUNK=400,MEDIAN=10,SMOOTH=5,SPAN=10,MAX_GRADE=0.075;
const OVERPASS=["https://overpass.osm.ch/api/interpreter","https://overpass-api.de/api/interpreter","https://overpass.openstreetmap.fr/api/interpreter"];
const PROFILE="https://api3.geo.admin.ch/rest/services/profile.json",HEADERS={"user-agent":"Ayride-bake/0.1 (personal cycling trainer)",accept:"application/json"};
const [rel,out,name,desc]=process.argv.slice(2);
if(!desc){console.error("usage: node scripts/rail-route.mjs <relation id> <out.gpx> <name> <\"A to B\">");process.exit(1);}

async function overpass(query){
  for(const url of OVERPASS){
    const r=await fetch(url,{method:"POST",headers:HEADERS,body:new URLSearchParams({data:query})}).catch(()=>null);
    if(r?.ok&&r.headers.get("content-type")?.includes("json"))return r.json();
  }
  throw new Error("Overpass unavailable");
}

// The saved answer of that same query (relation(<id>);out body;way(r);out tags geom;) works too, for when Overpass is busy.
const data=rel.endsWith(".json")?JSON.parse(await fs.readFile(rel,"utf8")):await overpass(`[out:json][timeout:120];relation(${rel});out body;way(r);out tags geom;`);
const relation=data.elements.find(e=>e.type==="relation");
const ways=new Map(data.elements.filter(e=>e.type==="way").map(w=>[w.id,w]));
const track=relation.members.filter(m=>m.type==="way"&&!m.role).map(m=>ways.get(m.ref)).filter(Boolean);
const structure=t=>(t.tunnel&&t.tunnel!=="no")||(t.bridge&&t.bridge!=="no")||t.covered==="yes";

// Each way turned to start where the last one ended (the first one towards the second).
const same=(a,b)=>Math.hypot((a.lat-b.lat)*111000,(a.lon-b.lon)*76000)<5;
const chained=[];
track.forEach((w,i)=>{
  let g=w.geometry.slice();
  if(i===0){
    const next=track[1].geometry,end=g[g.length-1];
    if(!same(end,next[0])&&!same(end,next[next.length-1]))g.reverse();
  }else{
    const last=chained[chained.length-1].p;
    if(!same(g[0],last)&&same(g[g.length-1],last))g.reverse();
    else if(!same(g[0],last))console.warn(`gap before way ${w.id}`);
  }
  const s=structure(w.tags||{});
  g.forEach((p,k)=>{if(k||!chained.length)chained.push({p,s});});
});

// Local metres around the start (exact both ways, so the course stays on OSM's track), resampled:
// [x, z, in a structure (1/0)]. LV95 (approximate to a metre) only places the height queries.
const lat0=chained[0].p.lat,lon0=chained[0].p.lon,kx=111320*Math.cos(lat0*Math.PI/180),kz=110540;
const line=resample(chained.map(({p,s})=>[(p.lon-lon0)*kx,(p.lat-lat0)*kz,s?1:0]),STEP).map(([x,z,s])=>[x,z,s>0.5?1:0]);
const latLon=([x,z])=>[lat0+z/kz,lon0+x/kx];

async function heights(points){
  const out=[];
  for(let i=0;i<points.length;i+=CHUNK){
    const part=points.slice(i,i+CHUNK).map(p=>toLv95(...latLon(p)).map(v=>Math.round(v*100)/100));
    const body=new URLSearchParams({geom:JSON.stringify({type:"LineString",coordinates:part}),sr:"2056",distinct_points:"true",nb_points:String(part.length)});
    const r=await fetch(PROFILE,{method:"POST",headers:{...HEADERS,"content-type":"application/x-www-form-urlencoded"},body:body.toString()});
    if(!r.ok)throw new Error(`profile ${r.status}`);
    const got=await r.json(),at=new Map(got.map(q=>[q.easting.toFixed(1)+","+q.northing.toFixed(1),q.alts.DTM2??q.alts.COMB]));
    part.forEach(([e,n])=>out.push(at.get(e.toFixed(1)+","+n.toFixed(1))??null));
    process.stdout.write(`\rheights ${Math.min(points.length,i+CHUNK)}/${points.length}`);
  }
  console.log();
  return out;
}

const h=await heights(line);
for(let i=0;i<h.length;i++)if(h[i]==null||line[i][2]){
  let j=i;while(j<h.length&&(h[j]==null||line[j][2]))j++;
  const a=i>0?h[i-1]:h[j],b=j<h.length?h[j]:a;
  for(let k=i;k<j;k++)h[k]=a+(b-a)*(k-i+1)/(j-i+1);
  i=j;
}
// The 2 m terrain dips into cuttings and rises over the roads the line passes under: a running median over
// ±MEDIAN points drops those short spikes, then a mean over ±SMOOTH evens out the grade.
const around=(a,i,r)=>a.slice(Math.max(0,i-r),Math.min(a.length,i+r+1));
const med=h.map((_,i)=>{const w=around(h,i,MEDIAN).sort((p,q)=>p-q);return w[w.length>>1];});
// Embankments and viaducts the terrain doesn't show (and the OSM ways don't tag) still read too steep: a span
// steeper than MAX_GRADE over SPAN points becomes a straight grade, widened until it is gentle enough.
for(let i=0;i+SPAN<med.length;i++){
  if(Math.abs(med[i+SPAN]-med[i])<=MAX_GRADE*SPAN*STEP)continue;
  let a=Math.max(0,i-SPAN),b=Math.min(med.length-1,i+2*SPAN);
  while(Math.abs(med[b]-med[a])>MAX_GRADE*(b-a)*STEP&&(a>0||b<med.length-1)){a=Math.max(0,a-SPAN);b=Math.min(med.length-1,b+SPAN);}
  for(let k=a+1;k<b;k++)med[k]=med[a]+(med[b]-med[a])*(k-a)/(b-a);
  i=Math.max(i,b-SPAN-1);
}
const ele=med.map((_,i)=>{const w=around(med,i,SMOOTH);return w.reduce((p,q)=>p+q,0)/w.length;});

const pts=line.map((p,i)=>{const [lat,lon]=latLon(p);return`<trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"><ele>${ele[i].toFixed(1)}</ele></trkpt>`;});
const esc=s=>s.replace(/&/g,"&amp;").replace(/</g,"&lt;");
await fs.writeFile(out,`<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Ayride" xmlns="http://www.topografix.com/GPX/1/1">
<metadata><name>${esc(name)}</name><desc>${esc(desc)}</desc></metadata>
<trk><name>${esc(name)}</name><trkseg>
${pts.join("\n")}
</trkseg></trk>
</gpx>
`);
let climb=0;for(let i=1;i<ele.length;i++)climb+=Math.max(0,ele[i]-ele[i-1]);
console.log(`${out}: ${(polylineLength(line.map(([x,z])=>[x,z]))/1000).toFixed(1)} km, ${track.length} ways, ${line.filter(p=>p[2]).length*STEP} m in tunnels/on bridges, +${Math.round(climb)} m, ${Math.round(Math.min(...ele))}–${Math.round(Math.max(...ele))} m`);
