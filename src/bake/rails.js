import {resample} from "./gpx.js";
import {overpassAlong} from "./grid.js";
import {bakeSection} from "./sections.js";
import {withoutMissingNodes} from "./osm.js";

export const RAIL={ELECTRIC:1,BRIDGE:2,SERVICE:4,TRAM:8};
export const RAILS_DEFAULTS={corridor:400,step:2};

const KINDS="rail|light_rail|narrow_gauge|tram|subway|funicular";

// Railways and platforms in one grid cell ([south, west, north, east], see grid.js).
export const railsQuery=bbox=>`[out:json][timeout:300][bbox:${bbox.join(",")}];(way["railway"~"^(${KINDS})$"];way["railway"="platform"];);out geom;`;

// Track gauge in metres: the tag (mm; the first of several), else 1 m on narrow gauge, standard otherwise.
export function gaugeOf(t){
  const g=parseInt(String(t.gauge||"").split(";")[0]);
  if(g>=500&&g<=1700)return g/1000;
  return t.railway==="narrow_gauge"?1:1.435;
}

export function flagsOf(t){
  return(t.electrified&&!/^(no|rail|4th_rail)$/.test(t.electrified)?RAIL.ELECTRIC:0)|(t.bridge&&t.bridge!=="no"?RAIL.BRIDGE:0)
    |(t.service?RAIL.SERVICE:0)|(t.railway==="tram"?RAIL.TRAM:0);
}

// Tracks as {points, gauge, flags} (resampled every `step` m; tunnels skipped) and platforms as {ring} or {line}.
export function parseRails(elements,toLocal,{step}){
  const seen=new Set(),tracks=[],platforms=[];
  for(const raw of elements){
    const e=withoutMissingNodes(raw),t=e.tags||{};
    if(e.type!=="way"||seen.has(e.id)||!(e.geometry?.length>=2))continue;
    seen.add(e.id);
    if(t.tunnel&&t.tunnel!=="no"||t.covered==="yes")continue;
    const pts=e.geometry.map(p=>toLocal(p.lat,p.lon));
    if(t.railway==="platform"){
      const [a,b]=[pts[0],pts[pts.length-1]],closed=pts.length>=4&&Math.hypot(a[0]-b[0],a[1]-b[1])<0.5;
      platforms.push(closed?{ring:pts.slice(0,-1)}:{line:pts});
    }else tracks.push({points:resample(pts,step),gauge:gaugeOf(t),flags:flagsOf(t)});
  }
  return{tracks,platforms};
}

// [tracks, platforms, then per track: n, gauge, flags, x0, z0, ...; per platform: closed (1/0), n, x0, z0, ...]
export function encodeRails({tracks,platforms}){
  const f=[tracks.length,platforms.length],r=v=>Math.round(v*10)/10;
  for(const t of tracks){f.push(t.points.length,t.gauge,t.flags);for(const [x,z] of t.points)f.push(r(x),r(z));}
  for(const p of platforms){const pts=p.ring||p.line;f.push(p.ring?1:0,pts.length);for(const [x,z] of pts)f.push(r(x),r(z));}
  return new Float32Array(f);
}

export function decodeRails(f){
  const tracks=[],platforms=[];let k=2;
  for(let i=0;i<f[0];i++){
    const n=f[k],t={gauge:f[k+1],flags:f[k+2],points:[]};k+=3;
    for(let j=0;j<n;j++)t.points.push([f[k++],f[k++]]);
    tracks.push(t);
  }
  for(let i=0;i<f[1];i++){
    const closed=f[k],n=f[k+1],pts=[];k+=2;
    for(let j=0;j<n;j++)pts.push([f[k++],f[k++]]);
    platforms.push(closed?{ring:pts}:{line:pts});
  }
  return{tracks,platforms};
}

// OSM railways and platforms within `corridor` m of the route: those section `sec` owns (bake/sections.js).
export async function bakeRails({proj,line,sec=bakeSection(line)},deps,options={}){
  const o={...RAILS_DEFAULTS,...options};
  const {elements,failed,error}=await overpassAlong({proj,line:sec.sub},o.corridor,railsQuery,deps,
    (i,n)=>deps.onProgress?.({stage:"rails",text:`Fetching railways (${i}/${n})…`,frac:i/n}));
  if(failed)throw error;
  const all=parseRails(elements,(lat,lon)=>proj.toLocal(lat,lon),o);
  const rails={tracks:all.tracks.filter(t=>sec.ownsAny(t.points,o.corridor,5)),platforms:all.platforms.filter(p=>sec.ownsAny(p.ring||p.line,o.corridor))};
  return{meta:{tracks:rails.tracks.length,platforms:rails.platforms.length},files:{[sec.file("rails.f32")]:encodeRails(rails).buffer}};
}

const SNAP_CELL=20;

// The ridden line moved onto the railway it follows: each point where `mask` is set goes to the nearest point of
// the nearest track (within `reach` m; trams left out), so the bike rides between the rails, not on the base bake's
// smoothed line that cuts their curves. Points in between (tunnels, where no track is baked, and short gaps) take
// the offset blended from the snapped points on either side; the rest stays.
export function snapToTracks(line,tracks,mask,{reach=4}={}){
  const grid=new Map(),key=(i,j)=>i+","+j;
  for(const t of tracks){
    if(t.flags&RAIL.TRAM)continue;
    for(let s=0;s<t.points.length-1;s++){
      const [ax,az]=t.points[s],[bx,bz]=t.points[s+1];
      for(let i=Math.floor(Math.min(ax,bx)/SNAP_CELL);i<=Math.floor(Math.max(ax,bx)/SNAP_CELL);i++)
        for(let j=Math.floor(Math.min(az,bz)/SNAP_CELL);j<=Math.floor(Math.max(az,bz)/SNAP_CELL);j++){
          const k=key(i,j);if(!grid.has(k))grid.set(k,[]);grid.get(k).push([ax,az,bx,bz]);
        }
    }
  }
  const n=line.length,off=new Array(n).fill(null);
  for(let p=0;p<n;p++){
    if(!mask[p])continue;
    const [x,z]=line[p],ci=Math.floor(x/SNAP_CELL),cj=Math.floor(z/SNAP_CELL);
    let best=reach;
    for(let i=ci-1;i<=ci+1;i++)for(let j=cj-1;j<=cj+1;j++)for(const [ax,az,bx,bz] of grid.get(key(i,j))??[]){
      const dx=bx-ax,dz=bz-az,l=dx*dx+dz*dz,t=l?Math.max(0,Math.min(1,((x-ax)*dx+(z-az)*dz)/l)):0;
      const qx=ax+dx*t,qz=az+dz*t,d=Math.hypot(qx-x,qz-z);
      if(d<best){best=d;off[p]=[qx-x,qz-z];}
    }
  }
  const known=off.map((o,p)=>o?p:-1).filter(p=>p>=0);
  if(!known.length)return line.map(p=>p.slice());
  let k=0;
  return line.map(([x,z],p)=>{
    while(k<known.length-1&&known[k+1]<=p)k++;
    const a=known[k],b=known[Math.min(known.length-1,k+1)];
    if(off[p])return[x+off[p][0],z+off[p][1]];
    if(p<known[0]||p>known[known.length-1]||!mask[p])return[x,z];
    const f=b>a?(p-a)/(b-a):0;
    return[x+off[a][0]+(off[b][0]-off[a][0])*f,z+off[a][1]+(off[b][1]-off[a][1])*f];
  });
}
