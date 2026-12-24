import * as THREE from "three";
import {ROOF,decodeBuildings} from "./osm-format.js";
import {facadeMaterial} from "./buildings3d.js";

const SINK=3,CHUNK=400;

// The facade shader's kind (as swissBUILDINGS3D's): 0 house, 1 high-rise (past ~8 floors), 4 other.
const kindOf=(b,H)=>H>=26?1:b.roof===ROOF.PYRAMID&&H<12?0:4;
const seedOf=(cx,cz,b)=>{const s=Math.sin(cx*12.9898+cz*78.233+b.wall*3.1+b.roofColor*7.7)*43758.5453;return(s-Math.floor(s))*1000;};

// Walls run with the outside on their front: the ring is turned so its signed area (x east, z south) is negative.
function outward(ring){
  let a=0;for(let i=0,j=ring.length-1;i<ring.length;j=i++)a+=ring[j][0]*ring[i][1]-ring[i][0]*ring[j][1];
  return a>0?ring.slice().reverse():ring;
}

// OSM footprints extruded from the lowest ground point (walls sunk `SINK` m into slopes), pitched roofs a fan to
// the raised centroid (lower pitch on the Riviera), drawn with the swissBUILDINGS3D facade shader in `style`
// (see facadeStyle) and merged into 400 m chunks.
export function createBuildings(data,surfaceAt,{datum=0,style="alpine"}={}){
  const list=decodeBuildings(data),chunks=new Map(),pitch=style==="riviera"?{k:0.2,max:2.6}:{k:0.32,max:4.5};
  for(const b of list){
    let cx=0,cz=0;b.ring.forEach(([x,z])=>{cx+=x;cz+=z;});cx/=b.ring.length;cz/=b.ring.length;
    const key=Math.floor(cx/CHUNK)+","+Math.floor(cz/CHUNK);
    if(!chunks.has(key))chunks.set(key,[]);
    chunks.get(key).push({b,cx,cz});
  }
  const group=new THREE.Group(),material=facadeMaterial(datum,style),ring2=[];
  for(const items of chunks.values()){
    const pos=[],attr=[],org=[],idx=[];
    for(const {b,cx,cz} of items){
      const ring=outward(b.ring),n=ring.length,g=ring.map(([x,z])=>surfaceAt(x,z));
      const ground=Math.min(...g),maxG=Math.max(...g),base=ground-SINK,top=Math.max(maxG+2,ground+b.height+(maxG-ground)*0.5);
      const H=top-ground,kind=kindOf(b,H),seed=seedOf(cx,cz,b);
      const put=(x,y,z)=>{pos.push(x,y,z);attr.push(ground,kind,seed,H);org.push(cx,cz);return pos.length/3-1;};
      const up=(a,c,d)=>{
        const [ax,ay,az]=pos.slice(a*3,a*3+3),[bx,by,bz]=pos.slice(c*3,c*3+3),[ex,ey,ez]=pos.slice(d*3,d*3+3);
        const ny=(bz-az)*(ex-ax)-(bx-ax)*(ez-az);
        if(ny>=0)idx.push(a,c,d);else idx.push(a,d,c);
      };
      const lo=ring.map(([x,z])=>put(x,base,z)),hi=ring.map(([x,z])=>put(x,top,z));
      for(let i=0;i<n;i++){const j=(i+1)%n;idx.push(lo[i],lo[j],hi[i],hi[i],lo[j],hi[j]);}
      const r=ring.map(([x,z])=>put(x,top,z));
      if(b.roof===ROOF.PYRAMID){
        const span=Math.sqrt(Math.abs(THREE.ShapeUtils.area(ring.map(([x,z])=>new THREE.Vector2(x,z)))));
        const apex=put(cx,top+Math.min(pitch.max,span*pitch.k),cz);
        for(let i=0;i<n;i++)up(r[i],r[(i+1)%n],apex);
      }else{
        ring2.length=0;ring.forEach(([x,z])=>ring2.push(new THREE.Vector2(x,z)));
        THREE.ShapeUtils.triangulateShape(ring2,[]).forEach(([a,c,d])=>up(r[a],r[c],r[d]));
      }
    }
    const geo=new THREE.BufferGeometry();
    geo.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));
    geo.setAttribute("aBuild",new THREE.Float32BufferAttribute(attr,4));
    geo.setAttribute("aOrigin",new THREE.Float32BufferAttribute(org,2));
    geo.setIndex(idx);
    geo.computeBoundingSphere();
    const mesh=new THREE.Mesh(geo,material);
    mesh.castShadow=mesh.receiveShadow=true;
    group.add(mesh);
  }
  return{group,count:list.length};
}
