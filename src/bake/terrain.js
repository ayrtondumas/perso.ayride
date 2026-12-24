export const M_PER_DEG_LAT=110540;
export const M_PER_DEG_LON=111320;
export const HEIGHT_ENCODING={offset:-1000,scale:0.125};
const INF=1e20;

export const decodeTerrarium=(r,g,b)=>r*256+g+b/256-32768;
export const lonToTileX=(lon,z)=>(lon+180)/360*2**z;
export const latToTileY=(lat,z)=>{
  const s=Math.sin(lat*Math.PI/180);
  return(0.5-Math.log((1+s)/(1-s))/(4*Math.PI))*2**z;
};

export function projector({south,west,north,east}){
  const lat0=(south+north)/2,lon0=(west+east)/2,kx=Math.cos(lat0*Math.PI/180)*M_PER_DEG_LON;
  return{
    lat0,lon0,
    extent:[(east-west)*kx,(north-south)*M_PER_DEG_LAT],
    toLocal:(lat,lon)=>[(lon-lon0)*kx,-(lat-lat0)*M_PER_DEG_LAT],
    toLatLon:(x,z)=>[lat0-z/M_PER_DEG_LAT,lon0+x/kx]
  };
}

export function decodeTerrariumImage({width,height,data}){
  const out=new Float32Array(width*height);
  for(let i=0;i<out.length;i++)out[i]=decodeTerrarium(data[i*4],data[i*4+1],data[i*4+2]);
  return{width,height,data:out};
}

function edt1d(f,n,d,v,z){
  let k=0;v[0]=0;z[0]=-INF;z[1]=INF;
  for(let q=1;q<n;q++){
    let s;
    do{const p=v[k];s=((f[q]+q*q)-(f[p]+p*p))/(2*q-2*p);}while(s<=z[k]&&--k>=0);
    k++;v[k]=q;z[k]=s;z[k+1]=INF;
  }
  k=0;
  for(let q=0;q<n;q++){while(z[k+1]<q)k++;const p=v[k];d[q]=(q-p)*(q-p)+f[p];}
}

// Squared-distance transform (Felzenszwalb & Huttenlocher) to the nearest cell where `seed` is set.
export function distanceTo(seed,w,h){
  const g=new Float64Array(w*h),n=Math.max(w,h);
  const f=new Float64Array(n),d=new Float64Array(n),v=new Int32Array(n),z=new Float64Array(n+1);
  for(let i=0;i<w*h;i++)g[i]=seed[i]?0:INF;
  for(let x=0;x<w;x++){
    for(let y=0;y<h;y++)f[y]=g[y*w+x];
    edt1d(f,h,d,v,z);
    for(let y=0;y<h;y++)g[y*w+x]=d[y];
  }
  for(let y=0;y<h;y++){
    for(let x=0;x<w;x++)f[x]=g[y*w+x];
    edt1d(f,w,d,v,z);
    for(let x=0;x<w;x++)g[y*w+x]=Math.sqrt(d[x]);
  }
  return g;
}

// Positive in water (meters to the nearest land), negative on land (meters to the nearest water).
export function shoreDistance(water,w,h,cell){
  const land=water.map(x=>x?0:1);
  const toLand=distanceTo(land,w,h),toWater=distanceTo(water,w,h);
  const out=new Float32Array(w*h);
  for(let i=0;i<w*h;i++)out[i]=water[i]?toLand[i]*cell:-toWater[i]*cell;
  return out;
}

export function floodWater(heights,w,h,level,seedX,seedY){
  const mask=new Uint8Array(w*h),start=seedY*w+seedX;
  if(!(heights[start]<=level))return mask;
  const stack=[start];mask[start]=1;
  while(stack.length){
    const i=stack.pop(),x=i%w,y=(i-x)/w;
    for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]){
      const nx=x+dx,ny=y+dy;
      if(nx<0||ny<0||nx>=w||ny>=h)continue;
      const j=ny*w+nx;
      if(!mask[j]&&heights[j]<=level){mask[j]=1;stack.push(j);}
    }
  }
  return mask;
}

export function sampleBilinear(m,W,H,px,py){
  const x=Math.min(W-1,Math.max(0,px-0.5)),y=Math.min(H-1,Math.max(0,py-0.5));
  const x0=Math.floor(x),y0=Math.floor(y),x1=Math.min(W-1,x0+1),y1=Math.min(H-1,y0+1),fx=x-x0,fy=y-y0;
  const a=m[y0*W+x0],b=m[y0*W+x1],c=m[y1*W+x0],d=m[y1*W+x1];
  return(a*(1-fx)+b*fx)*(1-fy)+(c*(1-fx)+d*fx)*fy;
}

function nudgeIntoWater(sdf,w,h,cell,[x,z],extent,clearance){
  const toPix=([x,z])=>[Math.round((x+extent[0]/2)/cell),Math.round((z+extent[1]/2)/cell)];
  const [px,py]=toPix([x,z]);
  let best=null,bestD=INF;
  const r=Math.ceil(3000/cell);
  for(let dy=-r;dy<=r;dy++)for(let dx=-r;dx<=r;dx++){
    const ix=px+dx,iy=py+dy;
    if(ix<0||iy<0||ix>=w||iy>=h||sdf[iy*w+ix]<clearance)continue;
    const d=dx*dx+dy*dy;
    if(d<bestD){bestD=d;best=[ix,iy];}
  }
  if(!best)throw new Error("Route point "+x.toFixed(0)+","+z.toFixed(0)+" has no open water within 3 km.");
  return[best[0]*cell-extent[0]/2,best[1]*cell-extent[1]/2];
}

function sdfSampler(sdf,w,h,cell,extent){
  return(x,z)=>sampleBilinear(sdf,w,h,(x+extent[0]/2)/cell+0.5,(z+extent[1]/2)/cell+0.5);
}

const shoreGrad=(S,x,z,cell)=>{const e=cell*0.5;return[(S(x+e,z)-S(x-e,z))/(2*e),(S(x,z+e)-S(x,z-e))/(2*e)];};

// Moves `p` along the shore-distance gradient onto the iso-line `level` meters from shore.
export function toShoreLevel(S,p,level,cell=20){
  for(let i=0;i<8;i++){
    const [gx,gz]=shoreGrad(S,p[0],p[1],cell),g2=gx*gx+gz*gz||1e-9,d=S(p[0],p[1])-level;
    p=[p[0]-d*gx/g2,p[1]-d*gz/g2];
    if(Math.abs(d)<0.5)break;
  }
  return p;
}

// Lands a traced route at the shore: it starts and ends `landing` m from shore, easing out to the trace over `ease` m.
export function landAtEnds(S,path,{landing,ease=250,cell=20}){
  const cum=[0];
  for(let i=1;i<path.length;i++)cum.push(cum[i-1]+Math.hypot(path[i][0]-path[i-1][0],path[i][1]-path[i-1][1]));
  const total=cum[cum.length-1],mid=path.filter((_,i)=>cum[i]>ease&&cum[i]<total-ease);
  return[toShoreLevel(S,path[0],landing,cell),...mid,toShoreLevel(S,path[path.length-1],landing,cell)];
}

// Follows the iso-line `offset` meters from shore, from `start` until it comes within reach of `end`.
export function traceShore(S,start,end,{offset,step=20,maxSteps=20000,cell=20}){
  const grad=(x,z)=>shoreGrad(S,x,z,cell);
  const project=p=>toShoreLevel(S,p,offset,cell);
  let p=project(start.slice());
  const goal=project(end.slice());
  const tangent=(q,prev)=>{
    const [gx,gz]=grad(q[0],q[1]),l=Math.hypot(gx,gz)||1;
    let t=[-gz/l,gx/l];
    if(prev?t[0]*prev[0]+t[1]*prev[1]<0:t[0]*(goal[0]-q[0])+t[1]*(goal[1]-q[1])<0)t=[-t[0],-t[1]];
    return t;
  };
  const path=[p];let t=tangent(p,null);
  for(let i=0;i<maxSteps;i++){
    t=tangent(p,t);
    p=project([p[0]+t[0]*step,p[1]+t[1]*step]);
    path.push(p);
    if(Math.hypot(goal[0]-p[0],goal[1]-p[1])<step*1.5){path.push(goal);return path;}
  }
  throw new Error("Shore trace never reached the end point; check that start and end lie on the same shore.");
}

// Resamples Terrarium tiles at `zoom` into a local metric grid over `bbox`, `cell` meters apart.
export async function sampleDem(bbox,{zoom,cell,fetchTile,decodeImage,concurrency=6}){
  const x0=Math.floor(lonToTileX(bbox.west,zoom)),x1=Math.floor(lonToTileX(bbox.east,zoom));
  const y0=Math.floor(latToTileY(bbox.north,zoom)),y1=Math.floor(latToTileY(bbox.south,zoom));
  const T=256,MW=(x1-x0+1)*T,MH=(y1-y0+1)*T,mosaic=new Float32Array(MW*MH);
  const tiles=[];
  for(let ty=y0;ty<=y1;ty++)for(let tx=x0;tx<=x1;tx++)tiles.push([tx,ty]);
  let next=0;
  await Promise.all(Array.from({length:Math.min(concurrency,tiles.length)},async()=>{
    while(next<tiles.length){
      const [tx,ty]=tiles[next++];
      const tile=decodeTerrariumImage(await decodeImage(await fetchTile(zoom,tx,ty)));
      const ox=(tx-x0)*T,oy=(ty-y0)*T;
      for(let y=0;y<T;y++)mosaic.set(tile.data.subarray(y*T,(y+1)*T),(oy+y)*MW+ox);
    }
  }));
  const proj=projector(bbox),[ex,ez]=proj.extent;
  const w=Math.round(ex/cell)+1,h=Math.round(ez/cell)+1,extent=[(w-1)*cell,(h-1)*cell];
  const heights=new Float32Array(w*h);
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const [lat,lon]=proj.toLatLon(i*cell-extent[0]/2,j*cell-extent[1]/2);
    heights[j*w+i]=sampleBilinear(mosaic,MW,MH,(lonToTileX(lon,zoom)-x0)*T,(latToTileY(lat,zoom)-y0)*T);
  }
  return{proj,w,h,extent,heights};
}

export function encodeHeights(heights,datum){
  const {offset,scale}=HEIGHT_ENCODING,out=new Uint16Array(heights.length);
  let minH=INF,maxH=-INF;
  for(let i=0;i<heights.length;i++){
    const r=heights[i]-datum;
    minH=Math.min(minH,r);maxH=Math.max(maxH,r);
    out[i]=Math.max(0,Math.min(65535,Math.round((r-offset)/scale)));
  }
  return{height:out,minHeight:minH,maxHeight:maxH};
}

export async function bake(region,{fetchTile,decodeImage}){
  const {bbox,zoom,metersPerPixel:cell,waterLevel}=region;
  const tol=region.waterTolerance??1;
  const {proj,w,h,extent,heights}=await sampleDem(bbox,{zoom,cell,fetchTile,decodeImage});

  const route=region.route.map(([lat,lon])=>proj.toLocal(lat,lon));
  const sx=Math.round((route[0][0]+extent[0]/2)/cell),sy=Math.round((route[0][1]+extent[1]/2)/cell);
  const water=floodWater(heights,w,h,waterLevel+tol,sx,sy);
  if(!water[sy*w+sx])throw new Error("The first route point is not on water at level "+waterLevel+" m.");
  const sdf=shoreDistance(water,w,h,cell);

  const shelf=region.shelfSlope??0.12,maxDepth=region.maxDepth??100;
  const synthetic=region.bathymetry!=="data";
  for(let i=0;i<w*h;i++){
    if(!water[i])heights[i]=Math.max(heights[i],waterLevel+0.3);
    else{
      const depth=Math.max(0.5,Math.min(maxDepth,sdf[i]*shelf));
      heights[i]=synthetic?waterLevel-depth:Math.min(heights[i],waterLevel-0.5);
    }
  }

  const {height,minHeight:minH,maxHeight:maxH}=encodeHeights(heights,waterLevel);
  const shore=new Int16Array(w*h);
  for(let i=0;i<w*h;i++)shore[i]=Math.max(-32767,Math.min(32767,Math.round(sdf[i])));

  const clearance=region.routeClearance??150;
  let routeLocal=route.map(p=>nudgeIntoWater(sdf,w,h,cell,p,extent,clearance));
  if(region.routeMode==="shore"){
    const S=sdfSampler(sdf,w,h,cell,extent),off=region.shoreOffset??70;
    const traced=traceShore(S,routeLocal[0],routeLocal[routeLocal.length-1],{offset:off,step:20,cell});
    routeLocal=traced.filter((_,i)=>i%5===0||i===traced.length-1);
    if(region.shoreLanding!=null)routeLocal=landAtEnds(S,routeLocal,{landing:region.shoreLanding,ease:region.shoreEase??250,cell});
  }
  const meta={
    id:region.id,name:region.name,width:w,height:h,metersPerPixel:cell,extent,
    center:[proj.lat0,proj.lon0],waterLevel,heightEncoding:HEIGHT_ENCODING,
    minHeight:minH,maxHeight:maxH,
    route:routeLocal.map(p=>p.map(v=>Math.round(v))),
    start:region.start,end:region.end,
    swellScale:region.swellScale??1,windDir:region.windDir??[0,-1],
    attribution:region.attribution
  };
  const sample=(x,z)=>{
    const i=Math.min(w-1,Math.max(0,Math.round((x+extent[0]/2)/cell))),j=Math.min(h-1,Math.max(0,Math.round((z+extent[1]/2)/cell)));
    return heights[j*w+i];
  };
  return{meta,height,shore,proj,sample};
}
