import {resample} from "./gpx.js";
import {pool} from "./imagery.js";

// A fixed grid on the globe, the same for every course: Overpass and STAC are asked cell by cell, so two courses over
// the same place send the same requests and the download cache answers the second. Cells are [dLat, dLon] degrees
// with their south-west corner on a multiple of the size.
export const OVERPASS_CELL=[0.02,0.03];
export const STAC_CELL=[0.05,0.05];

const fix=v=>+v.toFixed(5);

// [south, west, north, east] of cell (i, j).
export const cellBbox=([i,j],[dLat,dLon])=>[fix(i*dLat),fix(j*dLon),fix((i+1)*dLat),fix((j+1)*dLon)];

// Cells within `reach` m of a local polyline (`proj.toLatLon` maps it to WGS84), south to north, west to east.
export function cellsAlong(line,proj,reach,size=OVERPASS_CELL){
  const [dLat,dLon]=size,cells=new Map();
  const pts=line.length>1?resample(line,Math.max(20,Math.min(reach,dLat*55000))):line;
  for(const [x,z] of pts){
    const [lat,lon]=proj.toLatLon(x,z),rLat=reach/110540,rLon=reach/(111320*Math.cos(lat*Math.PI/180));
    for(let i=Math.floor((lat-rLat)/dLat);i<=Math.floor((lat+rLat)/dLat);i++)
      for(let j=Math.floor((lon-rLon)/dLon);j<=Math.floor((lon+rLon)/dLon);j++)cells.set(i+","+j,[i,j]);
  }
  return[...cells.values()].sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
}

// Cells covering a WGS84 box [south, west, north, east].
export function cellsInBbox([s,w,n,e],[dLat,dLon]){
  const cells=[];
  for(let i=Math.floor(s/dLat);i<=Math.floor(n/dLat);i++)for(let j=Math.floor(w/dLon);j<=Math.floor(e/dLon);j++)cells.push([i,j]);
  return cells;
}

// Runs `query(bbox)` on every cell within `reach` of the route, two at a time (Overpass allows two slots per client).
// Returns all elements (in cell order, whatever answers first) and the cells that failed; `say(done, total)` reports progress.
// `cells` replaces the cells along the route.
export async function overpassAlong({proj,line,cells:given=null},reach,query,deps,say=()=>{}){
  const cells=given??cellsAlong(line,proj,reach),parts=cells.map(()=>[]);
  let done=0,failed=0,error=null;
  say(0,cells.length);
  await pool(cells,2,async(c,k)=>{
    try{parts[k]=await deps.overpass(query(cellBbox(c,OVERPASS_CELL)));}
    catch(err){failed++;error=err;}
    say(++done,cells.length);
  });
  return{elements:parts.flat(),cells:cells.length,failed,error};
}

// Whether any point of `points` lies within `reach` m of the route (`index` a segmentIndex of it); every `stride`-th
// point is enough for densely resampled lines.
export const nearRoute=(index,points,reach,stride=1)=>{
  for(let k=0;k<points.length;k+=stride)if(index.distance(points[k],reach)<=reach)return true;
  return points.length>0&&index.distance(points[points.length-1],reach)<=reach;
};

// Overpass requests in flight at once for the whole bake (every stage shares them): the global servers give each
// client two slots, the Swiss mirror takes a few more.
export const OVERPASS_SLOTS={global:2,swiss:3};

// `fn` with at most `n` calls running; the rest wait their turn in order.
export function limited(fn,n){
  let active=0;const queue=[];
  const next=()=>{
    if(active>=n||!queue.length)return;
    active++;
    const {args,resolve,reject}=queue.shift();
    Promise.resolve().then(()=>fn(...args)).then(resolve,reject).finally(()=>{active--;next();});
  };
  return(...args)=>new Promise((resolve,reject)=>{queue.push({args,resolve,reject});next();});
}
