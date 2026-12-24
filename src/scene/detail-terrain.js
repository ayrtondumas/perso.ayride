import * as THREE from "three";
import {terrainMaterial,holeUniforms,MAX_HOLES} from "./terrain.js";
import {HEIGHT_ENCODING} from "../bake/terrain.js";
import {sinkUnderLakes,surveyedLevel,lakeTiles,SHORE_PAD} from "./lakes.js";
import {builtGround} from "./built-ground.js";

// Land cover class → RGBA weights (lawn, vineyard soil, paved, gravel and rock), matching COVER in
// bake/landcover.js; whatever is left (farmland, scrub, unmapped ground) the shader guesses from the photo.
const COVER_WEIGHTS=[[0,0,0,0],[255,0,0,0],[0,0,0,0],[0,255,0,0],[200,0,0,0],[0,0,0,0],[0,0,0,255],[120,0,0,0],[0,0,255,0],[0,0,0,0]];

const PAVED=8,WATER=9;
const ACTIVE=1300,KEEP=1700,BLEND=12,LOW_STRIDE=4,BLOCK=4,SKIRT=1.5,FULL_RES=600,SMOOTH_RADIUS=3,ROAD_EASE=[4.5,7.5,12,18];

// Box blurs (`passes` across then along) over the tile set, reaching into neighbouring tiles so the edge two tiles
// share sees the same neighbourhood from both sides. Running sums. Returns a new array.
export function blurTiles(heights,tiles,n,radius,passes=2){
  const index=new Map(tiles.map(([i,j],k)=>[i+","+j,k])),N=n*n,out=heights.slice(),tmp=new Float32Array(heights.length);
  const far=(src,i,j,c,r)=>{
    if(c<0||c>n-1){const d=c<0?-1:1,k=index.get(i+d+","+j);if(k===undefined)c=c<0?0:n-1;else{i+=d;c-=d*(n-1);}}
    if(r<0||r>n-1){const d=r<0?-1:1,k=index.get(i+","+(j+d));if(k===undefined)r=r<0?0:n-1;else{j+=d;r-=d*(n-1);}}
    return src[index.get(i+","+j)*N+r*n+c];
  };
  const pass=(src,dst,across)=>tiles.forEach(([i,j],k)=>{
    const o=k*N,w=2*radius+1;
    for(let line=0;line<n;line++){
      const get=t=>t>=0&&t<n?src[o+(across?line*n+t:t*n+line)]:across?far(src,i,j,t,line):far(src,i,j,line,t);
      let sum=0;
      for(let t=-radius;t<=radius;t++)sum+=get(t);
      for(let t=0;t<n;t++){
        dst[o+(across?line*n+t:t*n+line)]=sum/w;
        sum+=get(t+radius+1)-get(t-radius);
      }
    }
  });
  for(let p=0;p<passes;p++){pass(out,tmp,true);pass(tmp,out,false);}
  return out;
}

// Heights are stored in steps of `step` m (HEIGHT_ENCODING: 12.5 cm), so gentle ground on the 2 m grid is a flight of
// terraces: stair lines at grazing angles, inked and shaded (bright on snow). Blurred, then every height kept within
// half a step of the stored one: the steps go, the measured relief stays. In place.
export function dequantize(heights,tiles,n,step,smooth=blurTiles(heights,tiles,n,SMOOTH_RADIUS)){
  const half=step/2;
  for(let x=0;x<heights.length;x++)heights[x]=Math.min(heights[x]+half,Math.max(heights[x]-half,smooth[x]));
  return heights;
}

// The bake cuts the road into the ground (flat 4.5 m either side of the line, eased back over 8 m: carveRoad
// in swiss-stages.js). That crease zigzags along the 2 m grid and is inked as stacked stair lines beside the road.
// Between ROAD_EASE[0] and ROAD_EASE[3] m from the line the ground eases into a wide blur of itself; the road's own
// flat stays. Distances come from stamping each segment's band onto the shared lattice (never a route search per
// vertex). In place.
export function softenRoadEdges(heights,tiles,n,cell,T,line,smooth=null){
  if(!line||line.length<2)return heights;
  const [a0,a1,b0,b1]=ROAD_EASE,reach=b1,dist=new Map(),N=n*n,key=(gx,gz)=>gx*4194304+gz;
  // Only the segments passing over these tiles.
  const on=new Set(tiles.map(([i,j])=>i+","+j)),over=(x,z)=>on.has(Math.floor(x/T)+","+Math.floor(z/T));
  for(let s=0;s+1<line.length;s++){
    const [ax,az]=line[s],[bx,bz]=line[s+1],dx=bx-ax,dz=bz-az,len2=dx*dx+dz*dz||1;
    if(!over(ax-reach,az-reach)&&!over(ax+reach,az-reach)&&!over(ax-reach,az+reach)&&!over(ax+reach,az+reach)&&!over(bx-reach,bz-reach)&&!over(bx+reach,bz-reach)&&!over(bx-reach,bz+reach)&&!over(bx+reach,bz+reach)&&!over(ax,az)&&!over(bx,bz))continue;
    const gx0=Math.floor((Math.min(ax,bx)-reach)/cell),gx1=Math.ceil((Math.max(ax,bx)+reach)/cell);
    const gz0=Math.floor((Math.min(az,bz)-reach)/cell),gz1=Math.ceil((Math.max(az,bz)+reach)/cell);
    for(let gz=gz0;gz<=gz1;gz++)for(let gx=gx0;gx<=gx1;gx++){
      const x=gx*cell,z=gz*cell,t=Math.max(0,Math.min(1,((x-ax)*dx+(z-az)*dz)/len2)),d=Math.hypot(x-ax-dx*t,z-az-dz*t);
      if(d>reach)continue;
      const k=key(gx,gz),old=dist.get(k);
      if(old===undefined||d<old)dist.set(k,d);
    }
  }
  smooth??=blurTiles(heights,tiles,n,SMOOTH_RADIUS);
  const per=T/cell;
  const ease=(e0,e1,d)=>{const u=Math.max(0,Math.min(1,(d-e0)/(e1-e0)));return u*u*(3-2*u);};
  tiles.forEach(([i,j],k)=>{
    for(let r=0;r<n;r++)for(let c=0;c<n;c++){
      const d=dist.get(key(i*per+c,j*per+r));
      if(d===undefined)continue;
      const w=ease(a0,a1,d)*(1-ease(b0,b1,d)),x=k*N+r*n+c;
      if(w>0)heights[x]+=(smooth[x]-heights[x])*w;
    }
  });
  return heights;
}

// Fine terrain tiles (swissALTI3D) along the route. Every tile is always drawn, at 8 m from far away and at full
// resolution (own imagery and land cover) near the rider, so anything placed on surfaceAt stays on what is drawn.
// Outer tile edges ease into the base surface, which is masked out under all tiles.
// Tiles come in batches (`addTiles`, a course's sections as they are baked); each keeps its stored heights and is
// smoothed again, with its neighbours, whenever a neighbour or a lake over it comes in (`setLakes`).
// `onImagery(image, [x, z, width, depth])` hears about each tile photo as it loads.
export function createDetailTerrain({size,cell:spacing,waterLevel,base,fallbackImagery,onImagery=null,route=null,extent=null,detail=null,heights=null,resolve=null,cover=null}){
  const T=size??detail.size,cell=spacing??detail.cell,n=Math.round(T/cell)+1,steps=Math.round(BLEND/cell),N=n*n,tiles=new Map(),key=(i,j)=>i+","+j;
  let lakes=[];

  // Same triangle split as the meshes, so anything placed with it sits exactly on the drawn surface.
  function surfaceAt(x,z){
    const i=Math.floor(x/T),j=Math.floor(z/T),t=tiles.get(key(i,j));
    if(!t)return null;
    const fx=(x-i*T)/cell,fz=(z-j*T)/cell,c=Math.min(n-2,Math.floor(fx)),r=Math.min(n-2,Math.floor(fz)),tx=fx-c,tz=fz-r,h=t.H;
    const a=h[r*n+c],b=h[r*n+c+1],cc=h[(r+1)*n+c],d=h[(r+1)*n+c+1];
    return tx+tz<=1?a+(b-a)*tx+(cc-a)*tz:d+(cc-d)*(1-tx)+(b-d)*(1-tz);
  }

  // Tile i, j's stored heights in metres (before smoothing, lakes and edges), sunk under the lakes over it.
  const stored=t=>{
    const h=t.enc?Float32Array.from(t.raw,v=>v*t.enc.scale+t.enc.offset):t.raw.slice();
    const near=lakes.filter(l=>l.box[2]+SHORE_PAD>=t.i*T&&l.box[0]-SHORE_PAD<=(t.i+1)*T&&l.box[3]+SHORE_PAD>=t.j*T&&l.box[1]-SHORE_PAD<=(t.j+1)*T);
    if(near.length)sinkUnderLakes(h,{w:n,h:n,cell,origin:[t.i*T,t.j*T]},near,{datum:waterLevel,bank:true});
    return h;
  };
  const neighbours=t=>{
    const out=[];
    for(let di=-1;di<=1;di++)for(let dj=-1;dj<=1;dj++){const u=tiles.get(key(t.i+di,t.j+dj));if(u&&u!==t)out.push(u);}
    return out;
  };

  // Heights of `list` again from what is stored: smoothed over them and their neighbours (the blur reaches across
  // tile edges), road edges softened, open edges eased into the base terrain.
  function settle(list){
    const ctx=new Set(list);
    for(const t of list)for(const u of neighbours(t))ctx.add(u);
    const all=[...ctx],at=all.map(t=>[t.i,t.j]),h=new Float32Array(all.length*N);
    all.forEach((t,k)=>h.set(stored(t),k*N));
    const smooth=blurTiles(h,at,n,SMOOTH_RADIUS);
    dequantize(h,at,n,HEIGHT_ENCODING.scale,smooth);
    softenRoadEdges(h,at,n,cell,T,route,smooth);
    all.forEach((t,k)=>{
      if(!list.includes(t))return;
      const H=h.slice(k*N,(k+1)*N),{i,j}=t,open=[!tiles.has(key(i-1,j)),!tiles.has(key(i+1,j)),!tiles.has(key(i,j-1)),!tiles.has(key(i,j+1))];
      if(open.some(Boolean))for(let r=0;r<n;r++)for(let c=0;c<n;c++){
        const d=Math.min(open[0]?c:Infinity,open[1]?n-1-c:Infinity,open[2]?r:Infinity,open[3]?n-1-r:Infinity);
        if(d>steps)continue;
        const u=d/steps,w=u*u*(3-2*u),b=base.surfaceAt(i*T+c*cell,j*T+r*cell);
        H[r*n+c]=b+(H[r*n+c]-b)*w;
      }
      t.H=H;
    });
  }

  const group=new THREE.Group(),loader=new THREE.TextureLoader(),live=new Map();

  // Base terrain hidden under every tile: a mask over the tile grid of the whole course.
  const span=extent??[64*T,64*T],i0=Math.floor(-span[0]/2/T)-1,j0=Math.floor(-span[1]/2/T)-1;
  const mw=Math.ceil(span[0]/T)+3,mh=Math.ceil(span[1]/T)+3,mask=new Uint8Array(mw*mh*4);
  const maskTex=new THREE.DataTexture(mask,mw,mh);
  maskTex.magFilter=maskTex.minFilter=THREE.NearestFilter;
  const remask=()=>{
    for(const t of tiles.values()){const a=t.i-i0,b=t.j-j0;if(a>=0&&b>=0&&a<mw&&b<mh)mask[(b*mw+a)*4]=255;}
    maskTex.needsUpdate=true;
    base.setMask?.(maskTex,[i0,j0],[mw,mh],T);
  };

  const lowHoles=holeUniforms(),lowMat=terrainMaterial({waterLevel,overview:fallbackImagery?.overview,detail:fallbackImagery?.detail,holes:lowHoles});
  const stride=[LOW_STRIDE,2,1].find(d=>(n-1)%d===0),m=(n-1)/stride+1,blocks=new Map();
  const blockKey=t=>key(Math.floor(t.i/BLOCK),Math.floor(t.j/BLOCK));
  // The 8 m stand-in for every tile of a block of BLOCK × BLOCK tiles.
  function buildBlock(bk){
    const old=blocks.get(bk);
    if(old){group.remove(old);old.geometry.dispose();}
    const list=[...tiles.values()].filter(t=>blockKey(t)===bk);
    const pos=new Float32Array(list.length*m*m*3),idx=new Uint32Array(list.length*(m-1)*(m-1)*6);
    list.forEach((t,q)=>{
      const {i,j,H:h}=t,o=q*m*m;
      for(let r=0;r<m;r++)for(let c=0;c<m;c++)pos.set([i*T+c*stride*cell,h[r*stride*n+c*stride],j*T+r*stride*cell],(o+r*m+c)*3);
      let w=q*(m-1)*(m-1)*6;
      for(let r=0;r<m-1;r++)for(let c=0;c<m-1;c++){const a=o+r*m+c,b=a+1,cc=a+m,d=cc+1;idx.set([a,cc,b,b,cc,d],w);w+=6;}
    });
    const g=new THREE.BufferGeometry();
    g.setAttribute("position",new THREE.BufferAttribute(pos,3));g.setIndex(new THREE.BufferAttribute(idx,1));
    g.computeVertexNormals();g.computeBoundingSphere();
    const mesh=new THREE.Mesh(g,lowMat);
    blocks.set(bk,mesh);group.add(mesh);
  }

  let shared=null;
  const sharedIndex=()=>{
    if(shared)return shared;
    const idx=new Uint32Array((n-1)*(n-1)*6);let q=0;
    for(let r=0;r<n-1;r++)for(let c=0;c<n-1;c++){const a=r*n+c,b=a+1,cc=a+n,d=cc+1;idx.set([a,cc,b,b,cc,d],q);q+=6;}
    return shared=new THREE.BufferAttribute(idx,1);
  };

  // Grid (every `stride` vertices) plus a short skirt hanging from its edges, hiding cracks where it meets
  // coarser neighbours.
  const skirtIndex=new Map();
  const skirtedIndex=(stride=1)=>{
    if(skirtIndex.has(stride))return skirtIndex.get(stride);
    const grid=stride===1?sharedIndex().array:strideGrid(stride),edges=edgeRing(),E=edges.length,quads=E/stride;
    const idx=new Uint32Array(grid.length+quads*6);
    idx.set(grid);
    for(let q=0;q<quads;q++){
      const e=q*stride,f=(e+stride)%E,v=edges[e],w=edges[f],sv=n*n+e,sw=n*n+f;
      idx.set([v,sv,w,w,sv,sw],grid.length+q*6);
    }
    const a=new THREE.BufferAttribute(idx,1);skirtIndex.set(stride,a);
    return a;
  };
  const strideGrid=stride=>{
    const m=(n-1)/stride,idx=new Uint32Array(m*m*6);let q=0;
    for(let r=0;r<n-1;r+=stride)for(let c=0;c<n-1;c+=stride){const a=r*n+c,b=a+stride,cc=a+stride*n,d=cc+stride;idx.set([a,cc,b,b,cc,d],q);q+=6;}
    return idx;
  };
  // Past FULL_RES m a tile keeps its photo and full-resolution normals but draws every other vertex (4 m cells).
  const coarse=(n-1)%2===0?2:1;
  const fitIndex=(mesh,t)=>{
    const stride=Math.hypot((t.i+0.5)*T-lastX,(t.j+0.5)*T-lastZ)<FULL_RES?1:coarse,idx=skirtedIndex(stride);
    if(mesh.geometry.index!==idx)mesh.geometry.setIndex(idx);
  };
  let ring=null;
  const edgeRing=()=>{
    if(ring)return ring;
    ring=[];
    for(let c=0;c<n-1;c++)ring.push(c);
    for(let r=0;r<n-1;r++)ring.push(r*n+n-1);
    for(let c=n-1;c>0;c--)ring.push((n-1)*n+c);
    for(let r=n-1;r>0;r--)ring.push(r*n);
    return ring;
  };

  // Height at grid (c, r) of tile (i, j), reaching one sample into the neighbouring tile (edges are shared).
  const gridHeight=(i,j,c,r)=>{
    if(c<0&&tiles.has(key(i-1,j))){i--;c+=n-1;}else if(c>n-1&&tiles.has(key(i+1,j))){i++;c-=n-1;}
    if(r<0&&tiles.has(key(i,j-1))){j--;r+=n-1;}else if(r>n-1&&tiles.has(key(i,j+1))){j++;r-=n-1;}
    const t=tiles.get(key(i,j));
    return !t||c<0||r<0||c>n-1||r>n-1?null:t.H[r*n+c];
  };
  const slope=(a,b,h0)=>((b??h0)-(a??h0))/(((a!=null)+(b!=null))*cell);

  // The full-resolution mesh of a tile near the rider; its photo is loaded once and kept while the tile is live.
  function shape(t){
    const {i,j,H:h}=t,edges=edgeRing(),pos=new Float32Array((n*n+edges.length)*3),nrm=new Float32Array(pos.length);
    for(let r=0;r<n;r++)for(let c=0;c<n;c++)pos.set([i*T+c*cell,h[r*n+c],j*T+r*cell],(r*n+c)*3);
    // Normals from the heights across tile edges: summed from the triangles, an edge row would lean towards its
    // skirt, a line along every tile seam (the snow thinned there).
    for(let r=0;r<n;r++)for(let c=0;c<n;c++){
      const h0=h[r*n+c],sx=slope(gridHeight(i,j,c-1,r),gridHeight(i,j,c+1,r),h0),sz=slope(gridHeight(i,j,c,r-1),gridHeight(i,j,c,r+1),h0);
      const l=Math.hypot(sx,1,sz);
      nrm.set([-sx/l,1/l,-sz/l],(r*n+c)*3);
    }
    edges.forEach((v,e)=>{
      pos.set([pos[v*3],pos[v*3+1]-SKIRT,pos[v*3+2]],(n*n+e)*3);
      nrm.copyWithin((n*n+e)*3,v*3,v*3+3);
    });
    const g=new THREE.BufferGeometry();
    g.setAttribute("position",new THREE.BufferAttribute(pos,3));
    g.setAttribute("normal",new THREE.BufferAttribute(nrm,3));
    g.setIndex(skirtedIndex());
    g.computeBoundingSphere();
    return g;
  }
  const material=(t,own)=>{
    const overview=own?{texture:own,rect:new THREE.Vector4(t.i*T,t.j*T,T,T)}:fallbackImagery?.overview;
    const ct=coverTexture(t);
    const mat=terrainMaterial({waterLevel,overview,detail:own?overview:fallbackImagery?.detail,cover:ct&&{...ct,rect:new THREE.Vector4(t.i*T,t.j*T,T,T)}});
    mat.side=THREE.DoubleSide;
    mat.userData.cover=ct;
    return mat;
  };
  async function build(t){
    let own=null;
    if(t.image){
      own=await loader.loadAsync(t.image()).catch(()=>null);
      if(own){own.colorSpace=THREE.SRGBColorSpace;own.anisotropy=16;own.flipY=false;own.needsUpdate=true;onImagery?.(own.image,[t.i*T,t.j*T,T,T]);}
    }
    const mesh=new THREE.Mesh(shape(t),material(t,own));
    mesh.receiveShadow=true;
    mesh.userData.texture=own;
    return mesh;
  }

  // Cover weights per tile, plus a water mask (rivers: lakes are drawn as flat water over sunk ground anyway).
  const coverTexture=t=>{
    if(!t.cover)return null;
    const m=t.coverSize,src=t.cover,rgba=new Uint8Array(m*m*4),built=t.built;
    let wet=null;
    for(let i=0;i<m*m;i++){
      rgba.set(built?.[i]?COVER_WEIGHTS[PAVED]:COVER_WEIGHTS[src[i]]||COVER_WEIGHTS[0],i*4);
      if(src[i]===WATER)(wet??=new Uint8Array(m*m))[i]=255;
    }
    const tex=(data,format)=>{const x=new THREE.DataTexture(data,m,m,format);x.magFilter=x.minFilter=THREE.LinearFilter;x.needsUpdate=true;return x;};
    return{texture:tex(rgba),water:wet&&tex(wet,THREE.RedFormat)};
  };
  const disposeMaterial=mat=>{mat.dispose();mat.userData.cover?.texture.dispose();mat.userData.cover?.water?.dispose();};
  const dispose=mesh=>{mesh.geometry.dispose();disposeMaterial(mesh.material);mesh.userData.texture?.dispose();};

  function holes(){
    const rects=[...live.entries()].filter(([,e])=>e.mesh).map(([k])=>{const t=tiles.get(k);return[t.i*T,t.j*T,(t.i+1)*T,(t.j+1)*T];});
    rects.slice(0,MAX_HOLES).forEach((r,q)=>lowHoles.uHoles.value[q].set(...r));
    lowHoles.uHoleCount.value=Math.min(MAX_HOLES,rects.length);
  }

  // After heights or cover changed: the 8 m blocks of `list`, and the live meshes of `list` (heights) or `covers`.
  function refresh(list,{covers=[]}={}){
    new Set(list.map(blockKey)).forEach(buildBlock);
    for(const t of list){const e=live.get(t.key);if(e?.mesh){const old=e.mesh.geometry;e.mesh.geometry=shape(t);old.dispose();fitIndex(e.mesh,t);}}
    for(const t of covers){const e=live.get(t.key);if(e?.mesh){const old=e.mesh.material;e.mesh.material=material(t,e.mesh.userData.texture);disposeMaterial(old);}}
  }

  let lastX=Infinity,lastZ=Infinity;
  const api={
    group,surfaceAt,
    get size(){return T;},get cell(){return cell;},
    has:(i,j)=>tiles.has(key(i,j)),
    // A batch of tiles: {tiles, heights (all tiles' grids one after the other: u16 with `encoding`, else metres),
    // imagery (per tile, 0 = no photo), image(t): tile t's photo}.
    addTiles({tiles:list,heights:hs,encoding=null,imagery=[],image=null}){
      const added=[];
      list.forEach(([i,j],t)=>{
        const k=key(i,j);
        if(tiles.has(k))return;
        const tile={i,j,key:k,raw:hs.subarray(t*N,(t+1)*N),enc:encoding,H:null,image:imagery[t]&&image?()=>image(t):null,cover:null,coverSize:0,built:null};
        tiles.set(k,tile);added.push(tile);
      });
      if(!added.length)return;
      const touched=new Set(added);
      for(const t of added)for(const u of neighbours(t))touched.add(u);
      settle([...touched]);
      remask();refresh([...touched]);
      lastX=Infinity;
    },
    // Land cover classes for tiles (`tiles` as in bake/landcover.js, `data` their rasters of `cell` m one after
    // the other).
    setCover({tiles:list,data,cell:cc}){
      const m=Math.round(T/cc),changed=[];
      list.forEach(([i,j],t)=>{const tile=tiles.get(key(i,j));if(!tile)return;tile.cover=data.subarray(t*m*m,(t+1)*m*m);tile.coverSize=m;changed.push(tile);});
      refresh([],{covers:changed});
    },
    // Ground under buildings (decodeBuildings3d lists) paved: see builtGround.
    addBuilt(list,coverCell,only=null){
      const keys=only&&new Set(only.map(([i,j])=>key(i,j)));
      const all=[...tiles.values()].filter(t=>t.cover&&(!keys||keys.has(t.key))),masks=builtGround(list,{tiles:all.map(t=>[t.i,t.j]),size:T,cell:coverCell}),changed=[];
      all.forEach((t,k)=>{const m=masks(k);if(!m)return;if(!t.built)t.built=m;else for(let x=0;x<m.length;x++)t.built[x]|=m[x];changed.push(t);});
      refresh([],{covers:changed});
    },
    // The prepared lakes (prepareLakes). Returns the tiles the ones that changed reach, for `resettle` (a big lake
    // reaches hundreds: they can be sunk a few at a time).
    setLakes(list,changed=list){
      lakes=list;
      const keys=new Set();
      for(const l of changed)for(const k of lakeTiles(l,T))if(tiles.has(k))keys.add(k);
      return[...keys].map(k=>tiles.get(k));
    },
    // Tiles smoothed and sunk again from what is stored (after setLakes).
    resettle(list){if(list.length){settle(list);refresh(list);}},

    // The photos of the tiles drawn in full now, with their rects.
    images(){return[...live.values()].filter(e=>e.mesh?.userData.texture).map(e=>({image:e.mesh.userData.texture.image,rect:e.rect}));},
    // Call with the rider position; only re-plans after moving 40 m.
    update(x,z){
      if(Math.hypot(x-lastX,z-lastZ)<40)return;
      lastX=x;lastZ=z;
      const dist=t=>Math.hypot((t.i+0.5)*T-x,(t.j+0.5)*T-z);
      const want=[...tiles.values()].filter(t=>dist(t)<ACTIVE).sort((a,b)=>dist(a)-dist(b)).slice(0,MAX_HOLES),wanted=new Set(want.map(t=>t.key));
      for(const [k,e] of live)if(dist(tiles.get(k))>KEEP||!wanted.has(k)&&live.size>MAX_HOLES){
        if(e.mesh){group.remove(e.mesh);dispose(e.mesh);}
        e.dead=true;live.delete(k);
      }
      for(const t of want)if(!live.has(t.key)){
        const e={mesh:null,dead:false,rect:[t.i*T,t.j*T,T,T]};live.set(t.key,e);
        build(t).then(mesh=>{
          if(e.dead){dispose(mesh);return;}
          e.mesh=mesh;fitIndex(mesh,t);group.add(mesh);holes();
        });
      }
      for(const [k,e] of live)if(e.mesh)fitIndex(e.mesh,tiles.get(k));
      holes();
    }
  };
  // A whole tile set at once (as before sections): `detail` {size, cell, tiles, imagery}, `heights` in metres.
  if(detail&&heights){
    api.addTiles({tiles:detail.tiles,heights,imagery:detail.imagery??[],image:resolve&&(t=>resolve(`detail-${t}.jpg`))});
    if(cover)api.setCover({tiles:detail.tiles,data:cover.data,cell:cover.cell});
  }
  return api;
}
