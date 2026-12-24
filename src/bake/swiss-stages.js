import {altiTiles,altiSampler,lv95Of,buildingsFromB3dm,tilesetContents,BUILDINGS_TILESET} from "./swiss.js";
import {encodeHeights} from "./terrain.js";
import {bakeImagery,pool} from "./imagery.js";
import {segmentIndex,smooth,carveRoad} from "./gpx.js";
import {weldBuilding,encodeBuildings3d} from "../scene/buildings3d-format.js";
import {STAC_CELL,cellBbox} from "./grid.js";
import {bakeSection,TILE_CLAIM} from "./sections.js";

export const DETAIL_DEFAULTS={size:400,cell:2,corridor:250,imagery:{zoom:17,metersPerPixel:0.8,quality:82,road:{reach:40,zoom:18,metersPerPixel:0.4}}};
export const BUILDINGS3D_DEFAULTS={corridor:350,roadClear:3.5,concurrency:8};

const RAD=Math.PI/180;
const hash=s=>{let h=2166136261;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619);}return(h>>>0)/4294967296;};

// The fixed STAC grid cells (grid.js) the local rects touch, as WGS84 bboxes.
function stacCells(proj,rects){
  const [dLat,dLon]=STAC_CELL,cells=new Map();
  for(const [x0,z0,x1,z1] of rects){
    let south=Infinity,north=-Infinity,west=Infinity,east=-Infinity;
    for(const [x,z] of [[x0,z0],[x1,z0],[x0,z1],[x1,z1]]){
      const [lat,lon]=proj.toLatLon(x,z);
      south=Math.min(south,lat);north=Math.max(north,lat);west=Math.min(west,lon);east=Math.max(east,lon);
    }
    for(let i=Math.floor(south/dLat);i<=Math.floor(north/dLat);i++)for(let j=Math.floor(west/dLon);j<=Math.floor(east/dLon);j++)cells.set(i+","+j,[i,j]);
  }
  return[...cells.values()].map(c=>{const [s,w,n,e]=cellBbox(c,STAC_CELL);return{south:s,west:w,north:n,east:e};});
}

// Square tiles (local metres) whose centre lies within `corridor` + half a diagonal of the route.
export function corridorTiles(line,{size,corridor}){
  const index=segmentIndex(line,200),reach=corridor+size*Math.SQRT1_2,keys=new Map();
  const mark=(x,z)=>{
    for(let i=Math.floor((x-reach)/size);i<=Math.floor((x+reach)/size);i++)
      for(let j=Math.floor((z-reach)/size);j<=Math.floor((z+reach)/size);j++)keys.set(i+","+j,[i,j]);
  };
  for(let k=0;k<line.length-1;k++){
    const [ax,az]=line[k],[bx,bz]=line[k+1],steps=Math.max(1,Math.ceil(Math.hypot(bx-ax,bz-az)/(size/2)));
    for(let s=0;s<steps;s++)mark(ax+(bx-ax)*s/steps,az+(bz-az)*s/steps);
  }
  mark(...line[line.length-1]);
  return[...keys.values()].filter(([i,j])=>index.distance([(i+0.5)*size,(j+0.5)*size],reach)<=reach).sort((a,b)=>a[1]-b[1]||a[0]-b[0]);
}

// Whether the route passes within `reach` of the tile's square (checked on a coarse grid of points).
function tileTouches(index,i,j,T,reach){
  for(let a=0;a<=8;a++)for(let b=0;b<=8;b++)if(index.distance([(i+a/8)*T,(j+b/8)*T],reach)<=reach)return true;
  return false;
}

// 2 m swissALTI3D tiles along the route (road lightly carved in) plus 0.8 m SWISSIMAGE for each: those of section
// `sec` (bake/sections.js: the tiles it claims), files named for it.
export async function bakeDetailTerrain({proj,line,datum,sec=bakeSection(line)},deps,options={}){
  const o={...DETAIL_DEFAULTS,...options},{size:T,cell}=o,n=T/cell+1,lv=lv95Of(proj);
  const say=(text,frac)=>deps.onProgress?.({stage:"detail",text,frac});
  const candidates=corridorTiles(line,o).filter(([i,j])=>sec.owns([(i+0.5)*T,(j+0.5)*T],TILE_CLAIM));
  if(!candidates.length)return{meta:{size:T,cell,tiles:[],imagery:[]},files:{}};
  say("Finding swissALTI3D elevation tiles…");
  const avail=new Map();
  for(const bbox of stacCells(proj,candidates.map(([i,j])=>[i*T,j*T,(i+1)*T,(j+1)*T])))
    for(const [k,t] of await altiTiles(bbox,deps.fetchJson))if(!avail.has(k)||avail.get(k).year<t.year)avail.set(k,t);
  if(!avail.size)return sec.whole?null:{meta:{size:T,cell,tiles:[],imagery:[]},files:{}};
  const need=new Set();
  for(const [i,j] of candidates){
    const c=[[i*T,j*T],[(i+1)*T,j*T],[i*T,(j+1)*T],[(i+1)*T,(j+1)*T]].map(([x,z])=>lv(x,z));
    const es=c.map(p=>p[0]),ns=c.map(p=>p[1]);
    for(let e=Math.floor((Math.min(...es)-4)/1000);e<=Math.floor((Math.max(...es)+4)/1000);e++)
      for(let k=Math.floor((Math.min(...ns)-4)/1000);k<=Math.floor((Math.max(...ns)+4)/1000);k++)if(avail.has(e+"-"+k))need.add(e+"-"+k);
  }
  const loaded=new Map();let done=0;
  await pool([...need],6,async key=>{
    const t=avail.get(key),img=await deps.decodeTiff(await deps.fetchBinary(t.href));
    loaded.set(key,{e:t.e,n:t.n,width:img.width,data:img.data});
    say(`Fetching swissALTI3D (${++done}/${need.size})…`,done/need.size);
  });
  const sample=altiSampler(loaded),at=(x,z)=>{const [e,nn]=lv(x,z);return sample(e,nn);};
  const tiles=[],grids=[];
  for(const [i,j] of candidates){
    const g=new Float32Array(n*n);let ok=true;
    for(let r=0;r<n&&ok;r++)for(let c=0;c<n;c++){const v=at(i*T+c*cell,j*T+r*cell);if(!Number.isFinite(v)){ok=false;break;}g[r*n+c]=v;}
    if(ok){tiles.push([i,j]);grids.push(g);}
  }
  if(!tiles.length)return sec.whole?null:{meta:{size:T,cell,tiles:[],imagery:[]},files:{}};
  const profile=smooth(line.map(([x,z])=>at(x,z)).map((v,k,a)=>Number.isFinite(v)?v:a[Math.max(0,k-1)]),2,2);
  const index=segmentIndex(line,50);
  const heights=new Uint16Array(tiles.length*n*n);
  tiles.forEach(([i,j],k)=>{
    carveRoad(grids[k],{w:n,h:n,cell,origin:[i*T,j*T]},line,profile,{half:4.5,blend:8,index});
    heights.set(encodeHeights(grids[k],datum).height,k*n*n);
  });
  const files={[sec.file("detail-heights.u16")]:heights.buffer},imagery=[];
  if(o.imagery){
    const fetchTile=deps.imageryTile(["swissimage"]),im=o.imagery,road=im.road;
    let got=0;
    await pool(tiles.map((t,k)=>k),o.imageryConcurrency??4,async k=>{
      const [i,j]=tiles[k];
      const onRoad=road&&tileTouches(index,i,j,T,road.reach);
      const cfg=onRoad?road:im;
      const r=await bakeImagery({proj,rect:[i*T,j*T,(i+1)*T,(j+1)*T],zoom:cfg.zoom,metersPerPixel:cfg.metersPerPixel,quality:im.quality,fetchTile,decodeImage:deps.decodeJpeg,encodeJpeg:deps.encodeJpeg});
      imagery[k]=r.sources.length?(onRoad?2:1):0;
      if(r.sources.length)files[sec.file(`detail-${k}.jpg`)]=r.jpeg;
      say(`Fetching close-up SWISSIMAGE (${++got}/${tiles.length})…`,got/tiles.length);
    });
  }
  return{meta:{size:T,cell,tiles,imagery},files};
}

// swissBUILDINGS3D within `corridor` of the route (those section `sec` owns), minus anything the ridden line runs into.
export async function bakeSwissBuildings({proj,line,sec=bakeSection(line)},deps,options={}){
  const o={...BUILDINGS3D_DEFAULTS,...options},C=o.corridor,index=segmentIndex(sec.sub,200);
  const say=(text,frac)=>deps.onProgress?.({stage:"buildings3d",text,frac});
  let x0=Infinity,x1=-Infinity,z0=Infinity,z1=-Infinity;
  for(const [x,z] of sec.sub){x0=Math.min(x0,x);x1=Math.max(x1,x);z0=Math.min(z0,z);z1=Math.max(z1,z);}
  const near=([w,s,e,n])=>{
    const c=[[s,w],[s,e],[n,w],[n,e]].map(([la,lo])=>proj.toLocal(la/RAD,lo/RAD));
    const rx0=Math.min(...c.map(p=>p[0])),rx1=Math.max(...c.map(p=>p[0])),rz0=Math.min(...c.map(p=>p[1])),rz1=Math.max(...c.map(p=>p[1]));
    if(rx1<x0-C||rx0>x1+C||rz1<z0-C||rz0>z1+C)return false;
    const half=Math.hypot(rx1-rx0,rz1-rz0)/2;
    return half>3000||index.distance([(rx0+rx1)/2,(rz0+rz1)/2],C+half)<=C+half;
  };
  say("Finding swissBUILDINGS3D tiles…");
  const urls=await tilesetContents(BUILDINGS_TILESET,{fetchJson:deps.fetchJson,near});
  const keep=(lat,lon)=>sec.owns(proj.toLocal(lat,lon),C),list=[];let done=0;
  await pool(urls,o.concurrency,async url=>{
    const buf=await deps.fetchBinary(url);
    if(buf)for(const b of await buildingsFromB3dm(buf,{toLocal:proj.toLocal,decodeDraco:deps.decodeDraco,keep,tileKey:url}))list.push(b);
    if(++done%25===0||done===urls.length)say(`Fetching swissBUILDINGS3D (${done}/${urls.length})…`,done/urls.length);
  });
  const roadIndex=segmentIndex(line,50),out=[];
  for(const b of list.sort((a,c)=>a.key<c.key?-1:1)){
    const w=weldBuilding(b.tris,{kind:b.kind,seed:hash(b.key)});
    if(!w.indices.length)continue;
    const [bx0,bz0,bx1,bz1]=w.bbox,cx=(bx0+bx1)/2,cz=(bz0+bz1)/2;
    let hit=roadIndex.distance([cx,cz],Math.min(bx1-bx0,bz1-bz0)/2)<Infinity;
    for(let v=0;v<w.positions.length&&!hit;v+=3)if(w.positions[v+1]<0.5&&roadIndex.distance([w.positions[v]+w.origin[0],w.positions[v+2]+w.origin[1]],o.roadClear)<Infinity)hit=true;
    if(!hit)out.push(w);
  }
  return{meta:{buildings:out.length,removedNearRoad:list.length-out.length},files:{[sec.file("buildings3d.bin")]:encodeBuildings3d(out)}};
}
