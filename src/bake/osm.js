import {ROOF,TREE} from "../scene/osm-format.js";

// Global mirrors in order: OSM France's covers Europe and beyond (its data lags a few months) and answers when
// overpass-api.de refuses a client after heavy use; kumi can accept and never answer, so it comes last.
export const OVERPASS_URLS=["https://overpass-api.de/api/interpreter","https://overpass.openstreetmap.fr/api/interpreter","https://overpass.kumi.systems/api/interpreter"];
// Swiss-only mirror run by the Swiss OSM association: fast, and spares the global servers for Swiss courses.
export const OVERPASS_SWISS="https://overpass.osm.ch/api/interpreter";

export {ROOF,TREE,encodeBuildings,decodeBuildings} from "../scene/osm-format.js";

export function cellQuery([s,w,n,e]){
  const b=`${s},${w},${n},${e}`;
  return `[out:json][timeout:300];(way["building"](${b});way["landuse"="forest"](${b});way["natural"="wood"](${b});relation["landuse"="forest"](${b});relation["natural"="wood"](${b});way["leisure"="park"](${b});node["natural"="tree"](${b}););out geom;`;
}


export function rng(seed=1){
  let s=seed>>>0||1;
  return()=>{s^=s<<13;s>>>=0;s^=s>>17;s^=s<<5;s>>>=0;return s/4294967296;};
}

export function polygonArea(ring){
  let a=0;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++)a+=(ring[j][0]+ring[i][0])*(ring[j][1]-ring[i][1]);
  return Math.abs(a/2);
}

export function centroid(ring){
  let x=0,z=0;ring.forEach(p=>{x+=p[0];z+=p[1];});
  return[x/ring.length,z/ring.length];
}

export function pointInPolygon([x,z],ring){
  let inside=false;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const [xi,zi]=ring[i],[xj,zj]=ring[j];
    if((zi>z)!==(zj>z)&&x<(xj-xi)*(z-zi)/(zj-zi)+xi)inside=!inside;
  }
  return inside;
}

function segDist([px,pz],[ax,az],[bx,bz]){
  const dx=bx-ax,dz=bz-az,l=dx*dx+dz*dz;
  const t=l?Math.max(0,Math.min(1,((px-ax)*dx+(pz-az)*dz)/l)):0;
  return Math.hypot(px-ax-t*dx,pz-az-t*dz);
}

export function distanceToPolyline(p,line){
  let d=Infinity;
  for(let i=0;i<line.length-1;i++)d=Math.min(d,segDist(p,line[i],line[i+1]));
  return d;
}

export function simplify(ring,tol){
  if(ring.length<=4)return ring;
  const keep=new Uint8Array(ring.length);keep[0]=keep[ring.length-1]=1;
  const stack=[[0,ring.length-1]];
  while(stack.length){
    const [a,b]=stack.pop();
    let best=-1,bd=tol;
    for(let i=a+1;i<b;i++){const d=segDist(ring[i],ring[a],ring[b]);if(d>bd){bd=d;best=i;}}
    if(best>=0){keep[best]=1;stack.push([a,best],[best,b]);}
  }
  const out=ring.filter((_,i)=>keep[i]);
  return out.length>=3?out:ring;
}

const num=v=>{const n=parseFloat(String(v??"").replace(",","."));return Number.isFinite(n)?n:null;};
const SMALL=new Set(["garage","garages","shed","carport","hut","cabin","kiosk","roof"]);
const HOUSE=new Set(["house","detached","semidetached_house","terrace","bungalow","farm","chalet"]);
const TALL=new Set(["apartments","residential","hotel","dormitory"]);
const WORK=new Set(["commercial","retail","office","school","university","public","civic","hospital","train_station"]);
const SHED=new Set(["industrial","warehouse","farm_auxiliary","barn","service"]);

export function buildingHeight(tags,area,rnd){
  const h=num(tags.height);
  if(h)return h;
  const lv=num(tags["building:levels"]);
  if(lv)return lv*3+1+(num(tags["roof:levels"])||0)*2.5;
  const t=tags.building;
  if(SMALL.has(t))return 2.6+rnd()*0.8;
  if(HOUSE.has(t))return 6.5+rnd()*2.5;
  if(TALL.has(t))return 13+rnd()*8;
  if(t==="church"||t==="cathedral"||t==="chapel")return 14+rnd()*6;
  if(WORK.has(t))return 10+rnd()*6;
  if(SHED.has(t))return 7+rnd()*4;
  return area<120?5.5+rnd()*2.5:area<400?8.5+rnd()*4.5:12+rnd()*7;
}

export function roofFor(tags,area){
  const shape=tags["roof:shape"];
  if(shape==="flat")return ROOF.FLAT;
  if(shape&&shape!=="flat")return ROOF.PYRAMID;
  if(TALL.has(tags.building)||SHED.has(tags.building)||WORK.has(tags.building)||SMALL.has(tags.building))return ROOF.FLAT;
  return area<320?ROOF.PYRAMID:ROOF.FLAT;
}

function ringOf(geometry,toLocal){
  if(!geometry||geometry.length<4)return null;
  const r=geometry.map(p=>toLocal(p.lat,p.lon));
  const [a,b]=[r[0],r[r.length-1]];
  if(Math.hypot(a[0]-b[0],a[1]-b[1])<0.01)r.pop();
  return r.length>=3?r:null;
}

// Closed rings from a multipolygon's outer member ways, which OSM often splits into pieces that share end nodes.
export function outerRings(members){
  const key=p=>p.lat.toFixed(7)+","+p.lon.toFixed(7);
  const open=(members||[]).filter(m=>m.role==="outer"&&m.geometry?.length>=2).map(m=>m.geometry.slice()),rings=[];
  while(open.length){
    let ring=open.shift();
    for(let grown=true;grown&&key(ring[0])!==key(ring[ring.length-1]);){
      grown=false;
      for(let i=0;i<open.length;i++){
        const w=open[i],end=key(ring[ring.length-1]);
        if(key(w[0])===end)ring=ring.concat(w.slice(1));
        else if(key(w[w.length-1])===end)ring=ring.concat(w.slice(0,-1).reverse());
        else continue;
        open.splice(i,1);grown=true;break;
      }
    }
    if(ring.length>=4&&key(ring[0])===key(ring[ring.length-1]))rings.push(ring);
  }
  return rings;
}

// Overpass leaves null in a way's geometry for nodes it did not return (e.g. outside the queried area): drop them,
// so the outline closes with a straight edge there instead of breaking the bake.
export function withoutMissingNodes(e){
  const clean=g=>g&&g.some(p=>!p)?g.filter(Boolean):g;
  if(e.geometry)e={...e,geometry:clean(e.geometry)};
  if(e.members)e={...e,members:e.members.map(m=>m.geometry?{...m,geometry:clean(m.geometry)}:m)};
  return e;
}

const PALMS=/\b(phoenix|washingtonia|trachycarpus|chamaerops|butia|syagrus|livistona|jubaea|areca|arecaceae|palm|palmier)\b/i;
const NEEDLES=/\b(pinus|pinaceae|cupressus|cupressaceae|cedrus|abies|picea|larix|taxus|juniperus|pseudotsuga|sequoia|araucaria)\b/i;

// An OSM tree's type from its tags (leaf_type, else genus/species/taxon), TREE.UNKNOWN when untagged.
export function treeKind(t){
  const name=[t.genus,t.species,t.taxon,t["taxon:family"],t["species:fr"]].filter(Boolean).join(" ");
  if(t.leaf_type==="palm"||PALMS.test(name))return TREE.PALM;
  if(t.leaf_type==="needleleaved"||NEEDLES.test(name))return TREE.CONIFER;
  if(t.leaf_type==="broadleaved"||name)return TREE.BROADLEAF;
  return TREE.UNKNOWN;
}

// Single trees are [x, z, type] (see treeKind).
export function parseElements(elements,toLocal){
  const seen=new Set(),out={buildings:[],forests:[],parks:[],trees:[]};
  for(const raw of elements){
    const e=withoutMissingNodes(raw);
    const key=e.type+e.id;
    if(seen.has(key))continue;
    seen.add(key);
    const t=e.tags||{};
    if(e.type==="node"){if(t.natural==="tree")out.trees.push([...toLocal(e.lat,e.lon),treeKind(t)]);continue;}
    if(e.type==="relation"){
      outerRings(e.members).forEach(g=>{const r=ringOf(g,toLocal);if(r)out.forests.push(r);});
      continue;
    }
    const r=ringOf(e.geometry,toLocal);
    if(!r)continue;
    if(t.building&&t.building!=="no")out.buildings.push({ring:r,tags:t});
    else if(t.landuse==="forest"||t.natural==="wood")out.forests.push(r);
    else if(t.leisure==="park")out.parks.push(r);
  }
  return out;
}

export function prepareBuildings(list,{keep,rnd,minArea=18,tolerance=0.8}){
  const out=[];
  for(const {ring,tags} of list){
    if(tags.building==="roof")continue;
    const area=polygonArea(ring);
    if(area<minArea||!keep(centroid(ring)))continue;
    out.push({
      ring:simplify(ring,tolerance).map(([x,z])=>[Math.round(x*10)/10,Math.round(z*10)/10]),
      height:Math.round(buildingHeight(tags,area,rnd)*10)/10,
      roof:roofFor(tags,area),
      wall:Math.floor(rnd()*6),roofColor:Math.floor(rnd()*4)
    });
  }
  return out;
}

function scatter(rings,density,{rnd,keep},emit){
  for(const ring of rings){
    const area=polygonArea(ring);
    let n=Math.round(area*density+rnd()-0.5);
    if(n<=0)continue;
    let minX=Infinity,minZ=Infinity,maxX=-Infinity,maxZ=-Infinity;
    ring.forEach(([x,z])=>{minX=Math.min(minX,x);maxX=Math.max(maxX,x);minZ=Math.min(minZ,z);maxZ=Math.max(maxZ,z);});
    const limit=n*6+20;
    for(let tries=0;n>0&&tries<limit;tries++){
      const p=[minX+rnd()*(maxX-minX),minZ+rnd()*(maxZ-minZ)];
      if(keep(p)&&pointInPolygon(p,ring)){emit(p);n--;}
    }
  }
}

// [x, z, height, type] per tree.
export function scatterTrees({forests,parks,trees},{rnd,keep,density=0.007,cap=40000,conifer=()=>0.4}){
  const pts=[];
  const add=([x,z],h)=>{pts.push([x,z,h,rnd()<conifer(x,z)?TREE.CONIFER:TREE.BROADLEAF]);};
  scatter(forests,density,{rnd,keep},p=>add(p,12+rnd()*14));
  scatter(parks,density*0.15,{rnd,keep},p=>add(p,8+rnd()*8));
  trees.filter(keep).forEach(([x,z,kind=TREE.UNKNOWN])=>pts.push([x,z,7+rnd()*8,kind]));
  for(let i=pts.length-1;i>0;i--){const j=Math.floor(rnd()*(i+1));[pts[i],pts[j]]=[pts[j],pts[i]];}
  const kept=pts.slice(0,cap),f=new Float32Array(kept.length*4);
  kept.forEach((p,i)=>f.set(p,i*4));
  return f;
}
