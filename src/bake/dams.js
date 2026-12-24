import {resample,segmentIndex} from "./gpx.js";
import {overpassAlong,nearRoute} from "./grid.js";
import {withoutMissingNodes} from "./osm.js";

export const DAMS_DEFAULTS={reach:2500};

// Dams in one grid cell ([south, west, north, east], see grid.js).
export const damsQuery=bbox=>`[out:json][timeout:120][bbox:${bbox.join(",")}];way["waterway"="dam"];out geom;`;

// [count, then per dam: n, x0, z0, x1, z1, ...]: OSM dam crest lines (an area's outline counts as its line).
export function encodeDams(lines){
  const f=[lines.length];
  for(const l of lines){f.push(l.length);for(const [x,z] of l)f.push(x,z);}
  return new Float32Array(f);
}

export function decodeDams(f){
  const out=[];let k=1;
  for(let i=0;i<f[0];i++){const n=f[k++],l=[];for(let j=0;j<n;j++)l.push([f[k++],f[k++]]);out.push(l);}
  return out;
}

// Dams within `reach` m of the route, from Overpass.
export async function bakeDams({proj,line},deps,options={}){
  const o={...DAMS_DEFAULTS,...options},seen=new Set(),lines=[],index=segmentIndex(line,500);
  const {elements,failed,error}=await overpassAlong({proj,line},o.reach,damsQuery,deps,
    (i,n)=>deps.onProgress?.({stage:"dams",text:`Looking for dams (${i}/${n})…`,frac:i/n}));
  if(failed)throw error;
  for(const raw of elements){
    const e=withoutMissingNodes(raw);
    if(e.type!=="way"||seen.has(e.id)||!(e.geometry?.length>=2))continue;
    seen.add(e.id);
    const l=e.geometry.map(p=>proj.toLocal(p.lat,p.lon)).map(([x,z])=>[Math.round(x*10)/10,Math.round(z*10)/10]);
    if(nearRoute(index,resample(l,20),o.reach))lines.push(l);
  }
  return{meta:{count:lines.length},files:{"dams.f32":encodeDams(lines).buffer}};
}
