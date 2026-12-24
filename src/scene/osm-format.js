export const ROOF={FLAT:0,PYRAMID:1};
// A tree's type in the baked files; -1 lets the runtime pick (by altitude, or a palm on a Riviera seafront).
export const TREE={BROADLEAF:0,CONIFER:1,PALM:2,UNKNOWN:-1};

// [count, then per building: n, height, roof, wall, roofColor, x0, z0, x1, z1, ...]
export function encodeBuildings(list){
  const size=1+list.reduce((s,b)=>s+5+b.ring.length*2,0),f=new Float32Array(size);
  let k=0;f[k++]=list.length;
  for(const b of list){
    f[k++]=b.ring.length;f[k++]=b.height;f[k++]=b.roof;f[k++]=b.wall;f[k++]=b.roofColor;
    for(const [x,z] of b.ring){f[k++]=x;f[k++]=z;}
  }
  return f;
}

export function decodeBuildings(f){
  const n=f[0],out=[];let k=1;
  for(let i=0;i<n;i++){
    const len=f[k++],b={height:f[k++],roof:f[k++],wall:f[k++],roofColor:f[k++],ring:[]};
    for(let j=0;j<len;j++)b.ring.push([f[k++],f[k++]]);
    out.push(b);
  }
  return out;
}
