import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {PNG} from "pngjs";
import jpeg from "jpeg-js";
import {bake} from "../src/bake/terrain.js";
import {bakeImagery,IMAGERY_SOURCES} from "../src/bake/imagery.js";
import {OVERPASS_URLS,cellQuery,parseElements,prepareBuildings,encodeBuildings,scatterTrees,rng} from "../src/bake/osm.js";
import {segmentIndex} from "../src/bake/gpx.js";

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const CACHE=path.join(ROOT,".cache");
const UA="Ayride-bake/0.1 (personal cycling trainer)";
const OSM_CREDIT="Buildings & trees © OpenStreetMap contributors (ODbL)";
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const decodePng=buf=>PNG.sync.read(buf);
const decodeJpeg=buf=>jpeg.decode(buf,{useTArray:true,formatAsRGBA:false});
const encodeJpeg=(img,quality)=>jpeg.encode(img,quality).data;

async function cached(file,fetcher){
  try{return await fs.readFile(file);}catch{}
  const buf=await fetcher();
  if(buf){await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,buf);}
  return buf;
}

async function get(url,opts={},tries=4){
  for(let i=0;i<tries;i++){
    try{
      const res=await fetch(url,{...opts,headers:{"User-Agent":UA,...opts.headers}});
      if(res.ok)return Buffer.from(await res.arrayBuffer());
      if(res.status===404)return null;
      if(i===tries-1)throw new Error(`${url}: HTTP ${res.status}`);
    }catch(err){if(i===tries-1)throw err;}
    await sleep(1500*(i+1));
  }
}

const terrainTile=(z,x,y)=>cached(path.join(CACHE,"terrarium",`${z}-${x}-${y}.png`),
  ()=>get(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`));

function imageryTile(order){
  return async(z,x,y)=>{
    for(const source of order){
      const buf=await cached(path.join(CACHE,"imagery",source,`${z}-${x}-${y}.jpg`),()=>get(IMAGERY_SOURCES[source].url(z,x,y)));
      if(buf&&buf.length>1200)return{buffer:buf,source};
    }
    return null;
  };
}

async function overpass(bbox){
  const key=bbox.map(v=>v.toFixed(4)).join("_");
  const buf=await cached(path.join(CACHE,"osm",key+".json"),async()=>{
    const body=new URLSearchParams({data:cellQuery(bbox)});
    for(const url of OVERPASS_URLS){
      try{return await get(url,{method:"POST",body},3);}catch(err){console.warn("  overpass",url,err.message);}
    }
    throw new Error("All Overpass servers failed for "+key);
  });
  return JSON.parse(buf.toString("utf8")).elements;
}

const args=process.argv.slice(2),id=args.find(a=>!a.startsWith("--"));
const skip=new Set(args.filter(a=>a.startsWith("--skip-")).map(a=>a.slice(7)));
if(!id){console.error("usage: npm run bake:terrain <region-id> [--skip-imagery] [--skip-osm]");process.exit(1);}
const region=JSON.parse(await fs.readFile(path.join(ROOT,"regions",id+".json"),"utf8"));
const out=path.join(ROOT,"public","terrain",id);
await fs.mkdir(out,{recursive:true});

const {meta,height,shore,proj,sample}=await bake(region,{fetchTile:terrainTile,decodeImage:decodePng});
await fs.writeFile(path.join(out,"height.u16"),Buffer.from(height.buffer));
await fs.writeFile(path.join(out,"shore.i16"),Buffer.from(shore.buffer));
console.log(`terrain: ${meta.width}×${meta.height} @ ${meta.metersPerPixel} m, relief ${meta.minHeight.toFixed(0)}…${meta.maxHeight.toFixed(0)} m`);

const [ex,ez]=meta.extent,route=meta.route;
const corridorRect=pad=>{
  const xs=route.map(p=>p[0]),zs=route.map(p=>p[1]);
  return[Math.max(-ex/2,Math.min(...xs)-pad),Math.max(-ez/2,Math.min(...zs)-pad),Math.min(ex/2,Math.max(...xs)+pad),Math.min(ez/2,Math.max(...zs)+pad)];
};
const credits=new Set([region.attribution]);
let previous={};
try{previous=JSON.parse(await fs.readFile(path.join(out,"meta.json"),"utf8"));}catch{}
const keepPrevious=key=>{
  if(!previous[key])return;
  meta[key]=previous[key];
  (previous.credits?.[key]||[]).forEach(c=>credits.add(c));
};
meta.credits={};

if(region.imagery&&!skip.has("imagery")){
  const im=region.imagery,fetchTile=imageryTile(im.sources||["swissimage","s2cloudless"]);
  meta.imagery={};
  for(const [name,cfg,rect] of [["overview",im.overview,[-ex/2,-ez/2,ex/2,ez/2]],["detail",im.detail,corridorRect(im.detail?.corridor??2000)]]){
    if(!cfg)continue;
    const t0=Date.now();
    const r=await bakeImagery({proj,rect,zoom:cfg.zoom,metersPerPixel:cfg.metersPerPixel,fetchTile,decodeImage:decodeJpeg,encodeJpeg});
    const file=`imagery-${name}.jpg`;
    await fs.writeFile(path.join(out,file),r.jpeg);
    meta.imagery[name]={file,rect:r.rect.map(v=>Math.round(v*10)/10),width:r.width,height:r.height};
    r.sources.forEach(s=>credits.add(IMAGERY_SOURCES[s].credit));
    meta.credits.imagery=[...new Set([...(meta.credits.imagery||[]),...r.sources.map(s=>IMAGERY_SOURCES[s].credit)])];
    console.log(`imagery ${name}: ${r.width}×${r.height} from ${r.sources.join("+")} (${((Date.now()-t0)/1000).toFixed(0)} s, ${(r.jpeg.length/1e6).toFixed(1)} MB)`);
  }
}else keepPrevious("imagery");

if(region.osm&&!skip.has("osm")){
  const o=region.osm,rect=corridorRect(o.corridor??2000);
  const [north,west]=proj.toLatLon(rect[0],rect[1]),[south,east]=proj.toLatLon(rect[2],rect[3]);
  const step=o.cellDegrees??0.05,elements=[];
  const cellsOn=(a,b)=>Array.from({length:Math.floor(b/step)-Math.floor(a/step)+1},(_,i)=>Math.round((Math.floor(a/step)+i)*step*1e4)/1e4);
  for(const s of cellsOn(south,north))for(const w of cellsOn(west,east)){
    const cell=[s,w,Math.round((s+step)*1e4)/1e4,Math.round((w+step)*1e4)/1e4];
    const t0=Date.now(),els=await overpass(cell);
    elements.push(...els);
    console.log(`  osm cell ${cell.map(v=>v.toFixed(3)).join(",")}: ${els.length} elements (${((Date.now()-t0)/1000).toFixed(0)} s)`);
  }
  const parsed=parseElements(elements,(lat,lon)=>proj.toLocal(lat,lon));
  const corridor=o.corridor??2000;
  const onRoute=segmentIndex(route,500);
  const keep=p=>sample(p[0],p[1])>0.5&&onRoute.distance(p,corridor)<=corridor;
  const rnd=rng(7);
  const buildings=prepareBuildings(parsed.buildings,{keep,rnd});
  const trees=scatterTrees(parsed,{rnd,keep,density:o.treeDensity??0.007,cap:o.maxTrees??40000,
    conifer:(x,z)=>{const alt=sample(x,z)+meta.waterLevel;return alt<700?0.25:alt<1000?0.55:0.85;}});
  await fs.writeFile(path.join(out,"buildings.f32"),Buffer.from(encodeBuildings(buildings).buffer));
  await fs.writeFile(path.join(out,"trees.f32"),Buffer.from(trees.buffer));
  meta.osm={buildings:buildings.length,trees:trees.length/4};
  credits.add(OSM_CREDIT);
  meta.credits.osm=[OSM_CREDIT];
  console.log(`osm: ${buildings.length} buildings, ${trees.length/4} trees (from ${parsed.buildings.length} footprints, ${parsed.forests.length} forests)`);
}else{
  keepPrevious("osm");
  if(meta.osm){credits.add(OSM_CREDIT);meta.credits.osm=[OSM_CREDIT];}
}

meta.attribution=[...credits].join(" · ");
await fs.writeFile(path.join(out,"meta.json"),JSON.stringify(meta,null,2));

const indexFile=path.join(ROOT,"public","terrain","index.json");
let index=[];
try{index=JSON.parse(await fs.readFile(indexFile,"utf8"));}catch{}
index=[...index.filter(r=>r.id!==id),{id,name:meta.name}].sort((a,b)=>a.name.localeCompare(b.name));
await fs.writeFile(indexFile,JSON.stringify(index,null,2)+"\n");
console.log("→ "+path.relative(ROOT,out));
