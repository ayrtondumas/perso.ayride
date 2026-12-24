import {fromLv95,toLv95} from "./lv95.js";
import {segmentIndex} from "./gpx.js";
import {corridorTiles} from "./swiss-stages.js";
import {bakeSection} from "./sections.js";
import {pool} from "./imagery.js";
import {TREE} from "../scene/osm-format.js";

const VHM="https://data.geo.admin.ch/ch.bafu.landesforstinventar-vegetationshoehenmodell_lidar/landesforstinventar-vegetationshoehenmodell_lidar_";
export const VHM_URLS=[2018,2025,2024,2023,2022,2021,2020,2019,2017].map(y=>`${VHM}${y}/landesforstinventar-vegetationshoehenmodell_lidar_${y}_2056.tif`);
export const MIX_URL="https://data.geo.admin.ch/ch.bafu.landesforstinventar-waldmischungsgrad/landesforstinventar-waldmischungsgrad/landesforstinventar-waldmischungsgrad_2056.tif";
export const VHM_CREDIT="Trees © BAFU/WSL (LFI vegetation height model, forest mixture)";
export const TREES_DEFAULTS={block:400,cell:1,corridor:180,roadClear:4.5,minHeight:3,maxTrees:160000};
export const CANOPY_DEFAULTS={block:4000,cell:10,reach:5000};
export const MIX_UNKNOWN=255;

// Crown radius grows with tree height; used as the local-maximum search radius in pixels.
const crownRadius=h=>Math.min(4,Math.max(1.5,1+0.07*h));

// Treetops in a canopy height grid (row-major, `n`×`n`, `cell` m): pixels at least `minHeight` tall that are the
// highest within their crown radius after a light smoothing. Returns [[col, row, height], …].
export function treetops(chm,n,{cell=1,minHeight=3}={}){
  const s=new Float32Array(n*n);
  for(let r=0;r<n;r++)for(let c=0;c<n;c++){
    let sum=0,w=0;
    for(let dr=-1;dr<=1;dr++)for(let dc=-1;dc<=1;dc++){
      const rr=r+dr,cc=c+dc;
      if(rr<0||cc<0||rr>=n||cc>=n)continue;
      const v=chm[rr*n+cc],k=dr||dc?(dr&&dc?1:2):4;
      if(v>-1){sum+=v*k;w+=k;}
    }
    s[r*n+c]=w?sum/w:-1;
  }
  const out=[];
  for(let r=0;r<n;r++)for(let c=0;c<n;c++){
    const h=s[r*n+c];
    if(!(h>=minHeight))continue;
    const R=Math.round(crownRadius(h)/cell);
    let top=true;
    for(let dr=-R;dr<=R&&top;dr++)for(let dc=-R;dc<=R;dc++){
      if(!dr&&!dc||dr*dr+dc*dc>R*R)continue;
      const rr=r+dr,cc=c+dc;
      if(rr<0||cc<0||rr>=n||cc>=n)continue;
      const v=s[rr*n+cc];
      if(v>h||v===h&&(dr<0||dr===0&&dc<0)){top=false;break;}
    }
    if(top)out.push([c,r,chm[r*n+c]>h?chm[r*n+c]:h]);
  }
  return out;
}

// The height model is a mosaic: each year's file covers the regions flown that year and reads as empty (0)
// elsewhere. A bbox is read from every year and merged by the tallest valid value per pixel, so a route crossing
// several flight years gets all of them. Throws only when no year can be read at all.
export async function readVhm(deps,bbox,res){
  let lastError=null;
  const reads=await Promise.all(VHM_URLS.map(async url=>{try{return await deps.readCog(url,bbox,res);}catch(err){lastError=err;return null;}}));
  const ok=reads.filter(Boolean);
  if(!ok.length)throw lastError;
  const [{width,height}]=ok,data=new Float32Array(width*height).fill(-1);
  for(const r of ok)for(let i=0;i<data.length;i++){const v=r.data[i];if(v>-1&&v<120&&v>data[i])data[i]=v;}
  return{data,width,height};
}

// Fails up front (outside the parallel block reads) when the height model cannot be read at all.
async function checkVhm({proj,line},deps){
  const [e,nn]=toLv95(...proj.toLatLon(...line[Math.floor(line.length/2)]));
  await readVhm(deps,[e-20,nn-20,e+20,nn+20],1);
}

// Real trees along the route from the LiDAR vegetation height model; conifer share from the forest mixture map.
// `readCog(url, [e0, n0, e1, n1], res)` returns {data, width, height} sampled at `res` metres, or null.
// Only the blocks section `sec` owns (bake/sections.js), files named for it.
export async function bakeVhmTrees({proj,line,sec=bakeSection(line)},deps,options={}){
  const o={...TREES_DEFAULTS,...options},{block:T,cell}=o,n=Math.round(T/cell);
  const say=(text,frac)=>deps.onProgress?.({stage:"trees",text,frac});
  const blocks=corridorTiles(line,{size:T,corridor:o.corridor}).filter(([i,j])=>sec.owns([(i+0.5)*T,(j+0.5)*T],o.corridor+T*Math.SQRT1_2));
  const index=segmentIndex(line,100),trees=[];
  if(!blocks.length)return{meta:{trees:0,found:0,corridor:o.corridor},files:{[sec.file("trees-vhm.f32")]:new ArrayBuffer(0)}};
  const toLocal=(e,nn)=>{const [lat,lon]=fromLv95(e,nn);return proj.toLocal(lat,lon);};
  let done=0;
  await checkVhm({proj,line},deps);
  await pool(blocks,4,async([i,j])=>{
    const corners=[[i*T,j*T],[(i+1)*T,j*T],[i*T,(j+1)*T],[(i+1)*T,(j+1)*T]].map(([x,z])=>toLv95(...proj.toLatLon(x,z)));
    const e0=Math.floor(Math.min(...corners.map(c=>c[0])))-2,e1=Math.ceil(Math.max(...corners.map(c=>c[0])))+2;
    const n0=Math.floor(Math.min(...corners.map(c=>c[1])))-2,n1=Math.ceil(Math.max(...corners.map(c=>c[1])))+2;
    const [vhm,mix]=await Promise.all([readVhm(deps,[e0,n0,e1,n1],cell),deps.readCog(MIX_URL,[e0,n0,e1,n1],10).catch(()=>null)]);
    if(!vhm)return;
    const at=(grid,res,e,nn)=>{
      const c=Math.floor((e-e0)/res),r=Math.floor((n1-nn)/res);
      return c<0||r<0||c>=grid.width||r>=grid.height?NaN:grid.data[r*grid.width+c];
    };
    const chm=new Float32Array(n*n);
    for(let r=0;r<n;r++)for(let c=0;c<n;c++){
      const [e,nn]=toLv95(...proj.toLatLon(i*T+(c+0.5)*cell,j*T+(r+0.5)*cell));
      const v=at(vhm,cell,e,nn);
      chm[r*n+c]=v>-1&&v<120?v:-1;
    }
    for(const [c,r,h] of treetops(chm,n,{cell,minHeight:o.minHeight})){
      const x=i*T+(c+0.5)*cell,z=j*T+(r+0.5)*cell,d=index.distance([x,z],o.corridor);
      if(d>o.corridor||d<o.roadClear)continue;
      const [e,nn]=toLv95(...proj.toLatLon(x,z)),share=mix?at(mix,10,e,nn):NaN;
      trees.push([Math.round(x*10)/10,Math.round(z*10)/10,Math.round(h*10)/10,share>=0&&share<=100?share/100:-1,d]);
    }
    if(++done%20===0||done===blocks.length)say(`Finding trees in the LiDAR canopy (${done}/${blocks.length})…`,done/blocks.length);
  });
  trees.sort((a,b)=>a[4]-b[4]);
  const kept=trees.slice(0,Math.ceil(o.maxTrees*sec.share)),f=new Float32Array(kept.length*4);
  // Type is resolved here: forest mixture share where mapped, otherwise -1 lets the runtime pick by altitude.
  kept.forEach((t,k)=>f.set([t[0],t[1],t[2],t[3]<0?-1:(hash(t[0],t[1])<t[3]?TREE.CONIFER:TREE.BROADLEAF)],k*4));
  return{meta:{trees:kept.length,found:trees.length,corridor:o.corridor},files:{[sec.file("trees-vhm.f32")]:f.buffer}};
}

const hash=(x,z)=>{const s=Math.sin(x*12.9898+z*78.233)*43758.5453;return s-Math.floor(s);};

// Coarse canopy for the far view: canopy height (m) and conifer share (%, MIX_UNKNOWN unmapped) on a `cell` m grid
// over the terrain (origin at its north-west corner), filled within `reach` m of the route.
export async function bakeVhmCanopy({proj,line,extent},deps,options={}){
  const o={...CANOPY_DEFAULTS,...options},{block:T,cell}=o,w=Math.ceil(extent[0]/cell),h=Math.ceil(extent[1]/cell);
  const say=(text,frac)=>deps.onProgress?.({stage:"canopy",text,frac});
  await checkVhm({proj,line},deps);
  const height=new Uint8Array(w*h),mixture=new Uint8Array(w*h).fill(MIX_UNKNOWN),x0=-extent[0]/2,z0=-extent[1]/2;
  const blocks=corridorTiles(line,{size:T,corridor:o.reach});
  let done=0;
  await pool(blocks,4,async([i,j])=>{
    const [a,b,c,d]=[[i*T,j*T],[(i+1)*T,j*T],[i*T,(j+1)*T],[(i+1)*T,(j+1)*T]].map(([x,z])=>toLv95(...proj.toLatLon(x,z)));
    const e0=Math.floor(Math.min(a[0],b[0],c[0],d[0]))-cell,e1=Math.ceil(Math.max(a[0],b[0],c[0],d[0]))+cell;
    const n0=Math.floor(Math.min(a[1],b[1],c[1],d[1]))-cell,n1=Math.ceil(Math.max(a[1],b[1],c[1],d[1]))+cell;
    const [vhm,mix]=await Promise.all([readVhm(deps,[e0,n0,e1,n1],cell),deps.readCog(MIX_URL,[e0,n0,e1,n1],cell).catch(()=>null)]);
    if(vhm)for(let r=Math.max(0,Math.floor((j*T-z0)/cell));r<Math.min(h,Math.ceil(((j+1)*T-z0)/cell));r++)
      for(let k=Math.max(0,Math.floor((i*T-x0)/cell));k<Math.min(w,Math.ceil(((i+1)*T-x0)/cell));k++){
        const u=(x0+(k+0.5)*cell-i*T)/T,v=(z0+(r+0.5)*cell-j*T)/T;
        const e=(a[0]*(1-u)+b[0]*u)*(1-v)+(c[0]*(1-u)+d[0]*u)*v,nn=(a[1]*(1-u)+b[1]*u)*(1-v)+(c[1]*(1-u)+d[1]*u)*v;
        const col=Math.floor((e-e0)/cell),row=Math.floor((n1-nn)/cell);
        if(col<0||row<0||col>=vhm.width||row>=vhm.height)continue;
        const hv=vhm.data[row*vhm.width+col];
        if(hv>0&&hv<120)height[r*w+k]=Math.round(hv);
        const mv=mix?.data[row*mix.width+col];
        if(mv>=0&&mv<=100)mixture[r*w+k]=Math.round(mv);
      }
    if(++done%10===0||done===blocks.length)say(`Reading the forest canopy (${done}/${blocks.length})…`,done/blocks.length);
  });
  return{meta:{cell,width:w,height:h,reach:o.reach},files:{"canopy.u8":height.buffer,"canopy-mix.u8":mixture.buffer}};
}
