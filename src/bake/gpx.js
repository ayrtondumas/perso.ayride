export function parseGpx(text,parser){
  const doc=parser.parseFromString(text,"application/xml");
  if(doc.getElementsByTagName("parsererror").length)throw new Error("This file isn’t valid GPX.");
  const tagged=tag=>[...doc.getElementsByTagName(tag)];
  const nodes=tagged("trkpt").length?tagged("trkpt"):tagged("rtept");
  const points=nodes.map(n=>{
    const ele=n.getElementsByTagName("ele")[0];
    return[+n.getAttribute("lat"),+n.getAttribute("lon"),ele?+ele.textContent:null];
  }).filter(p=>Number.isFinite(p[0])&&Number.isFinite(p[1]));
  if(points.length<2)throw new Error("The GPX has no track or route with at least two points.");
  const nameEl=doc.querySelector("metadata > name")||doc.querySelector("trk > name")||doc.querySelector("rte > name");
  const textOf=sel=>doc.querySelector(sel)?.textContent.trim()||"";
  // <type>water</type> rides the track on a lake; a description "A to B" names its start and end.
  const ends=(textOf("metadata > desc")||textOf("trk > desc")).match(/^(.+?) to (.+)$/);
  return{name:nameEl?.textContent.trim()||"GPX course",points,water:/^water$/i.test(textOf("trk > type")),...(ends?{start:ends[1],end:ends[2]}:{})};
}

// A track that rides the same loop several times (a race's laps) reduced to its first lap: the first return within
// `near` m of the start, at least `minLap` m in, after which the rest retraces the lap so far (`share` of the
// remaining points within `tolerance` m of it). Returns {points, laps}; laps is 1 and the track unchanged otherwise.
export function firstLap(points,{minLap=5000,near=80,tolerance=20,share=0.95}={}){
  const [lat0,lon0]=points[0],kx=111320*Math.cos(lat0*Math.PI/180);
  const xy=points.map(([lat,lon])=>[(lon-lon0)*kx,(lat-lat0)*110540]),cum=[0],total=()=>cum[cum.length-1];
  for(let i=1;i<xy.length;i++)cum.push(cum[i-1]+Math.hypot(xy[i][0]-xy[i-1][0],xy[i][1]-xy[i-1][1]));
  const r=i=>Math.hypot(...xy[i]);
  for(let i=1;i<xy.length;i++){
    if(cum[i]<minLap||r(i)>=near)continue;
    while(i+1<xy.length&&r(i+1)<r(i))i++;
    const end=i;
    while(i+1<xy.length&&r(i+1)<near)i++;
    if(total()-cum[end]<minLap)break;
    const index=segmentIndex(xy.slice(0,end+1),100),rest=xy.slice(end+1),step=Math.max(1,Math.floor(rest.length/500));
    let ok=0,n=0;
    for(let k=0;k<rest.length;k+=step){n++;if(index.distance(rest[k],tolerance)<=tolerance)ok++;}
    if(ok>=n*share)return{points:points.slice(0,end+1),laps:Math.round(total()/cum[end])};
  }
  return{points,laps:1};
}

export function bboxOf(points,marginMeters=0){
  const lats=points.map(p=>p[0]),lons=points.map(p=>p[1]);
  const south=Math.min(...lats),north=Math.max(...lats),mid=(south+north)/2;
  const dLat=marginMeters/110540,dLon=marginMeters/(111320*Math.cos(mid*Math.PI/180));
  return{south:south-dLat,west:Math.min(...lons)-dLon,north:north+dLat,east:Math.max(...lons)+dLon};
}

export function polylineLength(line){
  let d=0;
  for(let i=1;i<line.length;i++)d+=Math.hypot(line[i][0]-line[i-1][0],line[i][1]-line[i-1][1]);
  return d;
}

// Even steps along the x/z path; any extra components (e.g. elevation) are interpolated along.
export function resample(line,step){
  const out=[line[0].slice()];
  let carry=0;
  for(let i=1;i<line.length;i++){
    const a=line[i-1],b=line[i],len=Math.hypot(b[0]-a[0],b[1]-a[1]);
    if(len<1e-6)continue;
    let t=step-carry;
    while(t<=len){out.push(a.map((v,k)=>v+(b[k]-v)*t/len));t+=step;}
    carry=len-(t-step);
  }
  const last=line[line.length-1],tail=out[out.length-1];
  if(Math.hypot(last[0]-tail[0],last[1]-tail[1])>step*0.25)out.push(last.slice());
  else out[out.length-1]=last.slice();
  return out;
}

// Box blur repeated `passes` times (≈ gaussian); endpoints stay put.
export function smooth(values,radius,passes=2){
  let a=values.slice();
  for(let p=0;p<passes;p++){
    const b=a.slice();
    for(let i=1;i<a.length-1;i++){
      const lo=Math.max(0,i-radius),hi=Math.min(a.length-1,i+radius);
      let s=0;for(let k=lo;k<=hi;k++)s+=a[k];
      b[i]=s/(hi-lo+1);
    }
    a=b;
  }
  return a;
}

export function smoothLine(line,radius){
  const xs=smooth(line.map(p=>p[0]),radius),zs=smooth(line.map(p=>p[1]),radius);
  return xs.map((x,i)=>[x,zs[i]]);
}

export const isClosed=(line,tol=60)=>Math.hypot(line[0][0]-line[line.length-1][0],line[0][1]-line[line.length-1][1])<tol;

function segDist(px,pz,ax,az,bx,bz){
  const dx=bx-ax,dz=bz-az,l=dx*dx+dz*dz;
  const t=l?Math.max(0,Math.min(1,((px-ax)*dx+(pz-az)*dz)/l)):0;
  return{d:Math.hypot(px-ax-t*dx,pz-az-t*dz),t};
}

// Buckets segments in a grid so "how far is the route" stays cheap for long tracks.
export function segmentIndex(line,cell=100){
  const grid=new Map(),key=(i,j)=>i+","+j;
  for(let s=0;s<line.length-1;s++){
    const [ax,az]=line[s],[bx,bz]=line[s+1];
    const i0=Math.floor(Math.min(ax,bx)/cell),i1=Math.floor(Math.max(ax,bx)/cell);
    const j0=Math.floor(Math.min(az,bz)/cell),j1=Math.floor(Math.max(az,bz)/cell);
    for(let i=i0;i<=i1;i++)for(let j=j0;j<=j1;j++){
      const k=key(i,j);
      if(!grid.has(k))grid.set(k,[]);
      grid.get(k).push(s);
    }
  }
  // Nearest point on the route within `max` meters: {d, seg, t}, or null.
  const nearest=([x,z],max)=>{
    const r=Math.ceil(max/cell),ci=Math.floor(x/cell),cj=Math.floor(z/cell);
    let best=null;
    for(let i=ci-r;i<=ci+r;i++)for(let j=cj-r;j<=cj+r;j++){
      const segs=grid.get(key(i,j));
      if(!segs)continue;
      for(const s of segs){
        const [ax,az]=line[s],[bx,bz]=line[s+1],hit=segDist(x,z,ax,az,bx,bz);
        if(hit.d<=max&&(!best||hit.d<best.d))best={d:hit.d,seg:s,t:hit.t};
      }
    }
    return best;
  };
  return{nearest,distance:(p,max)=>nearest(p,max)?.d??Infinity};
}

// Flattens the heightmap to the road profile within `half` meters, easing back to the terrain by `blend`.
// The grid's first sample sits at `origin` (default: centred on `extent`); pass `index` to reuse a segmentIndex.
export function carveRoad(heights,{w,h,cell,extent,origin=[-extent[0]/2,-extent[1]/2]},line,profile,{half=10,blend=40,index=segmentIndex(line,Math.max(50,cell*4))}={}){
  const reach=half+blend,[ox,oz]=origin;
  let x0=Infinity,x1=-Infinity,z0=Infinity,z1=-Infinity;
  for(const [x,z] of line){x0=Math.min(x0,x);x1=Math.max(x1,x);z0=Math.min(z0,z);z1=Math.max(z1,z);}
  const i0=Math.max(0,Math.floor((x0-reach-ox)/cell)),i1=Math.min(w-1,Math.ceil((x1+reach-ox)/cell));
  const j0=Math.max(0,Math.floor((z0-reach-oz)/cell)),j1=Math.min(h-1,Math.ceil((z1+reach-oz)/cell));
  for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){
    const hit=index.nearest([ox+i*cell,oz+j*cell],reach);
    if(!hit)continue;
    const road=profile[hit.seg]+(profile[hit.seg+1]-profile[hit.seg])*hit.t;
    const u=Math.max(0,Math.min(1,(hit.d-half)/blend)),k=u*u*(3-2*u);
    heights[j*w+i]=road+(heights[j*w+i]-road)*k;
  }
}

// Consecutive pieces of about `chunkMeters`, sharing their end points.
export function routeChunks(line,chunkMeters){
  const chunks=[];let cur=[line[0]],len=0;
  for(let i=1;i<line.length;i++){
    len+=Math.hypot(line[i][0]-line[i-1][0],line[i][1]-line[i-1][1]);
    cur.push(line[i]);
    if(len>=chunkMeters&&i<line.length-1){chunks.push(cur);cur=[line[i]];len=0;}
  }
  if(cur.length>1)chunks.push(cur);
  return chunks;
}

// What a course card shows: length, climbing (from the GPX <ele>, smoothed over ~100 m) and a light outline and
// profile, `n` samples each. Outline x east, y south, in meters from the start.
export function trackSummary(points,{n=96}={}){
  const [lat0,lon0]=points[0],kx=111320*Math.cos(lat0*Math.PI/180);
  const line=points.map(([lat,lon,ele])=>[(lon-lon0)*kx,(lat0-lat)*110540,ele??NaN]);
  const distance=polylineLength(line),laps=firstLap(points).laps;
  const even=resample(line,Math.max(10,distance/2000)),ele=even.map(p=>p[2]);
  const hasEle=ele.every(Number.isFinite);
  let gain=0;
  if(hasEle){const s=smooth(ele,Math.max(1,Math.round(100/Math.max(10,distance/2000))));for(let i=1;i<s.length;i++)gain+=Math.max(0,s[i]-s[i-1]);}
  const pick=k=>even[Math.round(k/(n-1)*(even.length-1))];
  const samples=Array.from({length:n},(_,k)=>pick(k));
  return{distance,gain:hasEle?gain:null,laps,outline:samples.map(p=>[p[0],p[1]]),profile:hasEle?samples.map(p=>p[2]):null};
}
