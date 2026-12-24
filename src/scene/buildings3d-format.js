export const KIND={HOUSE:0,TALL:1,OPEN:2,SACRED:3,OTHER:4};

const align4=n=>(n+3)&~3;

// Header Uint32 [count, verts, tris]; per building Float32 [ox, oz, vStart, vCount, tStart, tCount, kind, seed];
// then Int16 vertices in cm relative to (ox, lowest point, oz), then Uint16 per-building triangle indices.
export function encodeBuildings3d(list){
  const verts=list.reduce((s,b)=>s+b.positions.length/3,0),tris=list.reduce((s,b)=>s+b.indices.length/3,0);
  const headBytes=12+list.length*32,vertBytes=align4(verts*6),size=headBytes+vertBytes+align4(tris*6);
  const buf=new ArrayBuffer(size),head=new Uint32Array(buf,0,3),meta=new Float32Array(buf,12,list.length*8);
  const V=new Int16Array(buf,headBytes,verts*3),I=new Uint16Array(buf,headBytes+vertBytes,tris*3);
  head.set([list.length,verts,tris]);
  let v=0,t=0;
  list.forEach((b,k)=>{
    const n=b.positions.length/3,m=b.indices.length/3;
    meta.set([b.origin[0],b.origin[1],v,n,t,m,b.kind,b.seed],k*8);
    for(let i=0;i<n*3;i++)V[v*3+i]=Math.max(-32767,Math.min(32767,Math.round(b.positions[i]*100)));
    I.set(b.indices,t*3);
    v+=n;t+=m;
  });
  return buf;
}

export function decodeBuildings3d(buf){
  const head=new Uint32Array(buf,0,3),[count,verts,tris]=head,headBytes=12+count*32;
  const meta=new Float32Array(buf,12,count*8),V=new Int16Array(buf,headBytes,verts*3),I=new Uint16Array(buf,headBytes+align4(verts*6),tris*3);
  const out=[];
  for(let k=0;k<count;k++){
    const [ox,oz,vStart,vCount,tStart,tCount,kind,seed]=meta.subarray(k*8,k*8+8);
    const positions=new Float32Array(vCount*3);
    for(let i=0;i<vCount*3;i++)positions[i]=V[vStart*3+i]/100;
    out.push({origin:[ox,oz],kind,seed,positions,indices:I.subarray(tStart*3,(tStart+tCount)*3)});
  }
  return out;
}

// Welds a triangle soup [x,h,z,…] into an indexed building relative to its lowest point and bbox centre.
export function weldBuilding(soup,{kind,seed}){
  let x0=Infinity,x1=-Infinity,z0=Infinity,z1=-Infinity,h0=Infinity;
  for(let i=0;i<soup.length;i+=3){x0=Math.min(x0,soup[i]);x1=Math.max(x1,soup[i]);h0=Math.min(h0,soup[i+1]);z0=Math.min(z0,soup[i+2]);z1=Math.max(z1,soup[i+2]);}
  const ox=(x0+x1)/2,oz=(z0+z1)/2,map=new Map(),pos=[],idx=[];
  for(let i=0;i<soup.length;i+=3){
    const p=[soup[i]-ox,soup[i+1]-h0,soup[i+2]-oz],key=p.map(v=>Math.round(v*100)).join(",");
    if(!map.has(key)){map.set(key,pos.length/3);pos.push(...p);}
    idx.push(map.get(key));
  }
  const clean=[];
  for(let t=0;t<idx.length;t+=3)if(idx[t]!==idx[t+1]&&idx[t+1]!==idx[t+2]&&idx[t]!==idx[t+2])clean.push(idx[t],idx[t+1],idx[t+2]);
  return{origin:[ox,oz],kind,seed,positions:Float32Array.from(pos),indices:Uint16Array.from(clean),bbox:[x0,z0,x1,z1]};
}
