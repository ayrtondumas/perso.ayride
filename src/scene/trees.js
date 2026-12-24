import * as THREE from "three";
import {mergeGeometries} from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {TREE} from "./osm-format.js";
import {segmentIndex} from "../bake/gpx.js";
import {broadleafCards,coniferCards,palmCards,pineCards,cardTreeMaterial,leafPattern} from "./card-trees.js";
import {createLod,lodPatch,squareDistance} from "./lod.js";

const BARK=new THREE.Color("#4a3626");
const WHITE=new THREE.Color(1,1,1);
const LEAVES=["#3f5a24","#4d6a2a","#5b7330","#7a7a2c","#9a7a2a","#a8662a"].map(c=>new THREE.Color(c));
const NEEDLES=["#22381f","#2a4426","#1e331d","#30492b"].map(c=>new THREE.Color(c));
// The Riviera: evergreen broadleaves (holm oak, olive, plane), umbrella pines, palms.
const EVERGREEN=["#3b5326","#46602b","#566b33","#6d7a4a","#4a5d33"].map(c=>new THREE.Color(c));
const PINE_NEEDLES=["#2f4a26","#38552b","#2a4022","#3d5a2e"].map(c=>new THREE.Color(c));
// Palms carry their green in the fronds themselves (FROND), so the per-tree tint stays light and the trunk stays bark.
const FRONDS=["#ffffff","#e6ecdc","#f2eee2","#dde4d2"].map(c=>new THREE.Color(c));
const FROND=new THREE.Color("#55752f");
const PALM_BARK=new THREE.Color("#8a5f38");

function painted(geo,color){
  const g=geo.index?geo.toNonIndexed():geo,n=g.attributes.position.count,c=new Float32Array(n*3);
  for(let i=0;i<n;i++)c.set([color.r,color.g,color.b],i*3);
  g.setAttribute("color",new THREE.BufferAttribute(c,3));
  g.deleteAttribute("uv");
  return g;
}

// Unit-height trees: scaled per instance to the baked height.
function broadleaf(){
  const trunk=new THREE.CylinderGeometry(0.03,0.045,0.4,4).translate(0,0.2,0);
  const crown=new THREE.IcosahedronGeometry(0.34,0).scale(1,0.9,1).translate(0,0.66,0);
  return mergeGeometries([painted(trunk,BARK),painted(crown,WHITE)]);
}
function conifer(){
  const trunk=new THREE.CylinderGeometry(0.025,0.04,0.25,4).translate(0,0.125,0);
  const low=new THREE.ConeGeometry(0.22,0.55,6).translate(0,0.42,0);
  const high=new THREE.ConeGeometry(0.15,0.45,6).translate(0,0.78,0);
  return mergeGeometries([painted(trunk,BARK),painted(low,WHITE),painted(high,WHITE)]);
}
// Fronds as arching strips from the crown, `n` of them, `segments` each.
function fronds(n,top,segments){
  const pos=[];
  for(let i=0;i<n;i++){
    const a=i/n*Math.PI*2,young=i%4===0,lift=young?0.85:0.4,len=young?0.38:0.56,droop=young?0.2:0.5,dx=Math.cos(a),dz=Math.sin(a),px=-dz,pz=dx;
    const at=s=>[dx*len*s*(1-0.18*s),top+len*(Math.sin(lift)*s-droop*s*s),dz*len*s*(1-0.18*s)],w=s=>0.08*Math.sin(Math.PI*(s*0.85+0.08));
    for(let k=0;k<segments;k++){
      const s0=k/segments,s1=(k+1)/segments,p0=at(s0),p1=at(s1),w0=w(s0),w1=w(s1);
      const q=[[p0[0]-px*w0,p0[1],p0[2]-pz*w0],[p1[0]-px*w1,p1[1],p1[2]-pz*w1],[p1[0]+px*w1,p1[1],p1[2]+pz*w1],[p0[0]+px*w0,p0[1],p0[2]+pz*w0]];
      for(const j of [0,1,2,0,2,3])pos.push(...q[j]);
    }
  }
  const g=new THREE.BufferGeometry();g.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));g.computeVertexNormals();
  return g;
}
function palm(){
  const trunk=new THREE.CylinderGeometry(0.03,0.045,0.84,5).translate(0,0.42,0);
  return mergeGeometries([painted(trunk,PALM_BARK),painted(fronds(10,0.84,3),FROND)]);
}
function pine(){
  const trunk=new THREE.CylinderGeometry(0.025,0.04,0.78,4).translate(0,0.39,0);
  const crown=new THREE.IcosahedronGeometry(0.5,1).scale(1,0.3,1).translate(0,0.82,0);
  const lobe=new THREE.IcosahedronGeometry(0.3,0).scale(1,0.4,1).translate(0.16,0.74,-0.1);
  return mergeGeometries([painted(trunk,BARK),painted(crown,WHITE),painted(lobe,WHITE)]);
}
const farPalm=()=>mergeGeometries([painted(new THREE.CylinderGeometry(0.03,0.04,0.84,3).translate(0,0.42,0),PALM_BARK),painted(fronds(6,0.84,1),FROND)]);
const farPine=()=>mergeGeometries([painted(new THREE.CylinderGeometry(0.03,0.04,0.74,3).translate(0,0.37,0),BARK),painted(new THREE.OctahedronGeometry(0.5,0).scale(1,0.3,1).translate(0,0.8,0),WHITE)]);

// Far shapes: one closed crown reaching the ground, no trunk.
const farBroadleaf=()=>painted(new THREE.OctahedronGeometry(1,0).scale(0.36,0.48,0.36).translate(0,0.48,0),WHITE);
const farConifer=()=>painted(new THREE.ConeGeometry(0.24,1,4,1,true).translate(0,0.5,0),WHITE);

// Cards within NEAR m of the rider (VIEW_REACH× that inside the field of view), cross-dissolving into low-poly
// over BAND m; cheaper shapes past MID.
const CHUNK=400,VISIBLE=5000,NEAR=250,VIEW_REACH=2.6,BAND=40,MID=1200;
// Crown diameter of the unit trees; neighbouring LiDAR treetops cap it so dense forest grows tall and narrow.
const CROWN=0.75,NEIGHBOUR=10;

// OSM trees (and orchard/hedge plants) outside the LiDAR corridor plus the LiDAR trees inside it.
export function mergeTrees(osm,vhm,line,corridor,plants=null){
  if(!vhm)return plants?.length?Float32Array.from([...(osm||[]),...plants]):osm;
  const index=segmentIndex(line,100),keep=[];
  for(const src of [osm,plants])for(let i=0;src&&i<src.length;i+=4)if(index.distance([src[i],src[i+1]],corridor)>corridor)keep.push(...src.subarray(i,i+4));
  const out=new Float32Array(keep.length+vhm.length);
  out.set(keep);out.set(vhm,keep.length);
  return out;
}

// Distance from each tree to its nearest neighbour (Infinity beyond `radius`).
export function neighbourDistances(data,radius){
  const n=data.length/4,grid=new Map(),out=new Float32Array(n).fill(Infinity),key=(i,j)=>i*100003+j;
  for(let k=0;k<n;k++){
    const g=key(Math.floor(data[k*4]/radius),Math.floor(data[k*4+1]/radius));
    if(!grid.has(g))grid.set(g,[]);
    grid.get(g).push(k);
  }
  for(let k=0;k<n;k++){
    const x=data[k*4],z=data[k*4+1],i=Math.floor(x/radius),j=Math.floor(z/radius);
    let best=radius*radius;
    for(let di=-1;di<=1;di++)for(let dj=-1;dj<=1;dj++)for(const m of grid.get(key(i+di,j+dj))||[]){
      if(m===k)continue;
      const d=(data[m*4]-x)**2+(data[m*4+1]-z)**2;
      if(d<best)best=d;
    }
    if(best<radius*radius)out[k]=Math.sqrt(best);
  }
  return out;
}

// Type -1 (no forest mixture data) is chosen by altitude: more conifers higher up.
const coniferShare=alt=>alt<700?0.25:alt<1000?0.55:0.85;

// What each tree is drawn as: broadleaf, conifer (spruce), palm, umbrella pine.
const SHAPE={BROADLEAF:0,CONIFER:1,PALM:2,PINE:3};
// Crown width over height: [min, spread], and the floor neighbouring trees can narrow it to.
const WIDTH=[[0.55,0.3,0.3],[0.42,0.16,0.36],[0.5,0.25,0.5],[1.0,0.3,0.8]];

// Instanced trees in 400 m chunks so off-screen and far chunks are skipped. On the "riviera" (see facadeStyle)
// conifers are umbrella pines, broadleaves evergreen, and untagged trees on the seafront (`nearSea`) palms.
export function createTrees(data,surfaceAt,{datum=0,style="alpine",nearSea=()=>false}={}){
  const n=data.length/4,chunks=new Map(),nn=neighbourDistances(data,NEIGHBOUR),riviera=style==="riviera";
  const lod=createLod({reach:VIEW_REACH}),wind={value:0},near=sh=>lodPatch(sh,lod,{to:NEAR,band:BAND});
  const mats=["broadleaf","conifer",null,"conifer"].map(kind=>{
    const m=new THREE.MeshStandardMaterial({vertexColors:true,flatShading:true,roughness:0.95,side:kind?THREE.FrontSide:THREE.DoubleSide}),leaves=kind&&leafPattern(kind);
    m.onBeforeCompile=sh=>{lodPatch(sh,lod,{from:NEAR,band:BAND});leaves?.(sh);};
    m.customProgramCacheKey=()=>"tree-lowpoly-"+(kind??"palm");
    return m;
  });
  const cardMats=["broadleaf","conifer","palm","conifer"].map(kind=>cardTreeMaterial(kind,{wind,extend:near}));
  const mid=[broadleaf(),conifer(),palm(),pine()],far=[farBroadleaf(),farConifer(),farPalm(),farPine()];
  const cards=[broadleafCards(BARK),coniferCards(BARK),palmCards(PALM_BARK,FROND),pineCards(BARK)];
  const palettes=riviera?[EVERGREEN,NEEDLES,FRONDS,PINE_NEEDLES]:[LEAVES,NEEDLES,FRONDS,PINE_NEEDLES];
  const needle=riviera?SHAPE.PINE:SHAPE.CONIFER;
  let seed=12345;const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
  for(let i=0;i<n;i++){
    const x=data[i*4],z=data[i*4+1],h=data[i*4+2],y=surfaceAt(x,z),type=data[i*4+3];
    const shape=type===TREE.PALM||type<0&&riviera&&nearSea(x,z)?SHAPE.PALM:type===TREE.CONIFER||type<0&&rnd()<coniferShare(y+datum)?needle:SHAPE.BROADLEAF;
    const key=Math.floor(x/CHUNK)+","+Math.floor(z/CHUNK);
    if(!chunks.has(key))chunks.set(key,{cx:(Math.floor(x/CHUNK)+0.5)*CHUNK,cz:(Math.floor(z/CHUNK)+0.5)*CHUNK,items:[[],[],[],[]]});
    chunks.get(key).items[shape].push([x,y,z,h,nn[i]]);
  }
  const group=new THREE.Group(),m4=new THREE.Matrix4(),q=new THREE.Quaternion(),p=new THREE.Vector3(),s=new THREE.Vector3(),up=new THREE.Vector3(0,1,0);
  const parts=[];
  for(const c of chunks.values())c.items.forEach((list,type)=>{
    if(!list.length)return;
    const mesh=new THREE.InstancedMesh(mid[type],mats[type],list.length),pal=palettes[type],[w0,spread,floor]=WIDTH[type];
    list.forEach(([x,y,z,h,d],k)=>{
      const w=Math.min(h*(w0+rnd()*spread),Math.max(h*floor,d*1.3/CROWN));
      p.set(x,y-0.3,z);q.setFromAxisAngle(up,rnd()*6.283);s.set(w,h,w);
      mesh.setMatrixAt(k,m4.compose(p,q,s));
      mesh.setColorAt(k,pal[Math.floor(rnd()*pal.length)]);
    });
    mesh.instanceMatrix.needsUpdate=true;if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;
    mesh.computeBoundingSphere();
    const card=new THREE.InstancedMesh(cards[type],cardMats[type],list.length);
    card.instanceMatrix=mesh.instanceMatrix;card.instanceColor=mesh.instanceColor;card.boundingSphere=mesh.boundingSphere;
    card.visible=false;
    group.add(mesh,card);parts.push({mesh,card,type,cx:c.cx,cz:c.cz});
  });
  return{
    group,count:n,
    update(x,z,t=0,camera=null){
      lod.update(x,z,camera);wind.value=t;
      for(const c of parts){
        const d=squareDistance(x,z,c.cx,c.cz,CHUNK);
        c.mesh.visible=d<VISIBLE;
        c.mesh.geometry=d>MID?far[c.type]:mid[c.type];
        c.card.visible=d<NEAR*VIEW_REACH;
      }
    }
  };
}
