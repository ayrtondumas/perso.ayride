const MARGIN_PER_M=0.25,MIN_MARGIN=1,MAX_MARGIN=6,OFFSET=50000,SPAN=100000;

// Ground the aerial photos paint roofs on: each building's footprint (its triangles seen from above) grown by a
// margin rising with its height, since the photos lean tall buildings sideways. `list` from decodeBuildings3d;
// `tiles`, `size` and `cell` as the land cover raster. Returns k → Uint8Array (1 = built) per detail tile, or null.
export function builtGround(list,{tiles,size,cell}){
  const n=Math.round(size/cell),index=new Map(tiles.map(([i,j],k)=>[i+","+j,k])),masks=new Map();
  const key=(gx,gz)=>(gx+OFFSET)*SPAN+gz+OFFSET;
  const mark=(gx,gz)=>{
    const i=Math.floor(gx/n),j=Math.floor(gz/n),k=index.get(i+","+j);
    if(k===undefined)return;
    let m=masks.get(k);
    if(!m)masks.set(k,m=new Uint8Array(n*n));
    m[(gz-j*n)*n+gx-i*n]=1;
  };
  for(const {origin:[ox,oz],positions:p,indices} of list){
    let top=0;for(let v=1;v<p.length;v+=3)top=Math.max(top,p[v]);
    const cells=new Set(),X=v=>ox+p[v*3],Z=v=>oz+p[v*3+2];
    for(let v=0;v<p.length/3;v++)cells.add(key(Math.floor(X(v)/cell),Math.floor(Z(v)/cell)));
    for(let t=0;t<indices.length;t+=3){
      const [a,b,c]=[indices[t],indices[t+1],indices[t+2]],ax=X(a),az=Z(a),bx=X(b),bz=Z(b),cx=X(c),cz=Z(c);
      const area=(bx-ax)*(cz-az)-(bz-az)*(cx-ax);
      if(Math.abs(area)<1e-3)continue;
      const g0=Math.floor(Math.min(ax,bx,cx)/cell),g1=Math.floor(Math.max(ax,bx,cx)/cell);
      const h0=Math.floor(Math.min(az,bz,cz)/cell),h1=Math.floor(Math.max(az,bz,cz)/cell);
      for(let gx=g0;gx<=g1;gx++)for(let gz=h0;gz<=h1;gz++){
        const x=(gx+0.5)*cell,z=(gz+0.5)*cell;
        const w0=((bx-x)*(cz-z)-(bz-z)*(cx-x))/area,w1=((cx-x)*(az-z)-(cz-z)*(ax-x))/area;
        if(w0>=0&&w1>=0&&w0+w1<=1)cells.add(key(gx,gz));
      }
    }
    const r=Math.min(MAX_MARGIN,Math.max(MIN_MARGIN,top*MARGIN_PER_M))/cell,R=Math.ceil(r),grown=new Set();
    for(const k of cells){
      const gx=Math.floor(k/SPAN)-OFFSET,gz=k%SPAN-OFFSET;
      for(let dx=-R;dx<=R;dx++)for(let dz=-R;dz<=R;dz++)if(dx*dx+dz*dz<=(r+0.5)**2)grown.add(key(gx+dx,gz+dz));
    }
    for(const k of grown)mark(Math.floor(k/SPAN)-OFFSET,k%SPAN-OFFSET);
  }
  return k=>masks.get(k)??null;
}
