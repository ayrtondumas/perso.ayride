import {segmentIndex,resample} from "./gpx.js";
import {overpassAlong,nearRoute,cellsInBbox,cellBbox,cellsAlong,OVERPASS_CELL} from "./grid.js";
import {bakeSection} from "./sections.js";
import {COAST_CELL,SEA_LEVEL,coastQuery,joinCoastlines,seaRings} from "./coast.js";
import {pointInPolygon,outerRings,withoutMissingNodes} from "./osm.js";
import {TREE} from "../scene/osm-format.js";
import {encodeLakes} from "../scene/lakes.js";

// Ground classes stored per 2 m cell; the terrain shader turns them into materials.
export const COVER={NONE:0,GRASS:1,FARMLAND:2,VINEYARD:3,ORCHARD:4,SCRUB:5,ROCK:6,GARDEN:7,PAVED:8,WATER:9};
const PRIORITY=[0,2,1,5,4,3,6,2,3,7];

const RULES=[
  [t=>t.natural==="water"||t.water||t.waterway==="riverbank",COVER.WATER],
  [t=>/^(bare_rock|scree|shingle|rock|cliff)$/.test(t.natural),COVER.ROCK],
  [t=>t.landuse==="vineyard",COVER.VINEYARD],
  [t=>t.landuse==="orchard"||t.landuse==="plant_nursery",COVER.ORCHARD],
  [t=>t.landuse==="farmland",COVER.FARMLAND],
  [t=>/^(scrub|heath)$/.test(t.natural),COVER.SCRUB],
  [t=>t.landuse==="railway",COVER.ROCK],
  [t=>/^(meadow|grass|village_green|recreation_ground)$/.test(t.landuse)||/^(grassland)$/.test(t.natural)||/^(park|pitch|golf_course)$/.test(t.leisure),COVER.GRASS],
  [t=>/^(residential|allotments)$/.test(t.landuse)||t.leisure==="garden",COVER.GARDEN],
  [t=>/^(industrial|farmyard|commercial|retail|construction)$/.test(t.landuse)||t.amenity==="parking"&&!/^(underground|multi-storey|rooftop)$/.test(t.parking)||t.place==="square"||t.highway==="pedestrian"||!!t["area:highway"],COVER.PAVED]
];
// Flowing water: its surface slopes down the valley, so it is never a flat lake (see bakeLandcover).
const RIVER=/^(river|canal|stream|ditch|drain|rapids|lock|stream_pool)$/;
export const coverOf=tags=>(RULES.find(([test])=>test(tags||{}))||[null,COVER.NONE])[1];

// Land use, water and hedges in one grid cell ([south, west, north, east], see grid.js).
export function landcoverQuery(bbox){
  const f=['way["landuse"~"^(vineyard|orchard|plant_nursery|farmland|meadow|grass|village_green|recreation_ground|residential|allotments|industrial|farmyard|commercial|retail|railway|construction)$"]',
    'relation["landuse"~"^(vineyard|orchard|farmland|meadow|grass|residential|industrial|farmyard)$"]',
    'way["natural"~"^(scrub|heath|grassland|bare_rock|scree|shingle|water)$"]','way["waterway"="riverbank"]','relation["natural"~"^(scrub|heath|grassland|bare_rock|scree|water)$"]',
    'way["leisure"~"^(park|garden|pitch|golf_course)$"]','way["barrier"="hedge"]',
    'way["amenity"="parking"]','way["place"="square"]','relation["place"="square"]','way["highway"="pedestrian"]["area"="yes"]','way["area:highway"]'];
  return `[out:json][timeout:300][bbox:${bbox.join(",")}];(${f.map(x=>x+";").join("")});out geom;`;
}

// Polygons ({cover, ring}) and hedge lines from Overpass elements, in local coordinates.
export function parseCover(elements,toLocal){
  const seen=new Set(),polys=[],hedges=[];
  const pts=(g,min)=>g&&g.length>=min?g.map(p=>toLocal(p.lat,p.lon)):null,ring=g=>pts(g,3);
  for(const raw of elements){
    const e=withoutMissingNodes(raw);
    if(seen.has(e.type+e.id))continue;
    seen.add(e.type+e.id);
    const t=e.tags||{};
    if(e.type==="way"&&t.barrier==="hedge"){const r=pts(e.geometry,2);if(r)hedges.push(r);continue;}
    const cover=coverOf(t);
    if(!cover)continue;
    const rings=e.type==="relation"?outerRings(e.members).map(ring):[ring(e.geometry)],id=e.type+e.id;
    const river=cover===COVER.WATER&&(RIVER.test(t.water)||t.waterway==="riverbank");
    for(const r of rings)if(r&&r.length>=3)polys.push({cover,ring:r,id,...(river?{river:true}:{})});
  }
  return{polys,hedges};
}

// Fills `grid` (n×n cells of `cell` m whose first centre sits at origin + cell/2) with each polygon's cover,
// keeping the higher-priority cover where polygons overlap.
export function rasterize(grid,n,cell,[ox,oz],polys){
  for(const {cover,ring} of polys){
    let z0=Infinity,z1=-Infinity;
    for(const [,z] of ring){z0=Math.min(z0,z);z1=Math.max(z1,z);}
    const r0=Math.max(0,Math.ceil((z0-oz)/cell-0.5)),r1=Math.min(n-1,Math.floor((z1-oz)/cell-0.5));
    for(let r=r0;r<=r1;r++){
      const z=oz+(r+0.5)*cell,xs=[];
      for(let i=0,j=ring.length-1;i<ring.length;j=i++){
        const [xi,zi]=ring[i],[xj,zj]=ring[j];
        if((zi>z)!==(zj>z))xs.push(xi+(z-zi)/(zj-zi)*(xj-xi));
      }
      xs.sort((a,b)=>a-b);
      for(let k=0;k+1<xs.length;k+=2){
        const c0=Math.max(0,Math.ceil((xs[k]-ox)/cell-0.5)),c1=Math.min(n-1,Math.floor((xs[k+1]-ox)/cell-0.5));
        for(let c=c0;c<=c1;c++){const i=r*n+c;if(PRIORITY[cover]>=PRIORITY[grid[i]])grid[i]=cover;}
      }
    }
  }
}

// Straight row segments (spacing `gap`) across a polygon, running along `dir` (unit [dx, dz]).
export function rowsIn(ring,dir,gap){
  const [ux,uz]=dir,vx=-uz,vz=ux,local=ring.map(([x,z])=>[x*ux+z*uz,x*vx+z*vz]);
  let v0=Infinity,v1=-Infinity;
  for(const [,v] of local){v0=Math.min(v0,v);v1=Math.max(v1,v);}
  const out=[];
  for(let v=Math.ceil(v0/gap)*gap+gap/2;v<v1;v+=gap){
    const us=[];
    for(let i=0,j=local.length-1;i<local.length;j=i++){
      const [ui,vi]=local[i],[uj,vj]=local[j];
      if((vi>v)!==(vj>v))us.push(ui+(v-vi)/(vj-vi)*(uj-ui));
    }
    us.sort((a,b)=>a-b);
    for(let k=0;k+1<us.length;k+=2)out.push([[us[k]*ux+v*vx,us[k]*uz+v*vz],[us[k+1]*ux+v*vx,us[k+1]*uz+v*vz]]);
  }
  return out;
}

export const VINE={ROW:0,WALL:1};
export const LANDCOVER_DEFAULTS={corridor:250,cell:2,rows:{reach:180,gap:1.9,piece:5,terrace:0.35,wallEvery:5},orchard:{reach:220,spacing:6.5},hedge:{reach:220,spacing:1.6},roadClear:6};

// Land cover per detail tile, plus vine rows, orchard trees and hedge bushes. Vine rows follow the contours on
// steep slopes (with a dry-stone terrace wall every few rows, as in Lavaux) and run down the fall line elsewhere.
// Vine pieces are [x, z, angle, length, kind, parcel] with kind VINE.ROW or VINE.WALL.
// With `coast` (terrain near sea level), the sea within `extent` joins the lakes at sea level (see coast.js).
// `sec` (bake/sections.js): `detail` holds that section's tiles, and of the rest only what it owns is kept.
export async function bakeLandcover({proj,line,sec=bakeSection(line),detail,slopeAt,heightAt,extent,coast=false},deps,options={}){
  const o={...LANDCOVER_DEFAULTS,...options},say=(text,frac)=>deps.onProgress?.({stage:"landcover",text,frac});
  // The cells along this section's route, plus those under its tiles (a tile can be claimed from farther away).
  const cells=new Map(cellsAlong(sec.sub,proj,o.corridor).map(c=>[c+"",c]));
  for(const [i,j] of detail?.tiles??[]){
    const T=detail.size,corners=[[i*T,j*T],[(i+1)*T,(j+1)*T],[i*T,(j+1)*T],[(i+1)*T,j*T]].map(([x,z])=>proj.toLatLon(x,z));
    const lats=corners.map(c=>c[0]),lons=corners.map(c=>c[1]);
    for(const c of cellsInBbox([Math.min(...lats),Math.min(...lons),Math.max(...lats),Math.max(...lons)],OVERPASS_CELL))cells.set(c+"",c);
  }
  const {elements,failed,error}=await overpassAlong({proj,line:sec.sub,cells:[...cells.values()].sort((a,b)=>a[0]-b[0]||a[1]-b[1])},o.corridor,landcoverQuery,deps,(i,n)=>say(`Fetching land cover (${i}/${n})…`,i/n));
  if(failed)throw error;
  say("Painting vineyards, meadows and orchards…");
  const {polys,hedges}=parseCover(elements,(lat,lon)=>proj.toLocal(lat,lon));
  const files={},meta={polygons:polys.length,hedges:hedges.length};
  if(detail?.tiles){
    const T=detail.size,n=Math.round(T/o.cell),grid=new Uint8Array(detail.tiles.length*n*n);
    const boxes=polys.map(p=>{let a=Infinity,b=Infinity,c=-Infinity,d=-Infinity;for(const [x,z] of p.ring){a=Math.min(a,x);b=Math.min(b,z);c=Math.max(c,x);d=Math.max(d,z);}return[a,b,c,d];});
    detail.tiles.forEach(([i,j],k)=>{
      const x0=i*T,z0=j*T,hit=polys.filter((_,p)=>boxes[p][2]>=x0&&boxes[p][0]<=x0+T&&boxes[p][3]>=z0&&boxes[p][1]<=z0+T);
      rasterize(grid.subarray(k*n*n,(k+1)*n*n),n,o.cell,[x0,z0],hit);
    });
    files[sec.file("landcover.u8")]=grid.buffer;
    meta.cell=o.cell;
  }
  const index=segmentIndex(line,100),near=(p,r)=>sec.owns(p,r)&&index.distance(p,o.roadClear)>=o.roadClear;
  const ringNear=ring=>nearRoute(index,resample(ring.concat([ring[0]]),20),o.corridor)||pointInPolygon(line[0],ring);
  const vines=[],plants=[];
  for(const {cover,ring} of polys){
    if(cover===COVER.VINEYARD){
      let cx=0,cz=0;for(const [x,z] of ring){cx+=x;cz+=z;}cx/=ring.length;cz/=ring.length;
      if(index.distance([cx,cz],o.rows.reach+400)>o.rows.reach+400)continue;
      const [gx,gz]=slopeAt(cx,cz),g=Math.hypot(gx,gz),terraced=g>o.rows.terrace;
      const dir=g<1e-3?[1,0]:terraced?[-gz/g,gx/g]:[gx/g,gz/g],parcel=((cx*0.0131+cz*0.0173)%1+1)%1;
      rowsIn(ring,dir,o.rows.gap).forEach(([[ax,az],[bx,bz]],row)=>{
        const len=Math.hypot(bx-ax,bz-az),pieces=Math.max(1,Math.round(len/o.rows.piece));
        const kind=terraced&&row%o.rows.wallEvery===0?VINE.WALL:VINE.ROW;
        for(let p=0;p<pieces;p++){
          const mx=ax+(bx-ax)*(p+0.5)/pieces,mz=az+(bz-az)*(p+0.5)/pieces;
          if(near([mx,mz],o.rows.reach))vines.push(mx,mz,Math.atan2(dir[0],dir[1]),len/pieces,kind,parcel);
        }
      });
    }else if(cover===COVER.ORCHARD){
      for(const [[ax,az],[bx,bz]] of rowsIn(ring,[1,0],o.orchard.spacing))
        for(let x=ax+o.orchard.spacing/2;x<bx;x+=o.orchard.spacing)if(near([x,az],o.orchard.reach))plants.push(x,az,4+((x*7.3+az*3.1)%2+2)%2,TREE.BROADLEAF);
    }
  }
  for(const h of hedges)for(const [x,z] of resample(h,o.hedge.spacing))if(near([x,z],o.hedge.reach))plants.push(x,z,1.6+((x*5.1+z*2.7)%1+1)%1,TREE.BROADLEAF);
  // One level per lake (all rings of an OSM element share it): a low percentile of the shore heights, since the
  // DEM along the shore climbs the bank more often than it dips below the water.
  // Rivers stay out: one level for a whole river would sit metres below its banks upstream. They are water in the
  // cover raster only, where the terrain's own sloping surface is drawn as water.
  // A lake (all rings of its element) goes with the section owning the lowest of its shore points, or with the
  // first one when the route starts on it.
  const shores=new Map(),start=new Set(),wet=polys.filter(p=>p.cover===COVER.WATER&&!p.river&&p.ring.length>=4&&ringNear(p.ring));
  for(const {id,ring} of wet){
    if(!shores.has(id))shores.set(id,[]);
    for(const p of resample(ring.concat([ring[0]]),20))shores.get(id).push(p);
    if(pointInPolygon(line[0],ring))start.add(id);
  }
  const mine=new Set([...shores].filter(([id,pts])=>start.has(id)?sec.k===0:sec.ownsAny(pts,o.corridor)).map(([id])=>id));
  const waters=wet.filter(p=>mine.has(p.id)),levels=new Map();
  for(const {id,ring} of waters){
    if(!levels.has(id))levels.set(id,[]);
    for(const [x,z] of resample(ring.concat([ring[0]]),20))levels.get(id).push(heightAt?heightAt(x,z):0);
  }
  for(const [id,hs] of levels){hs.sort((a,b)=>a-b);levels.set(id,hs[Math.floor(hs.length*0.2)]);}
  const lakes=waters.map(({id,ring})=>({level:levels.get(id),ring}));
  if(coast&&extent){
    say("Finding the coast…");
    const rect=[-extent[0]/2,-extent[1]/2,extent[0]/2,extent[1]/2];
    const corners=[[rect[0],rect[1]],[rect[2],rect[3]]].map(([x,z])=>proj.toLatLon(x,z));
    const box=[Math.min(corners[0][0],corners[1][0]),Math.min(corners[0][1],corners[1][1]),Math.max(corners[0][0],corners[1][0]),Math.max(corners[0][1],corners[1][1])];
    const coastline=[];
    for(const c of cellsInBbox(box,COAST_CELL))coastline.push(...await deps.overpass(coastQuery(cellBbox(c,COAST_CELL))));
    const sea=seaRings(joinCoastlines(coastline).map(l=>l.map(([lat,lon])=>proj.toLocal(lat,lon))),rect);
    sea.forEach(ring=>lakes.push({level:SEA_LEVEL,ring}));
    meta.sea=sea.length;
  }
  files[sec.file("lakes.f32")]=encodeLakes(lakes).buffer;
  meta.lakes=lakes.length;
  files[sec.file("vines.f32")]=new Float32Array(vines).buffer;
  files[sec.file("plants.f32")]=new Float32Array(plants).buffer;
  Object.assign(meta,{vines:vines.length/6,vineStride:6,plants:plants.length/4});
  return{meta,files};
}
