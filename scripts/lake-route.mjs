import fs from "node:fs/promises";
import path from "node:path";
import {decodeLakes} from "../src/scene/lakes.js";
import {shoreDistance,sampleBilinear,traceShore,landAtEnds,M_PER_DEG_LAT,M_PER_DEG_LON} from "../src/bake/terrain.js";
import {polylineLength} from "../src/bake/gpx.js";

// usage: node scripts/lake-route.mjs <baked course dir> <lat,lon start> <lat,lon end> <offset m> <landing m> <out.gpx> <name> <"A to B">
// Traces a water course along the shore of the biggest lake in a baked course: its OSM outline rasterised at CELL m,
// minus anything the course's 2 m terrain has above the water (piers and jetties the outline counts as lake).
const CELL=10,PAD=3000;
const [dir,startArg,endArg,offset,landing,out,name,desc]=process.argv.slice(2);
if(!desc){console.error("usage: node scripts/lake-route.mjs <course dir> <lat,lon> <lat,lon> <offset> <landing> <out.gpx> <name> <\"A to B\">");process.exit(1);}

const meta=JSON.parse(await fs.readFile(path.join(dir,"meta.json"),"utf8"));
const buf=await fs.readFile(path.join(dir,"lakes.f32"));
const lakes=decodeLakes(new Float32Array(buf.buffer,buf.byteOffset,buf.length/4));
const area=r=>Math.abs(r.reduce((a,p,i)=>{const q=r[(i+1)%r.length];return a+p[0]*q[1]-q[0]*p[1];},0)/2);
const lake=lakes.reduce((a,l)=>area(l.ring)>area(a.ring)?l:a);

// The 2 m terrain's tiles (heights relative to the course datum), or null without them.
async function detailTerrain(){
  if(!meta.detail?.available)return null;
  const {size:T,cell:dc,tiles}=meta.detail,n=Math.round(T/dc)+1,{offset:o,scale:sc}=meta.heightEncoding;
  const hb=await fs.readFile(path.join(dir,"detail-heights.u16")),dh=new Uint16Array(hb.buffer,hb.byteOffset,hb.length/2);
  const tile=new Map(tiles.map(([i,j],k)=>[i+","+j,k]));
  const at=(x,z)=>{
    const ti=Math.floor(x/T),tj=Math.floor(z/T),k=tile.get(ti+","+tj);
    return k==null?null:dh[k*n*n+Math.round((z-tj*T)/dc)*n+Math.round((x-ti*T)/dc)]*sc+o;
  };
  // The lake's own surface: the most common height across the tiles (half of them are open water).
  const counts=new Map();
  for(let q=0;q<dh.length;q+=97){const v=Math.round(dh[q]*sc+o);counts.set(v,(counts.get(v)||0)+1);}
  return{at,surface:[...counts].sort((a,b)=>b[1]-a[1])[0][0]};
}

const [lat0,lon0]=meta.center,kx=Math.cos(lat0*Math.PI/180)*M_PER_DEG_LON;
const toLocal=([lat,lon])=>[(lon-lon0)*kx,-(lat-lat0)*M_PER_DEG_LAT];
const toLatLon=([x,z])=>[lat0-z/M_PER_DEG_LAT,lon0+x/kx];
const [start,end]=[startArg,endArg].map(s=>toLocal(s.split(",").map(Number)));

// Water mask by scanline over the lake ring, then the shore distance field (water > 0).
const x0=Math.min(start[0],end[0])-PAD,z0=Math.min(start[1],end[1])-PAD;
const w=Math.ceil((Math.max(start[0],end[0])+PAD-x0)/CELL),h=Math.ceil((Math.max(start[1],end[1])+PAD-z0)/CELL);
const water=new Uint8Array(w*h),ring=lake.ring;
for(let j=0;j<h;j++){
  const z=z0+(j+0.5)*CELL,xs=[];
  for(let i=0;i<ring.length;i++){
    const [ax,az]=ring[i],[bx,bz]=ring[(i+1)%ring.length];
    if((az<=z)!==(bz<=z))xs.push(ax+(z-az)/(bz-az)*(bx-ax));
  }
  xs.sort((a,b)=>a-b);
  for(let k=0;k+1<xs.length;k+=2){
    const i0=Math.max(0,Math.ceil((xs[k]-x0)/CELL-0.5)),i1=Math.min(w-1,Math.floor((xs[k+1]-x0)/CELL-0.5));
    for(let i=i0;i<=i1;i++)water[j*w+i]=1;
  }
}
const terrain=await detailTerrain();
if(terrain){
  let piers=0;
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    if(!water[j*w+i])continue;
    const v=terrain.at(x0+(i+0.5)*CELL,z0+(j+0.5)*CELL);
    if(v!=null&&v>terrain.surface+0.3){water[j*w+i]=0;piers++;}
  }
  console.log(`terrain above the water: ${piers} cells left out of the lake`);
}
const sdf=shoreDistance(water,w,h,CELL);
const S=(x,z)=>sampleBilinear(sdf,w,h,(x-x0)/CELL,(z-z0)/CELL);
for(const [label,p] of [["start",start],["end",end]])if(S(...p)<=0)throw new Error(`The ${label} point is not on the lake.`);

const traced=traceShore(S,start,end,{offset:+offset,step:CELL,cell:CELL});
const line=landAtEnds(S,traced.filter((_,i)=>i%5===0||i===traced.length-1),{landing:+landing,cell:CELL});
const gaps=line.map(p=>S(...p));
console.log(`${lake.ring.length}-point shore, route ${(polylineLength(line)/1000).toFixed(1)} km, ${line.length} points, ${Math.min(...gaps).toFixed(0)}–${Math.max(...gaps).toFixed(0)} m from shore`);

const xml=`<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Ayride" xmlns="http://www.topografix.com/GPX/1/1">
<metadata><name>${name}</name><desc>${desc}</desc></metadata>
<trk><name>${name}</name><type>water</type><trkseg>
${line.map(toLatLon).map(([la,lo])=>`<trkpt lat="${la.toFixed(6)}" lon="${lo.toFixed(6)}"/>`).join("\n")}
</trkseg></trk>
</gpx>
`;
await fs.writeFile(out,xml);
console.log("→",out);
