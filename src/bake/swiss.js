import {toLv95,ecefToGeodetic} from "./lv95.js";

export const STAC="https://data.geo.admin.ch/api/stac/v0.9/collections";
export const BUILDINGS_TILESET="https://3d.geo.admin.ch/ch.swisstopo.swissbuildings3d.3d/v1/tileset.json";
export const SWISSTOPO_CREDIT="Terrain, buildings & imagery © swisstopo (swissALTI3D, swissBUILDINGS3D 3.0, SWISSIMAGE)";

// Latest 2 m swissALTI3D tile per 1 km square inside a WGS84 bbox: Map "E-N" (km) → {e, n, href}.
export async function altiTiles(bbox,fetchJson){
  let url=`${STAC}/ch.swisstopo.swissalti3d/items?bbox=${bbox.west},${bbox.south},${bbox.east},${bbox.north}&limit=100`;
  const best=new Map();
  while(url){
    const page=await fetchJson(url);
    for(const f of page.features||[]){
      const m=f.id.match(/_(\d{4})_(\d+)-(\d+)$/),a=Object.values(f.assets||{}).find(a=>a["eo:gsd"]===2&&/tiff/.test(a.type||""));
      if(!m||!a)continue;
      const key=m[2]+"-"+m[3],year=+m[1];
      if(!best.has(key)||best.get(key).year<year)best.set(key,{year,e:+m[2]*1000,n:+m[3]*1000,href:a.href});
    }
    url=(page.links||[]).find(l=>l.rel==="next")?.href;
  }
  return best;
}

// Bilinear height at LV95 (E, N) across 1 km / 2 m tiles (pixel centres on odd metres); NaN where missing.
export function altiSampler(tiles){
  const px=(ix,iy)=>{
    const E=ix*2+1,N=iy*2+1,t=tiles.get(Math.floor(E/1000)+"-"+Math.floor(N/1000));
    if(!t)return NaN;
    const c=(E-t.e-1)/2,r=(t.n+1000-N-1)/2,v=t.data[r*t.width+c];
    return v<=-9990?NaN:v;
  };
  return(E,N)=>{
    const gx=(E-1)/2,gy=(N-1)/2,ix=Math.floor(gx),iy=Math.floor(gy),fx=gx-ix,fy=gy-iy;
    const a=px(ix,iy),b=px(ix+1,iy),c=px(ix,iy+1),d=px(ix+1,iy+1);
    return(a*(1-fx)+b*fx)*(1-fy)+(c*(1-fx)+d*fx)*fy;
  };
}

export const lv95Of=proj=>(x,z)=>{const [lat,lon]=proj.toLatLon(x,z);return toLv95(lat,lon);};

// b3dm: header, feature table (RTC_CENTER), batch table (per-building attributes) and the embedded GLB.
export function parseB3dm(buf){
  const u8=new Uint8Array(buf),dv=new DataView(u8.buffer,u8.byteOffset,u8.byteLength),txt=new TextDecoder();
  if(txt.decode(u8.subarray(0,4))!=="b3dm")throw new Error("Not a b3dm tile.");
  const ftj=dv.getUint32(12,true),ftb=dv.getUint32(16,true),btj=dv.getUint32(20,true),btb=dv.getUint32(24,true);
  const json=(a,n)=>n?JSON.parse(txt.decode(u8.subarray(a,a+n)).trim()||"{}"):{};
  const feature=json(28,ftj),batch=json(28+ftj+ftb,btj);
  return{feature,batch,glb:u8.subarray(28+ftj+ftb+btj+btb)};
}

export function parseGlb(u8){
  const dv=new DataView(u8.buffer,u8.byteOffset,u8.byteLength);
  const jsonLen=dv.getUint32(12,true),json=JSON.parse(new TextDecoder().decode(u8.subarray(20,20+jsonLen)));
  const binStart=20+jsonLen+8,bin=u8.subarray(binStart,binStart+dv.getUint32(20+jsonLen,true));
  return{json,bin};
}

function nodeMatrix(n){
  if(n.matrix)return n.matrix;
  const [x,y,z,w]=n.rotation||[0,0,0,1],[sx,sy,sz]=n.scale||[1,1,1],[tx,ty,tz]=n.translation||[0,0,0];
  return[
    (1-2*(y*y+z*z))*sx,2*(x*y+z*w)*sx,2*(x*z-y*w)*sx,0,
    2*(x*y-z*w)*sy,(1-2*(x*x+z*z))*sy,2*(y*z+x*w)*sy,0,
    2*(x*z+y*w)*sz,2*(y*z-x*w)*sz,(1-2*(x*x+y*y))*sz,0,
    tx,ty,tz,1
  ];
}
const mul=(a,b)=>{const o=new Array(16);for(let c=0;c<4;c++)for(let r=0;r<4;r++){let s=0;for(let k=0;k<4;k++)s+=a[k*4+r]*b[c*4+k];o[c*4+r]=s;}return o;};

const KINDS=[[/Einzelhaus/,0],[/Hochhaus/,1],[/Sakral|Kapelle|Kirche/,3],[/Offen|Flugdach|Treibhaus|Lagertank|Silo|Mauer|Bruecke/,2]];
export const buildingKind=objektart=>(KINDS.find(([re])=>re.test(objektart||""))||[0,4])[1];

// Triangles of every building in a b3dm, in course-local coordinates: [{key, kind, tris:[x,h,z,…]}] (h ellipsoidal).
// `decodeDraco(bytes, attributeIds)` returns {position, batchId, index}; `keep(lat, lon)` filters buildings early.
export async function buildingsFromB3dm(buf,{toLocal,decodeDraco,keep=()=>true,tileKey=""}){
  const {feature,batch,glb}=parseB3dm(buf),{json,bin}=parseGlb(glb);
  const rtc=feature.RTC_CENTER||[0,0,0],n=feature.BATCH_LENGTH||0;
  const wanted=Array.from({length:n},(_,i)=>batch.Latitude&&batch.Longitude?keep(batch.Latitude[i],batch.Longitude[i]):true);
  const out=new Map();
  const visit=async(ni,parent)=>{
    const node=json.nodes[ni],m=mul(parent,nodeMatrix(node));
    if(node.mesh!=null)for(const prim of json.meshes[node.mesh].primitives){
      const ext=prim.extensions?.KHR_draco_mesh_compression;
      if(!ext)continue;
      const bv=json.bufferViews[ext.bufferView],bytes=bin.subarray(bv.byteOffset||0,(bv.byteOffset||0)+bv.byteLength);
      const {position:P,batchId:B,index:I}=await decodeDraco(bytes,ext.attributes);
      const local=new Float64Array(P.length);
      for(let v=0;v<P.length/3;v++){
        const x=P[v*3],y=P[v*3+1],z=P[v*3+2];
        const gx=m[0]*x+m[4]*y+m[8]*z+m[12],gy=m[1]*x+m[5]*y+m[9]*z+m[13],gz=m[2]*x+m[6]*y+m[10]*z+m[14];
        const [lat,lon,h]=ecefToGeodetic(rtc[0]+gx,rtc[1]-gz,rtc[2]+gy);
        const [lx,lz]=toLocal(lat,lon);
        local[v*3]=lx;local[v*3+1]=h;local[v*3+2]=lz;
      }
      for(let t=0;t<I.length;t+=3){
        const b=B?Math.round(B[I[t]]):0;
        if(!wanted[b])continue;
        const key=tileKey+"#"+b;
        if(!out.has(key))out.set(key,{key,kind:buildingKind(batch.OBJEKTART?.[b]),tris:[]});
        const tris=out.get(key).tris;
        for(let k=0;k<3;k++){const v=I[t+k];tris.push(local[v*3],local[v*3+1],local[v*3+2]);}
      }
    }
    for(const c of node.children||[])await visit(c,m);
  };
  const scene=json.scenes?.[json.scene||0];
  const I4=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
  for(const ni of scene?scene.nodes:json.nodes.map((_,i)=>i))await visit(ni,I4);
  return[...out.values()];
}

// Walks a 3D Tiles tileset (following nested tileset.json) and lists content URLs whose region passes `near`.
export async function tilesetContents(url,{fetchJson,near}){
  const found=[];
  const walk=async(node,base)=>{
    const r=node.boundingVolume?.region;
    if(r&&!near(r))return;
    const uri=node.content?.uri||node.content?.url;
    if(uri){
      const abs=new URL(uri,base).href;
      if(/\.json$/.test(uri)){const t=await fetchJson(abs);await walk(t.root,abs);}
      else found.push(abs);
    }
    for(const c of node.children||[])await walk(c,base);
  };
  const root=await fetchJson(url);
  await walk(root.root,url);
  return found;
}
