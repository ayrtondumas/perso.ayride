import {sampleDem,encodeHeights,sampleBilinear,projector,HEIGHT_ENCODING} from "./terrain.js";
import {bakeImagery,IMAGERY_SOURCES} from "./imagery.js";
import {cellQuery,parseElements,prepareBuildings,encodeBuildings,pointInPolygon,rng,TREE} from "./osm.js";
import {bboxOf,resample,smooth,smoothLine,isClosed,polylineLength,segmentIndex,carveRoad,routeChunks,firstLap} from "./gpx.js";

export {routeChunks};
import {toLv95,inSwitzerland} from "./lv95.js";
import {SWISSTOPO_CREDIT} from "./swiss.js";
import {bakeDetailTerrain,bakeSwissBuildings} from "./swiss-stages.js";
import {bakeVhmTrees,bakeVhmCanopy,VHM_CREDIT} from "./trees-vhm.js";
import {bakeLandcover} from "./landcover.js";
import {bakeHorizon} from "./horizon.js";
import {bakeDams} from "./dams.js";
import {bakeStreets} from "./streets.js";
import {bakeRails} from "./rails.js";
import {overpassAlong,limited,OVERPASS_SLOTS} from "./grid.js";
import {bakeSection,routeSections,SECTION_LENGTH,TILE_CLAIM} from "./sections.js";

export const COURSE_BAKE_VERSION=4;
// Bakes from this version only miss the GPX profile, which upgradeCourseMeta adds without a rebake.
export const UPGRADABLE_FROM=3;
export const TERRAIN_CREDIT="Terrain: Mapzen Terrain Tiles on AWS Open Data · EU-DEM © Copernicus, SRTM (NASA), GMTED2010 & ETOPO1 (NOAA)";
export const OSM_CREDIT="Buildings & trees © OpenStreetMap contributors (ODbL)";

export const COURSE_DEFAULTS={
  margin:6000,zoom:13,metersPerPixel:20,step:10,
  imagery:{sources:["swissimage","s2cloudless"],overview:{zoom:13,metersPerPixel:20},detail:{zoom:15,metersPerPixel:3,corridor:2000}},
  osm:{corridor:800,roadClear:7,treeRadius:600,treesPerMeter:12,maxTrees:90000}
};

// A course on the water sits a little off the shore, so everything along it reaches further inland.
export const WATER_OPTIONS={detail:{corridor:600},buildings3d:{corridor:700},trees:{corridor:450},landcover:{corridor:600},streets:{corridor:600},rails:{corridor:800}};

function rectAround(line,pad,extent){
  const xs=line.map(p=>p[0]),zs=line.map(p=>p[1]);
  return[Math.max(-extent[0]/2,Math.min(...xs)-pad),Math.max(-extent[1]/2,Math.min(...zs)-pad),Math.min(extent[0]/2,Math.max(...xs)+pad),Math.min(extent[1]/2,Math.max(...zs)+pad)];
}


function polygonIndex(rings,cell=500){
  const grid=new Map(),key=(i,j)=>i+","+j;
  rings.forEach((ring,r)=>{
    let x0=Infinity,z0=Infinity,x1=-Infinity,z1=-Infinity;
    ring.forEach(([x,z])=>{x0=Math.min(x0,x);x1=Math.max(x1,x);z0=Math.min(z0,z);z1=Math.max(z1,z);});
    for(let i=Math.floor(x0/cell);i<=Math.floor(x1/cell);i++)for(let j=Math.floor(z0/cell);j<=Math.floor(z1/cell);j++){
      const k=key(i,j);if(!grid.has(k))grid.set(k,[]);grid.get(k).push(r);
    }
  });
  return p=>(grid.get(key(Math.floor(p[0]/cell),Math.floor(p[1]/cell)))||[]).some(r=>pointInPolygon(p,rings[r]));
}

// Candidates along the road (its segments `from`..`to`), denser close to it, kept where they land inside a forest or
// park; mapped single trees are kept where `owns(p, radius)` (a section's own, see bake/sections.js).
export function scatterAlongRoute(line,{forests,parks,trees},{rnd,radius,perMeter,clear,cap,inBounds,conifer,from=0,to=line.length-1,owns=null}){
  const inForest=polygonIndex(forests),inPark=polygonIndex(parks),index=segmentIndex(line,100),pts=[];
  const add=([x,z],h)=>pts.push([x,z,h,rnd()<conifer(x,z)?TREE.CONIFER:TREE.BROADLEAF]);
  const ok=p=>inBounds(p)&&index.distance(p,clear)>=clear;
  for(let s=from;s<to;s++){
    const [ax,az]=line[s],[bx,bz]=line[s+1],len=Math.hypot(bx-ax,bz-az);
    if(len<1e-6)continue;
    const tx=(bx-ax)/len,tz=(bz-az)/len;
    let n=len*perMeter+rnd();
    for(;n>=1;n--){
      const u=rnd(),off=(rnd()<0.5?-1:1)*radius*u*u,along=rnd()*len;
      const p=[ax+tx*along-tz*off,az+tz*along+tx*off];
      if(!ok(p))continue;
      if(inForest(p))add(p,12+rnd()*14);
      else if(rnd()<0.12&&inPark(p))add(p,8+rnd()*8);
    }
  }
  const near=owns??(p=>index.distance(p,radius)<=radius);
  trees.filter(p=>ok(p)&&near(p,radius)).forEach(([x,z,kind=TREE.UNKNOWN])=>pts.push([x,z,7+rnd()*8,kind]));
  for(let i=pts.length-1;i>0;i--){const j=Math.floor(rnd()*(i+1));[pts[i],pts[j]]=[pts[j],pts[i]];}
  const kept=pts.slice(0,cap),f=new Float32Array(kept.length*4);
  kept.forEach((p,i)=>f.set(p,i*4));
  return f;
}

// The ridden line (resampled, lightly smoothed) and the GPX elevation at each of its points, or null without one.
export function trackLine(points,proj,step){
  const res=resample(points.map(([lat,lon,ele])=>[...proj.toLocal(lat,lon),ele??NaN]),step);
  const line=smoothLine(res,2).map(([x,z])=>[Math.round(x*10)/10,Math.round(z*10)/10]);
  const ele=res.map(p=>p[2]);
  return{line,ele:ele.every(Number.isFinite)?smooth(ele,Math.max(2,Math.round(40/step)),3):null};
}

const relative=(profile,datum)=>profile.map(v=>Math.round((v-datum)*10)/10);

// Adds the GPX elevation profile to a bake made before it existed; null if the GPX no longer matches the route.
export function upgradeCourseMeta(meta,track,options={}){
  const o={...COURSE_DEFAULTS,...options},{points}=firstLap(track);
  const {line,ele}=trackLine(points,projector(bboxOf(points,o.margin)),o.step);
  if(line.length!==meta.route.length)return null;
  return{...meta,bakeVersion:COURSE_BAKE_VERSION,profile:ele?relative(ele,meta.waterLevel):null,profileSource:ele?"gpx":"terrain"};
}

// Courses whose terrain dips below this (m) look for the sea.
const COAST_BELOW=10;
export const STAGES={base:1,imagery:1,horizon:1,osm:3,detail:2,buildings3d:1,trees:3,canopy:2,landcover:8,dams:1,streets:4,rails:1};

// Stage versions a bake has; bakes from before per-stage versions had base, imagery and OSM.
export function stagesOf(meta){
  if(meta?.stages)return meta.stages;
  return meta?.bakeVersion===COURSE_BAKE_VERSION?{base:1,imagery:1,osm:1}:{};
}
export const missingStages=meta=>Object.keys(STAGES).filter(s=>(stagesOf(meta)[s]??0)<STAGES[s]);

// The meta keys each stage writes, so stages baked apart (in separate workers) can be merged back into one meta.
export const STAGE_META={imagery:["imagery"],horizon:["horizon"],osm:["osm"],detail:["detail"],buildings3d:["buildings3d"],trees:["treesVhm"],
  canopy:["canopy"],landcover:["landcover"],dams:["dams"],streets:["streets"],rails:["rails"]};
// Stages that hug the route are baked section by section (bake/sections.js), the sections around the rider first;
// each section's part of a stage goes in meta.parts[stage].done[k] and its files are named by sectionFile.
export const SECTIONED=["osm","detail","landcover","buildings3d","trees","streets","rails"];
// Section stages baked side by side, one worker each: the CPU-heavy ones apart, land cover after the detail tiles it
// paints, the Overpass slots shared out so the whole bake stays within the servers' limits.
export const SECTION_GROUPS=[
  {stages:["detail","landcover"],options:{overpassSlots:{global:1,swiss:1}}},
  {stages:["trees"]},
  {stages:["buildings3d"]},
  {stages:["osm","streets","rails"],options:{overpassSlots:{global:1,swiss:2}}}
];
// Whole-course stages after the base: the imagery and the horizon before the ride starts, the rest while riding.
export const GLOBAL_GROUPS=[
  {stages:["imagery","horizon"],before:true},
  {stages:["canopy"]},
  {stages:["dams"],options:{overpassSlots:{global:1,swiss:1}}}
];
// The Swiss stages, which outside Switzerland are done at once with nothing to bake.
export const SWISS_STAGES=["detail","buildings3d","trees","canopy"];
export const SWISS_KEYS={detail:"detail",buildings3d:"buildings3d",trees:"treesVhm",canopy:"canopy"};

const attributionOf=credits=>[...new Set([...Object.keys(STAGES),...Object.keys(credits)].flatMap(k=>credits[k]??[]))].join(" · ");

// One meta from stages baked apart on top of `base`: each part brings its stages' keys, versions and credits.
export function mergeBakes(base,parts){
  const meta={...base,stages:{...base.stages},credits:{...base.credits}};
  for(const {stages,meta:m} of parts)for(const s of stages){
    for(const k of STAGE_META[s]??[])if(k in m)meta[k]=m[k];else delete meta[k];
    if(m.stages?.[s]!=null)meta.stages[s]=m.stages[s];
    if(m.credits?.[s])meta.credits[s]=m.credits[s];
  }
  meta.attribution=attributionOf(meta.credits);
  return meta;
}

const creditsOf=meta=>meta?.credits&&!Array.isArray(meta.credits.imagery)?{...meta.credits}:meta?.attribution?{legacy:meta.attribution.split(" · ")}:{};

// Turns a GPX track into a ridable course, stage by stage: terrain + road (base) first, then every other stage at
// once (land cover after the detail tiles it paints). With `meta` from an earlier bake only the listed `stages` run;
// their files are returned; with `exact`, only those (the base alone, or a group of stages).
// With `section` (k, see bake/sections.js) the sectioned stages bake only that section of the route: their results
// come back in `parts` (stage → that section's meta) with files named for the section, and `failed` lists the stages
// that could not be baked this time.
// A multi-lap track is baked as its first lap (firstLap), which the ride loops.
export async function bakeCourse({id,name,points:track,meta:prev=null,stages,exact=false,water=prev?.water??false,start,end,section=null},deps,options={}){
  const {points,laps}=firstLap(track);
  const {fetchDem,decodePng,imageryTile,decodeJpeg,encodeJpeg,overpass,onProgress=()=>{}}=deps;
  const o={...COURSE_DEFAULTS,...(water?WATER_OPTIONS:{}),...options};
  let run=new Set((prev||exact)&&stages?stages:Object.keys(STAGES));
  if(run.has("base")&&!exact)run=new Set(Object.keys(STAGES));
  if(run.has("detail"))run.add("landcover");
  const bbox=bboxOf(points,o.margin),cell=o.metersPerPixel,files={},parts={},failed=[];
  let dem=null;
  const sampled=()=>(onProgress({stage:"terrain",text:"Fetching elevation…"}),sampleDem(bbox,{zoom:o.zoom,cell,fetchTile:fetchDem,decodeImage:decodePng}));
  const getDem=()=>dem??=deps.cachedDem?deps.cachedDem(id,sampled):sampled();
  const proj=projector(bbox),{line,ele}=trackLine(points,proj,o.step);
  const meta=prev&&!run.has("base")?{...prev,stages:{...stagesOf(prev)}}:{id,name,ground:true,bakeVersion:COURSE_BAKE_VERSION,stages:{}};
  const credits=run.has("base")?{}:creditsOf(prev);
  const sec=section==null?bakeSection(line):bakeSection(line,routeSections(line,prev?.sectionLength??SECTION_LENGTH),section);
  // A whole bake writes each stage's meta key and version; a section bake its part of the stage.
  const keep=(stage,key,value)=>{if(sec.whole||!SECTIONED.includes(stage))meta[key]=value;else parts[stage]=value;};
  const done=(stage,list=[])=>{if(sec.whole||!SECTIONED.includes(stage))meta.stages[stage]=STAGES[stage];credits[stage]=list;};
  const fail=(stage,text)=>{failed.push(stage);onProgress({stage,text,warning:true});};
  const swiss=inSwitzerland(toLv95(proj.lat0,proj.lon0)),slots=o.overpassSlots??OVERPASS_SLOTS;
  const overpassHere=overpass&&limited(q=>overpass(q,{swiss}),swiss?slots.swiss:slots.global);

  if(run.has("base")){
    const {w,h,extent,heights}=await getDem();
    const local=points.map(([lat,lon])=>proj.toLocal(lat,lon));
    const at=([x,z])=>sampleBilinear(heights,w,h,(x+extent[0]/2)/cell+0.5,(z+extent[1]/2)/cell+0.5);
    // On the water the route sits flat on the lake (the terrain's level under it), with no road carved in.
    const lake=water&&[...line.map(at)].sort((a,b)=>a-b)[line.length>>1];
    const profile=water?line.map(()=>lake):ele||smooth(line.map(at),Math.max(2,Math.round(40/o.step)),3);
    const carved=heights.slice();
    if(!water)carveRoad(carved,{w,h,cell,extent},line,profile);
    let lowest=Infinity;for(let i=0;i<carved.length;i++)lowest=Math.min(lowest,carved[i]);
    const datum=Math.floor(lowest)-20;
    const {height,minHeight,maxHeight}=encodeHeights(carved,datum);
    files["height.u16"]=height.buffer;
    Object.assign(meta,{
      width:w,height:h,metersPerPixel:cell,extent,center:[proj.lat0,proj.lon0],
      waterLevel:datum,heightEncoding:HEIGHT_ENCODING,minHeight,maxHeight,
      route:line,closed:laps>1||isClosed(local),laps,length:Math.round(polylineLength(line)),
      profile:relative(profile,datum),profileSource:water?"water":ele?"gpx":"terrain",
      start:start||name,end:end||"the finish",swellScale:water?0.7:0,windDir:[0.8,-0.6],
      ...(water?{water:true}:{})
    });
    done("base",[TERRAIN_CREDIT]);
  }
  const {extent,waterLevel:datum}=meta;

  const imagery=async()=>{
    if(!run.has("imagery"))return;
    const im=o.imagery;
    if(im){
      const fetchTile=imageryTile(im.sources),used=new Set();
      meta.imagery={};
      for(const [key,cfg,rect] of [["overview",im.overview,[-extent[0]/2,-extent[1]/2,extent[0]/2,extent[1]/2]],["detail",im.detail,rectAround(line,im.detail.corridor,extent)]]){
        onProgress({stage:"imagery",text:"Fetching "+(key==="overview"?"overview":"close-up")+" imagery…"});
        try{
          const r=await bakeImagery({proj,rect,zoom:cfg.zoom,metersPerPixel:cfg.metersPerPixel,fetchTile,decodeImage:decodeJpeg,encodeJpeg});
          if(!r.sources.length)continue;
          const file=`imagery-${key}.jpg`;
          files[file]=r.jpeg;
          meta.imagery[key]={file,rect:r.rect.map(v=>Math.round(v*10)/10),width:r.width,height:r.height,sources:r.sources};
          r.sources.forEach(s=>used.add(IMAGERY_SOURCES[s].credit));
        }catch(err){onProgress({stage:"imagery",text:"Imagery failed: "+err.message,warning:true});}
      }
      if(!meta.imagery.overview)delete meta.imagery;
      done("imagery",[...used]);
    }else done("imagery");
  };

  const horizon=async()=>{
    if(!run.has("horizon"))return;
    if(o.horizon===null)done("horizon");
    else try{
      const r=await bakeHorizon({proj,extent,datum},{...deps,onProgress},o.horizon||{});
      Object.assign(files,r.files);
      meta.horizon=r.meta;
      done("horizon",[TERRAIN_CREDIT,...r.credits]);
    }catch(err){fail("horizon","horizon failed: "+err.message);}
  };

  const osm=async()=>{
    if(!run.has("osm"))return;
    const s=o.osm;
    if(s){
      const {elements,cells,failed:lost,error}=await overpassAlong({proj,line:sec.sub},s.corridor,cellQuery,{overpass:overpassHere},
        (i,n)=>onProgress({stage:"osm",text:`Fetching buildings and forests (${i}/${n})…`,frac:i/n}));
      if(lost)onProgress({stage:"osm",text:`OSM failed in ${lost} of ${cells} cells: ${error.message}`,warning:true});
      if(lost&&!sec.whole){failed.push("osm");return;}
      if(lost<cells){
        onProgress({stage:"osm",text:"Placing buildings and trees…"});
        const {w,h,heights}=await getDem();
        const at=([x,z])=>sampleBilinear(heights,w,h,(x+extent[0]/2)/cell+0.5,(z+extent[1]/2)/cell+0.5);
        const parsed=parseElements(elements,(lat,lon)=>proj.toLocal(lat,lon));
        const index=segmentIndex(line,100),rnd=rng(11+sec.k*7919);
        const inBounds=([x,z])=>Math.abs(x)<extent[0]/2&&Math.abs(z)<extent[1]/2;
        const keepIt=p=>inBounds(p)&&sec.owns(p,s.corridor)&&index.distance(p,s.roadClear)>=s.roadClear;
        const buildings=prepareBuildings(parsed.buildings,{keep:keepIt,rnd});
        const conifer=(x,z)=>{const alt=at([x,z]);return alt<700?0.25:alt<1000?0.55:0.85;};
        const [from,to]=sec.range;
        const trees=scatterAlongRoute(line,parsed,{rnd,radius:s.treeRadius,perMeter:s.treesPerMeter,clear:s.roadClear,cap:Math.ceil(s.maxTrees*sec.share),inBounds,conifer,
          from,to,owns:sec.whole?null:sec.owns});
        files[sec.file("buildings.f32")]=encodeBuildings(buildings).buffer;
        files[sec.file("trees.f32")]=trees.buffer;
        keep("osm","osm",{buildings:buildings.length,trees:trees.length/4,partial:lost>0});
        if(!lost)done("osm",[OSM_CREDIT]);
        else credits.osm=[OSM_CREDIT];
      }
    }else{keep("osm","osm",{buildings:0,trees:0});done("osm");}
  };

  const swissStage=async([stage,bake,key,credit])=>{
    if(!run.has(stage))return;
    if(!swiss||o[stage]===null){keep(stage,key,{available:false});done(stage);return;}
    try{
      const r=await bake({proj,line,datum,extent,sec},{...deps,onProgress},o[stage]||{});
      if(r){Object.assign(files,r.files);keep(stage,key,{available:true,...r.meta});done(stage,[credit]);}
      else{keep(stage,key,{available:false});done(stage);}
    }catch(err){fail(stage,`${stage} failed: ${err.message}`);}
  };
  const [detail,...swissRest]=[["detail",bakeDetailTerrain,"detail",SWISSTOPO_CREDIT],["buildings3d",bakeSwissBuildings,"buildings3d",SWISSTOPO_CREDIT],["trees",bakeVhmTrees,"treesVhm",VHM_CREDIT],["canopy",bakeVhmCanopy,"canopy",VHM_CREDIT]];

  // This section's detail tiles: just baked, or from an earlier bake (a section's part, or the whole course's tiles
  // of which the section claims some).
  const detailTiles=()=>{
    const d=run.has("detail")?(sec.whole?meta.detail:parts.detail):prev?.parts?.detail?.done?.[sec.k]??prev?.detail;
    if(!d?.available)return null;
    if(sec.whole||prev?.parts?.detail||run.has("detail"))return d;
    const tiles=d.tiles.filter(([i,j])=>sec.owns([(i+0.5)*d.size,(j+0.5)*d.size],TILE_CLAIM));
    return{...d,tiles};
  };

  const landcover=async()=>{
    if(!run.has("landcover"))return;
    if(o.landcover===null||!overpass){keep("landcover","landcover",{available:false});done("landcover");}
    else try{
      const {w,h,heights}=await getDem();
      const H=(x,z)=>sampleBilinear(heights,w,h,(x+extent[0]/2)/cell+0.5,(z+extent[1]/2)/cell+0.5);
      const slopeAt=(x,z)=>[(H(x+20,z)-H(x-20,z))/40,(H(x,z+20)-H(x,z-20))/40];
      let low=Infinity;for(let i=0;i<heights.length;i++)if(heights[i]<low)low=heights[i];
      const r=await bakeLandcover({proj,line,sec,detail:detailTiles(),slopeAt,heightAt:H,extent,coast:low<COAST_BELOW&&sec.k===0},{...deps,onProgress,overpass:overpassHere},o.landcover||{});
      Object.assign(files,r.files);
      keep("landcover","landcover",{available:true,...r.meta});
      done("landcover",[OSM_CREDIT]);
    }catch(err){fail("landcover",`landcover failed: ${err.message}`);}
  };

  const dams=async()=>{
    if(!run.has("dams"))return;
    if(o.dams===null||!overpass)done("dams");
    else try{
      const r=await bakeDams({proj,line},{...deps,onProgress,overpass:overpassHere},o.dams||{});
      Object.assign(files,r.files);
      meta.dams=r.meta;
      done("dams",[OSM_CREDIT]);
    }catch(err){fail("dams",`dams failed: ${err.message}`);}
  };

  const osmLayer=(stage,bake)=>async()=>{
    if(!run.has(stage))return;
    if(o[stage]===null||!overpass){keep(stage,stage,{count:0});done(stage);}
    else try{
      const r=await bake({proj,line,sec},{...deps,onProgress,overpass:overpassHere},o[stage]||{});
      Object.assign(files,r.files);
      keep(stage,stage,r.meta);
      done(stage,[OSM_CREDIT]);
    }catch(err){fail(stage,`${stage} failed: ${err.message}`);}
  };

  await Promise.all([imagery(),horizon(),osm(),swissStage(detail).then(landcover),...swissRest.map(swissStage),dams(),osmLayer("streets",bakeStreets)(),osmLayer("rails",bakeRails)()]);
  meta.credits=credits;
  meta.attribution=attributionOf(credits);
  onProgress({stage:"done",text:"Course ready."});
  return{meta,files,parts,failed};
}
