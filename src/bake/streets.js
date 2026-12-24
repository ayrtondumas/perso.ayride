import {resample} from "./gpx.js";
import {overpassAlong} from "./grid.js";
import {bakeSection} from "./sections.js";
import {withoutMissingNodes} from "./osm.js";
import {RAIL} from "./rails.js";

export const SURFACE={ASPHALT:0,SETT:1,GRAVEL:2};
// Only the ridden line takes it (routeSurfaces): it follows a railway track.
export const RAIL_SURFACE=3;
export const SIDEWALK={LEFT:1,RIGHT:2};
export const BRIDGE=4,TUNNEL=8;
export const STREETS_DEFAULTS={corridor:250,step:2};

// highway → [class (draw order, markings from 5), default width in metres]
const CLASSES={
  path:[0,1.6],footway:[0,1.8],cycleway:[0,2.2],bridleway:[0,1.8],
  track:[1,3],service:[2,3.5],living_street:[3,4.5],pedestrian:[3,5],
  unclassified:[4,4.5],residential:[4,5.5],tertiary:[5,6.5],secondary:[6,7],primary:[7,7.5],trunk:[7,8],motorway:[7,11],
  tertiary_link:[5,4],secondary_link:[6,4],primary_link:[7,4.5],trunk_link:[7,4.5],motorway_link:[7,5]
};
const STREET_RE=Object.keys(CLASSES).join("|");

// Streets in one grid cell ([south, west, north, east], see grid.js).
export const streetsQuery=bbox=>`[out:json][timeout:300][bbox:${bbox.join(",")}];way["highway"~"^(${STREET_RE})$"]["area"!="yes"];out geom;`;

const SETT=/^(sett|cobblestone|unhewn_cobblestone|paving_stones|cobblestone:flattened)$/;
const LOOSE=/^(gravel|fine_gravel|compacted|unpaved|dirt|ground|earth|grass|grass_paver|pebblestone|mud|sand|woodchips)$/;

export function surfaceOf(t){
  if(SETT.test(t.surface))return SURFACE.SETT;
  if(LOOSE.test(t.surface))return SURFACE.GRAVEL;
  if(t.surface)return SURFACE.ASPHALT;
  if(t.highway==="track")return t.tracktype==="grade1"?SURFACE.ASPHALT:SURFACE.GRAVEL;
  return /^(path|bridleway)$/.test(t.highway)?SURFACE.GRAVEL:SURFACE.ASPHALT;
}

export function widthOf(t){
  const w=parseFloat(t.width);
  if(w>=1&&w<=25)return w;
  const lanes=parseInt(t.lanes);
  if(lanes>=1&&lanes<=6&&CLASSES[t.highway][0]>=4)return Math.max(CLASSES[t.highway][1],lanes*3.2);
  return CLASSES[t.highway][1];
}

function sidewalksOf(t){
  const both=t.sidewalk==="both"||t.sidewalk==="yes"||t["sidewalk:both"]==="yes";
  return(both||t.sidewalk==="left"||t["sidewalk:left"]==="yes"?SIDEWALK.LEFT:0)|(both||t.sidewalk==="right"||t["sidewalk:right"]==="yes"?SIDEWALK.RIGHT:0);
}

// Streets as {points, width, cls, surface, flags} in local metres, resampled every `step` m. The ridden road's own
// way stays too: drawn at its real width under the route's ribbon, it fills the carriageway the GPX line rides
// the edge of. Tunnels and covered ways (avalanche galleries) are kept, flagged TUNNEL, never drawn: they only tell
// the ridden line's tunnels from a bad GPX profile (confirmStructures in scene/road.js).
export function parseStreets(elements,toLocal,{step}){
  const seen=new Set(),out=[];
  for(const raw of elements){
    const e=withoutMissingNodes(raw),t=e.tags||{};
    if(e.type!=="way"||seen.has(e.id)||!CLASSES[t.highway]||!(e.geometry?.length>=2))continue;
    seen.add(e.id);
    if(t.area==="yes")continue;
    const tunnel=t.tunnel&&t.tunnel!=="no"||t.covered==="yes";
    const points=resample(e.geometry.map(p=>toLocal(p.lat,p.lon)),step);
    out.push({width:widthOf(t),cls:CLASSES[t.highway][0],surface:surfaceOf(t),flags:sidewalksOf(t)|(t.bridge&&t.bridge!=="no"?BRIDGE:0)|(tunnel?TUNNEL:0),points});
  }
  return out;
}

// [count, then per street: n, width, cls, surface, flags, x0, z0, ...]
export function encodeStreets(list){
  const f=[list.length];
  for(const s of list){f.push(s.points.length,s.width,s.cls,s.surface,s.flags);for(const [x,z] of s.points)f.push(Math.round(x*10)/10,Math.round(z*10)/10);}
  return new Float32Array(f);
}

export function decodeStreets(f){
  const out=[];let k=1;
  for(let i=0;i<f[0];i++){
    const n=f[k],s={width:f[k+1],cls:f[k+2],surface:f[k+3],flags:f[k+4],points:[]};k+=5;
    for(let j=0;j<n;j++)s.points.push([f[k++],f[k++]]);
    out.push(s);
  }
  return out;
}

// OSM streets, tracks and paths within `corridor` m of the route: those section `sec` owns (bake/sections.js).
export async function bakeStreets({proj,line,sec=bakeSection(line)},deps,options={}){
  const o={...STREETS_DEFAULTS,...options};
  const {elements,failed,error}=await overpassAlong({proj,line:sec.sub},o.corridor,streetsQuery,deps,
    (i,n)=>deps.onProgress?.({stage:"streets",text:`Fetching streets (${i}/${n})…`,frac:i/n}));
  if(failed)throw error;
  const streets=parseStreets(elements,(lat,lon)=>proj.toLocal(lat,lon),o).filter(s=>sec.ownsAny(s.points,o.corridor,5));
  return{meta:{count:streets.length},files:{[sec.file("streets.f32")]:encodeStreets(streets).buffer}};
}

const MATCH_SLACK=4,MATCH_ALIGN=0.8,MATCH_CELL=20,MODE_REACH=40,MIN_RUN=40,TIE=0.01,RAIL_BED=1.8,RAIL_REACH=1.5;

const directions=pts=>pts.map((_,i)=>{
  const a=pts[Math.max(0,i-1)],b=pts[Math.min(pts.length-1,i+1)],dx=b[0]-a[0],dz=b[1]-a[1],l=Math.hypot(dx,dz)||1;
  return[dx/l,dz/l];
});

// The OSM way the ridden line follows, per line point: {surface, width} (width null where no way of that surface
// runs along it, all null without any match). A way matches within half its width plus MATCH_SLACK m (the GPX rides
// one edge, GPS wanders) and when it runs the same way (|cos| ≥ MATCH_ALIGN), so a crossing street never wins; the
// one whose edge is nearest is kept, so a road beats the footpath beside it. The surfaces are then evened out along
// the line: the most common one within ±MODE_REACH m, and runs shorter than MIN_RUN m join the stretch before them,
// so junctions and side tracks never flicker. Unmatched stretches take the nearest match's. Tunnels ({from, to}
// point spans) match nothing (their road or track is not baked, a path over the hill would match instead) and take
// the surface on either side. `rails` (tracks from decodeRails, trams left out) match as RAIL_SURFACE, a ballast bed
// wide, only within RAIL_REACH m of the track (a GPS trace drifting off a road beside the railway stays on the road);
// on equal edges the nearer centre line wins, so a line traced on a track beats the road beside it.
export function routeSurfaces(line,streets,{tunnels=[],rails=[],hits=null}={}){
  const n=line.length,hit=(hits??matchStreets(line,streets,rails)).slice();
  for(const {from,to} of tunnels)hit.fill(null,from,to+1);
  const cum=[0];
  for(let i=1;i<n;i++)cum.push(cum[i-1]+Math.hypot(line[i][0]-line[i-1][0],line[i][1]-line[i-1][1]));
  const surface=new Array(n).fill(null);
  for(let i=0,lo=0,hi=0;i<n;i++){
    while(cum[i]-cum[lo]>MODE_REACH)lo++;
    while(hi<n-1&&cum[hi+1]-cum[i]<=MODE_REACH)hi++;
    const votes=new Map();
    for(let k=lo;k<=hi;k++)if(hit[k])votes.set(hit[k].surface,(votes.get(hit[k].surface)??0)+1);
    let top=-1;
    for(const [v,c] of votes)if(c>top){top=c;surface[i]=v;}
  }
  for(let i=0,last=null;i<n;i++)if(surface[i]===null)surface[i]=last;else last=surface[i];
  for(let i=n-1,next=null;i>=0;i--)if(surface[i]===null)surface[i]=next;else next=surface[i];
  for(let i=0;i<n;){
    let j=i;while(j+1<n&&surface[j+1]===surface[i])j++;
    if(i>0&&cum[j]-cum[i]<MIN_RUN)for(let k=i;k<=j;k++)surface[k]=surface[i-1];
    i=j+1;
  }
  return line.map((_,i)=>surface[i]===null?null:{surface:surface[i],width:hit[i]?.surface===surface[i]?hit[i].width:null});
}

// Per line point, the OSM way (or railway track, as {surface: RAIL_SURFACE, ...}) the ridden line runs along, or
// null (see routeSurfaces for the rules). Tunnels are not baked, so nothing matches inside one.
export function matchStreets(line,streets,rails=[]){
  const n=line.length,grid=new Map(),key=(i,j)=>i+","+j;
  const tracks=rails.filter(t=>!(t.flags&RAIL.TRAM)).map(t=>({width:t.gauge+RAIL_BED,reach:RAIL_REACH,surface:RAIL_SURFACE,points:t.points}));
  for(const s of [...streets,...tracks]){
    const dir=directions(s.points);
    s.points.forEach(([x,z],p)=>{
      const k=key(Math.floor(x/MATCH_CELL),Math.floor(z/MATCH_CELL));
      if(!grid.has(k))grid.set(k,[]);
      grid.get(k).push({x,z,d:dir[p],s});
    });
  }
  const dir=directions(line),hit=new Array(n).fill(null);
  for(let i=0;i<n;i++){
    const [x,z]=line[i],ci=Math.floor(x/MATCH_CELL),cj=Math.floor(z/MATCH_CELL);
    let best=Infinity;
    for(let a=ci-1;a<=ci+1;a++)for(let b=cj-1;b<=cj+1;b++)for(const q of grid.get(key(a,b))??[]){
      const d=Math.hypot(q.x-x,q.z-z),edge=Math.max(0,d-q.s.width/2),score=edge+d*TIE;
      if(score<best&&(q.s.reach!=null?d<=q.s.reach:edge<=MATCH_SLACK)&&Math.abs(q.d[0]*dir[i][0]+q.d[1]*dir[i][1])>=MATCH_ALIGN){best=score;hit[i]=q.s;}
    }
  }
  return hit;
}
