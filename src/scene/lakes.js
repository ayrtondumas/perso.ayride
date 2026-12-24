import * as THREE from "three";
import {segmentIndex} from "../bake/gpx.js";
import {shoreDistance} from "../bake/terrain.js";

// [count, then per lake: points, level, x0, z0, x1, z1, …]
export function decodeLakes(f){
  const out=[];let k=1;
  for(let i=0;i<f[0];i++){
    const n=f[k++],level=f[k++],ring=[];
    for(let j=0;j<n;j++)ring.push([f[k++],f[k++]]);
    out.push({level,ring});
  }
  return out;
}

export function encodeLakes(list){
  const f=[list.length];
  for(const {level,ring} of list){f.push(ring.length,level);for(const [x,z] of ring)f.push(x,z);}
  return new Float32Array(f);
}

const RIPPLES=/* glsl */`
  vec2 wp=mod(vLWorld.xz,512.0);
  float t=uTime*0.6;
  vec2 g=vec2(sin(wp.x*0.31+t)+sin(wp.x*0.83-wp.y*0.47+t*1.7)*0.6+sin(wp.y*1.9+t*2.3)*0.25,
              sin(wp.y*0.37-t*1.2)+sin(wp.y*0.91+wp.x*0.53+t*1.3)*0.6+sin(wp.x*2.1-t*2.1)*0.25);
  float fade=1.0-smoothstep(80.0,900.0,length(vLWorld-cameraPosition));
  normal=normalize(normal+(viewMatrix*vec4(g.x*0.06*fade,0.0,g.y*0.06*fade,0.0)).xyz);
`;

const boxOf=ring=>{
  let x0=Infinity,z0=Infinity,x1=-Infinity,z1=-Infinity;
  for(const [x,z] of ring){x0=Math.min(x0,x);x1=Math.max(x1,x);z0=Math.min(z0,z);z1=Math.max(z1,z);}
  return[x0,z0,x1,z1];
};
// Even-odd point-in-ring test. A big outline (the Léman has tens of thousands of points, tested for millions of
// terrain cells) gets its edges bucketed into z bands once, so a test only visits the edges crossing its row.
const BAND=10,bands=new WeakMap();
function bandsOf(ring){
  let b=bands.get(ring);
  if(b)return b;
  let z0=Infinity,z1=-Infinity;
  for(const p of ring){z0=Math.min(z0,p[1]);z1=Math.max(z1,p[1]);}
  const list=Array.from({length:Math.floor((z1-z0)/BAND)+1},()=>[]);
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const a=Math.min(ring[i][1],ring[j][1]),c=Math.max(ring[i][1],ring[j][1]);
    for(let k=Math.floor((a-z0)/BAND);k<=Math.floor((c-z0)/BAND);k++)list[k].push(i,j);
  }
  bands.set(ring,b={z0,list});
  return b;
}
const inRing=(x,z,ring)=>{
  const {z0,list}=bandsOf(ring),edges=list[Math.floor((z-z0)/BAND)];
  if(!edges)return false;
  let inside=false;
  for(let e=0;e<edges.length;e+=2){
    const [xi,zi]=ring[edges[e]],[xj,zj]=ring[edges[e+1]];
    if((zi>z)!==(zj>z)&&x<(xj-xi)*(z-zi)/(zj-zi)+xi)inside=!inside;
  }
  return inside;
};
// Closest distance between two outlines' points, kept per pair (lakes are prepared again as a course comes in).
const gaps=new WeakMap();
const minGap=(a,b)=>{
  let m=gaps.get(a);
  if(!m)gaps.set(a,m=new WeakMap());
  if(m.has(b))return m.get(b);
  let d=Infinity;for(const [x,z] of a)for(const [u,v] of b)d=Math.min(d,(x-u)**2+(z-v)**2);
  m.set(b,Math.sqrt(d));
  return Math.sqrt(d);
};

// The lowest route height ([x, z, y] points, absolute) on or within `reach` m of the lake, or Infinity.
function lowestRouteNear(lake,route,reach){
  const {ring,box}=lake;
  let low=Infinity;
  for(const [x,z,y] of route){
    if(y>=low||x<box[0]-reach||x>box[2]+reach||z<box[1]-reach||z>box[3]+reach)continue;
    if(inRing(x,z,ring)||shoreIndex(lake).distance([x,z],reach)<=reach)low=y;
  }
  return low;
}

// The water surface a lidar terrain model recorded inside the ring: the height most samples share (within
// `tolerance` m), when at least `share` of at least `min` samples do; null where the ring is not flat enough
// (not covered, or a terrain model that does not flatten water). `detail`: {size, cell, tiles} 2 m tiles; `heights`
// all their grids one after the other, or k → tile k's grid.
export function surveyedLevel(ring,{size:T,cell,tiles},heights,{step=3,tolerance=0.3,share=0.5,min=50,decode=v=>v}={}){
  const box=boxOf(ring),n=Math.round(T/cell)+1,hs=[];
  const tile=typeof heights==="function"?heights:k=>heights.subarray(k*n*n,(k+1)*n*n);
  tiles.forEach(([i,j],k)=>{
    if((i+1)*T<box[0]||i*T>box[2]||(j+1)*T<box[1]||j*T>box[3])return;
    const h=tile(k);
    for(let r=0;r<n;r+=step)for(let c=0;c<n;c+=step){
      const x=i*T+c*cell,z=j*T+r*cell;
      if(x>=box[0]&&x<=box[2]&&z>=box[1]&&z<=box[3]&&inRing(x,z,ring))hs.push(decode(h[r*n+c]));
    }
  });
  if(hs.length<min)return null;
  hs.sort((a,b)=>a-b);
  let best=0,at=0;
  for(let a=0,b=0;b<hs.length;b++){while(hs[b]-hs[a]>2*tolerance)a++;if(b-a+1>best){best=b-a+1;at=a;}}
  return best>=hs.length*share?hs[at+(best>>1)]:null;
}

// Keys "i,j" of the `size` m tiles a lake reaches: those its outline passes within `pad` m of, and those inside it.
export function lakeTiles({ring,box},size,pad=SHORE_PAD){
  const keys=new Set(),r=Math.ceil(pad/size)+1;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const [ax,az]=ring[j],[bx,bz]=ring[i],steps=Math.max(1,Math.ceil(Math.hypot(bx-ax,bz-az)/(size/4)));
    for(let t=0;t<=steps;t++){
      const x=ax+(bx-ax)*t/steps,z=az+(bz-az)*t/steps;
      for(let di=-r;di<=r;di++)for(let dj=-r;dj<=r;dj++){
        const ti=Math.floor(x/size)+di,tj=Math.floor(z/size)+dj;
        const dx=Math.max(ti*size-x,0,x-(ti+1)*size),dz=Math.max(tj*size-z,0,z-(tj+1)*size);
        if(dx*dx+dz*dz<=pad*pad)keys.add(ti+","+tj);
      }
    }
  }
  for(let i=Math.floor(box[0]/size);i<=Math.floor(box[2]/size);i++)for(let j=Math.floor(box[1]/size);j<=Math.floor(box[3]/size);j++)
    if(!keys.has(i+","+j)&&inRing((i+0.5)*size,(j+0.5)*size,ring))keys.add(i+","+j);
  return keys;
}

// Lakes whose outlines touch (OSM often splits one lake into several areas) share one level: the lowest, so the
// water never floats above a shore, or the lowest measured one when a part was surveyed. `surveyed(lake)` gives a measured level (absolute) where one exists; the baked
// one comes from shore heights, which overshoot on steep banks. A lake next to the `route` is also kept
// `clearance` m below the lowest route point within `reach` m: the route never runs underwater.
export function prepareLakes(data,{touch=25,route=null,reach=60,clearance=1,surveyed=null}={}){
  const lakes=(Array.isArray(data)?data:decodeLakes(data)).map(l=>({...l,box:boxOf(l.ring)})),parent=lakes.map((_,i)=>i);
  for(const l of lakes){
    const level=surveyed?.(l);
    if(level!=null)Object.assign(l,{level,surveyed:true});
    if(route)l.level=Math.min(l.level,lowestRouteNear(l,route,reach)-clearance);
  }
  const root=i=>parent[i]===i?i:(parent[i]=root(parent[i]));
  for(let i=0;i<lakes.length;i++)for(let j=i+1;j<lakes.length;j++){
    const a=lakes[i].box,b=lakes[j].box;
    if(a[2]+touch<b[0]||b[2]+touch<a[0]||a[3]+touch<b[1]||b[3]+touch<a[1])continue;
    if(minGap(lakes[i].ring,lakes[j].ring)<=touch)parent[root(i)]=root(j);
  }
  const low=new Map(),surveyedLow=new Map();
  lakes.forEach((l,i)=>{
    const r=root(i);low.set(r,Math.min(low.get(r)??Infinity,l.level));
    if(l.surveyed)surveyedLow.set(r,Math.min(surveyedLow.get(r)??Infinity,l.level));
  });
  return lakes.map((l,i)=>({...l,level:surveyedLow.get(root(i))??low.get(root(i)),surveyed:surveyedLow.has(root(i))}));
}

export const SHORE_PAD=30,SHORE_DROP=4;
const shoreIndex=lake=>lake.shore??=segmentIndex(lake.ring.concat([lake.ring[0]]),50);

// Lidar bank heights near the water sink smoothly: `depth` at the water line, nothing `RAMP` m above it, so the
// shoreline is a clean line on the water instead of steps between sunk and dry cells.
const RAMP=1;
const ramp=(v,water,depth)=>{const t=Math.min(1,Math.max(0,(water+RAMP-v)/RAMP));return Math.max(water-depth,v-depth*t*t*(3-2*t));};

// Sinks a height grid (n×m cells of `cell` m, first sample at `origin`) below each lake's water, so the terrain's
// own uneven lake surface never shows through the flat water. Within `pad` m outside the outline, terrain that is
// at water level (the DEM's lake reaches past OSM's outline, or fills the gap between two touching areas) sinks too;
// createLakes puts water over exactly those spots. With `bank` (a lidar grid), a surveyed lake keeps the dry bank
// inside its outline (a reservoir below full) instead of flattening it under the water.
export function sinkUnderLakes(heights,{w,h,cell,origin},lakes,{datum=0,depth=1.5,pad=SHORE_PAD,bank=false}={}){
  const [ox,oz]=origin;
  for(const lake of lakes){
    const {ring,box,level}=lake,water=level-datum,floor=water-depth;
    const c0=Math.max(0,Math.floor((box[0]-pad-ox)/cell)),c1=Math.min(w-1,Math.ceil((box[2]+pad-ox)/cell));
    const r0=Math.max(0,Math.floor((box[1]-pad-oz)/cell)),r1=Math.min(h-1,Math.ceil((box[3]+pad-oz)/cell));
    if(c0>c1||r0>r1)continue;
    for(let r=r0;r<=r1;r++)for(let c=c0;c<=c1;c++){
      const i=r*w+c,x=ox+c*cell,z=oz+r*cell;
      if(heights[i]<=floor)continue;
      const inside=inRing(x,z,ring);
      if(bank&&lake.surveyed){
        if(heights[i]<water+RAMP&&(inside||heights[i]>water-SHORE_DROP&&shoreIndex(lake).distance([x,z],pad)<=pad))heights[i]=ramp(heights[i],water,depth);
      }else if(inside)heights[i]=floor;
      else if(heights[i]<water+0.5&&heights[i]>water-SHORE_DROP&&shoreIndex(lake).distance([x,z],pad)<=pad)heights[i]=floor;
    }
  }
}

// Water cells around a lake's outline where the terrain is not a drop below the water (e.g. a dam's outer face).
// Cells are found by walking the outline (not scanning the lake's box, which for the Léman is millions of cells).
function shoreCells(lake,{datum,surfaceAt,pad,cell}){
  const {ring,level}=lake,water=level-datum,pos=[],seen=new Set(),r=Math.ceil(pad/cell);
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const [ax,az]=ring[j],[bx,bz]=ring[i],steps=Math.max(1,Math.ceil(Math.hypot(bx-ax,bz-az)/cell));
    for(let t=0;t<=steps;t++){
      const px=ax+(bx-ax)*t/steps,pz=az+(bz-az)*t/steps,ci=Math.floor(px/cell),cj=Math.floor(pz/cell);
      for(let di=-r;di<=r;di++)for(let dj=-r;dj<=r;dj++){
        const key=(ci+di)*100003+(cj+dj),x=(ci+di)*cell,z=(cj+dj)*cell,cx=x+cell/2,cz=z+cell/2;
        if(seen.has(key)||(cx-px)**2+(cz-pz)**2>pad*pad)continue;
        seen.add(key);
        if(inRing(cx,cz,ring))continue;
        const g=surfaceAt?surfaceAt(cx,cz):water;
        if(g<water-SHORE_DROP||g>water+3)continue;
        pos.push(x,0,z, x,0,z+cell, x+cell,0,z, x+cell,0,z, x,0,z+cell, x+cell,0,z+cell);
      }
    }
  }
  return pos;
}

// Lakes sharing a level (prepareLakes joins touching areas), as [{level, lakes, box, area}], largest first.
export function lakeGroups(lakes){
  const by=new Map();
  for(const l of lakes){
    const key=l.level.toFixed(2);
    if(!by.has(key))by.set(key,{level:l.level,lakes:[],box:[Infinity,Infinity,-Infinity,-Infinity],area:0});
    const g=by.get(key);
    g.lakes.push(l);
    g.box=[Math.min(g.box[0],l.box[0]),Math.min(g.box[1],l.box[1]),Math.max(g.box[2],l.box[2]),Math.max(g.box[3],l.box[3])];
    let a=0;for(let i=0,j=l.ring.length-1;i<l.ring.length;j=i++)a+=l.ring[j][0]*l.ring[i][1]-l.ring[i][0]*l.ring[j][1];
    g.area+=Math.abs(a)/2;
  }
  return[...by.values()].sort((a,b)=>b.area-a.area);
}

// Signed distance to the shore of a lake group (m, positive on water) on a grid over its box plus `pad`, at most
// `maxSize` cells a side: what the open-water shader needs to mask itself to the lakes and calm down near shore.
// Rows are filled by scanline (crossings of the ring edges), so even the Léman's outline stays fast.
// `wet(x, z)`: whether ground just outside the outline sits at water level (sunk shore cells, see shoreCells), which
// then counts as water too.
export function lakeShoreGrid({lakes,box},{pad=120,maxSize=4096,minCell=4,wet=null}={}){
  const x0=box[0]-pad,z0=box[1]-pad,cell=Math.max(minCell,(box[2]-box[0]+2*pad)/maxSize,(box[3]-box[1]+2*pad)/maxSize);
  const w=Math.ceil((box[2]-box[0]+2*pad)/cell),h=Math.ceil((box[3]-box[1]+2*pad)/cell),water=new Uint8Array(w*h);
  for(const {ring} of lakes){
    const {z0:bz,list}=bandsOf(ring);
    for(let r=0;r<h;r++){
      const z=z0+(r+0.5)*cell,edges=list[Math.floor((z-bz)/BAND)];
      if(!edges)continue;
      const xs=[];
      for(let e=0;e<edges.length;e+=2){
        const [xi,zi]=ring[edges[e]],[xj,zj]=ring[edges[e+1]];
        if((zi>z)!==(zj>z))xs.push((xj-xi)*(z-zi)/(zj-zi)+xi);
      }
      xs.sort((a,b)=>a-b);
      for(let k=0;k+1<xs.length;k+=2)
        for(let c=Math.max(0,Math.ceil((xs[k]-x0)/cell-0.5));c<=Math.min(w-1,Math.floor((xs[k+1]-x0)/cell-0.5));c++)water[r*w+c]^=1;
    }
  }
  let data=shoreDistance(water,w,h,cell);
  if(wet){
    let grown=0;
    for(let i=0;i<w*h;i++)if(data[i]<0&&data[i]>-SHORE_PAD&&wet(x0+(i%w+0.5)*cell,z0+(Math.floor(i/w)+0.5)*cell)){water[i]=1;grown++;}
    if(grown)data=shoreDistance(water,w,h,cell);
  }
  return{data,w,h,rect:[x0,z0,w*cell,h*cell]};
}

// Point-in-lake test with a bbox prefilter, for keeping generated trees off the water.
// The level of the lake at (x, z), or null on land.
export function lakeLevelAt(lakes){
  return(x,z)=>lakes.find(({ring,box})=>x>=box[0]&&x<=box[2]&&z>=box[1]&&z<=box[3]&&inRing(x,z,ring))?.level??null;
}

export function lakeTest(lakes){
  return(x,z)=>lakes.some(({ring,box})=>x>=box[0]&&x<=box[2]&&z>=box[1]&&z<=box[3]&&inRing(x,z,ring));
}

// Lakes as flat water at their shore level: glossy, so they mirror the sky environment, with moving ripples.
// The outline is filled, plus shore cells (see shoreCells) so neighbouring areas of one lake join seamlessly.
// `from`: the lakes this replaces (more came in); a lake whose outline and level stayed keeps its meshes, the
// others' are disposed.
export function createLakes(lakes,{datum=0,surfaceAt=null,pad=SHORE_PAD,cell=5,from=null}={}){
  const group=new THREE.Group(),uniforms=from?.uniforms??{uTime:{value:0}};
  const kept=new Map();
  for(const m of [...(from?.group.children??[])]){
    const k=m.userData.ring,list=kept.get(k)??[];list.push(m);kept.set(k,list);from.group.remove(m);
  }
  const mat=from?.material??new THREE.MeshStandardMaterial({color:0x1c4d5c,roughness:0.06,metalness:0.1,envMapIntensity:1.3});
  if(!from){mat.defines={NO_SNOW:""};
  mat.onBeforeCompile=sh=>{
    sh.uniforms.uTime=uniforms.uTime;
    sh.vertexShader=sh.vertexShader.replace("#include <common>","#include <common>\nvarying vec3 vLWorld;")
      .replace("#include <begin_vertex>","#include <begin_vertex>\nvLWorld=(modelMatrix*vec4(transformed,1.0)).xyz;");
    sh.fragmentShader=sh.fragmentShader.replace("#include <common>","#include <common>\nvarying vec3 vLWorld;\nuniform float uTime;")
      .replace("#include <normal_fragment_maps>","#include <normal_fragment_maps>\n"+RIPPLES);
  };}
  for(const lake of lakes){
    const {level,ring}=lake,old=kept.get(ring);
    if(old&&Math.abs(old[0].userData.level-level)<0.005){old.forEach(m=>group.add(m));kept.delete(ring);continue;}
    const shape=new THREE.Shape(ring.map(([x,z])=>new THREE.Vector2(x,-z)));
    const g=new THREE.ShapeGeometry(shape).rotateX(-Math.PI/2);
    const mesh=new THREE.Mesh(g,mat);
    mesh.position.y=level-datum+0.25;mesh.receiveShadow=true;mesh.userData.level=level;mesh.userData.ring=ring;
    group.add(mesh);
    const cells=shoreCells(lake,{datum,surfaceAt,pad,cell});
    if(cells.length){
      const sg=new THREE.BufferGeometry();
      sg.setAttribute("position",new THREE.Float32BufferAttribute(cells,3));
      sg.setAttribute("normal",new THREE.Float32BufferAttribute(new Float32Array(cells.length).map((_,i)=>i%3===1?1:0),3));
      const shore=new THREE.Mesh(sg,mat);
      shore.position.y=mesh.position.y;shore.receiveShadow=true;shore.userData.level=level;shore.userData.ring=ring;
      group.add(shore);
    }
  }
  for(const list of kept.values())list.forEach(m=>m.geometry.dispose());
  return{
    group,material:mat,uniforms,
    update(t){uniforms.uTime.value=t;},
    // Hides the flat water of the lakes at `level` (drawn by the open-water shader instead); null shows all.
    hideLevel(level){for(const m of group.children)m.visible=level==null||Math.abs(m.userData.level-level)>0.005;}
  };
}
