import * as THREE from "three";
import {createLod,lodPatch,squareDistance} from "./lod.js";
import {leafPattern,vineCards,cardTreeMaterial} from "./card-trees.js";
import {dryStone} from "./masonry.js";

// Plants within PLANTS m of the rider (VIEW_REACH× that in view), cross-dissolving over BAND m into row blocks, which
// show to VISIBLE m. Plant meshes are only built for chunks near the rider (at most BUILDS per update), split into
// CELL m meshes so only nearby, on-screen ones are drawn, and freed once the chunk falls FREE m behind.
const CHUNK=400,CELL=100,PLANTS=200,VIEW_REACH=1.8,BAND=30,VISIBLE=3000,WALLS=2500,FREE=300,BUILDS=2,SPACING=1,POSTS=5,HEIGHT=1.75;
// Vineyards keep nearly one colour through the season: a vine green, parcels only slightly lighter or darker.
const PARCELS=[["#7e8c33","#86913a","#8f9640"],["#7a8a32","#829038","#8b953e"],["#83903a","#8b943f","#939a45"]].map(p=>p.map(c=>new THREE.Color(c)));
const WOOD=new THREE.Color("#4a3424"),STONE=new THREE.Color("#9c958a");

function painted(geo,color){
  const g=geo.index?geo.toNonIndexed():geo,n=g.attributes.position.count,c=new Float32Array(n*3);
  for(let i=0;i<n;i++)c.set([color.r,color.g,color.b],i*3);
  g.setAttribute("color",new THREE.BufferAttribute(c,3));
  g.deleteAttribute("uv");g.deleteAttribute("normal");
  return g;
}

// Trellis post, one every POSTS m along a row.
const post=()=>painted(new THREE.BoxGeometry(0.07,1.9,0.07).translate(0,0.9,0),new THREE.Color("#8d8a80"));

// A row seen from afar: two sides and a top along local z (no ends or bottom), 6 triangles.
function rowBlock(){
  const b=0.25,t=0.17,h=HEIGHT,quad=(a,c,d,e)=>[...a,...c,...d,...a,...d,...e];
  const side=x=>[[x,0,-0.5],[x*t/b,h,-0.5],[x*t/b,h,0.5],[x,0,0.5]];
  const [l,r]=[side(-b),side(b)];
  const pos=[...quad(l[0],l[3],l[2],l[1]),...quad(r[0],r[1],r[2],r[3]),...quad(l[1],l[2],r[2],r[1])];
  const g=new THREE.BufferGeometry();
  g.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));
  g.computeVertexNormals();
  return g;
}

// Vine rows [x, z, angle, length, kind, parcel]: leaf-card hedges up close, row blocks far away, dry-stone terrace
// walls. Call update with the camera and the clock (wind).
export function createVines(data,surfaceAt,{stride=6}={}){
  const n=data.length/stride,chunks=new Map();
  for(let i=0;i<n;i++){
    const x=data[i*stride],z=data[i*stride+1],key=Math.floor(x/CHUNK)+","+Math.floor(z/CHUNK);
    if(!chunks.has(key))chunks.set(key,{cx:(Math.floor(x/CHUNK)+0.5)*CHUNK,cz:(Math.floor(z/CHUNK)+0.5)*CHUNK,rows:[],walls:[]});
    (stride>4&&data[i*stride+4]===1?chunks.get(key).walls:chunks.get(key).rows).push(i);
  }
  const lod=createLod({reach:VIEW_REACH}),wind={value:0},plantGeo=vineCards(WOOD),postGeo=post(),blockGeo=rowBlock(),wallGeo=new THREE.BoxGeometry(0.55,1,1).translate(0,0.5,0);
  const patched=(mat,tier,leaves,key)=>{mat.onBeforeCompile=sh=>{lodPatch(sh,lod,tier);leaves(sh);};mat.customProgramCacheKey=()=>key;return mat;};
  const leafMat=cardTreeMaterial("vine",{wind,extend:sh=>lodPatch(sh,lod,{to:PLANTS,band:BAND})});
  const postMat=patched(new THREE.MeshStandardMaterial({vertexColors:true,roughness:0.9,flatShading:true}),{to:PLANTS,band:BAND},()=>{},"vine-post");
  const blockMat=patched(new THREE.MeshStandardMaterial({roughness:0.95,flatShading:true}),{from:PLANTS,band:BAND},leafPattern("broadleaf",{tile:1.5,from:-1}),"vine-row");
  const wallMat=dryStone(new THREE.MeshStandardMaterial({color:STONE,roughness:1,flatShading:true}));
  const group=new THREE.Group(),parts=[],m4=new THREE.Matrix4(),q=new THREE.Quaternion(),e=new THREE.Euler(0,0,0,"YXZ"),p=new THREE.Vector3(),s=new THREE.Vector3();
  const col=new THREE.Color(),hash=k=>{const v=Math.sin(k*91.7)*43758.5;return v-Math.floor(v);};
  const piece=i=>{
    const x=data[i*stride],z=data[i*stride+1],a=data[i*stride+2],len=data[i*stride+3],parcel=stride>5?data[i*stride+5]:hash(i);
    const ux=Math.sin(a),uz=Math.cos(a),y0=surfaceAt(x-ux*len/2,z-uz*len/2),y1=surfaceAt(x+ux*len/2,z+uz*len/2);
    return{x,z,a,len,ux,uz,y0,y1,pal:PARCELS[Math.min(PARCELS.length-1,Math.floor(parcel*parcel*PARCELS.length*1.2))]};
  };
  const finish=mesh=>{mesh.instanceMatrix.needsUpdate=true;if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;mesh.computeBoundingSphere();return mesh;};

  function buildPlants(c){
    const cells=new Map();
    c.pieces.forEach((r,j)=>{
      const key=Math.floor(r.x/CELL)+","+Math.floor(r.z/CELL);
      if(!cells.has(key))cells.set(key,{cx:(Math.floor(r.x/CELL)+0.5)*CELL,cz:(Math.floor(r.z/CELL)+0.5)*CELL,list:[]});
      cells.get(key).list.push([r,j]);
    });
    c.near=[...cells.values()].flatMap(cell=>{
      const count=cell.list.reduce((sum,[r])=>sum+Math.max(1,Math.round(r.len/SPACING)),0);
      const mesh=new THREE.InstancedMesh(plantGeo,leafMat,Math.max(1,count)),posts=new THREE.InstancedMesh(postGeo,postMat,Math.max(1,Math.ceil(count/POSTS)+cell.list.length));
      let k=0,n=0;
      for(const [r,j] of cell.list){
        const per=Math.max(1,Math.round(r.len/SPACING));
        for(let t=0;t<per;t++){
          const f=(t+0.5)/per-0.5,px=r.x+r.ux*r.len*f,pz=r.z+r.uz*r.len*f,id=c.first+j*8+t,y=surfaceAt(px,pz)-0.05;
          p.set(px,y,pz);q.setFromEuler(e.set(0,r.a+(hash(id)-0.5)*0.12,0));s.set(0.85+0.3*hash(id+3),0.88+0.24*hash(id+j*7),1);
          mesh.setMatrixAt(k,m4.compose(p,q,s));
          mesh.setColorAt(k,col.copy(r.pal[Math.floor(hash(id+11)*r.pal.length)]).multiplyScalar(0.85+0.3*hash(id+13)));
          k++;
          if(t%POSTS===0){p.set(px,y,pz);q.setFromEuler(e.set(0,r.a,0));s.set(1,1,1);posts.setMatrixAt(n++,m4.compose(p,q,s));}
        }
      }
      mesh.count=k;mesh.receiveShadow=true;posts.count=n;posts.receiveShadow=true;
      group.add(finish(mesh),finish(posts));
      return[{mesh,cx:cell.cx,cz:cell.cz},{mesh:posts,cx:cell.cx,cz:cell.cz}];
    });
  }

  let first=0;
  for(const c of chunks.values()){
    const pieces=c.rows.map(piece),far=new THREE.InstancedMesh(blockGeo,blockMat,Math.max(1,pieces.length));
    pieces.forEach((r,j)=>{
      p.set(r.x,(r.y0+r.y1)/2-0.15,r.z);q.setFromEuler(e.set(-Math.atan2(r.y1-r.y0,r.len),r.a,0));s.set(1,1,r.len*0.96);
      far.setMatrixAt(j,m4.compose(p,q,s));far.setColorAt(j,r.pal[j%r.pal.length]);
    });
    far.count=pieces.length;far.receiveShadow=true;
    const walls=new THREE.InstancedMesh(wallGeo,wallMat,Math.max(1,c.walls.length));
    c.walls.map(piece).forEach((r,j)=>{
      p.set(r.x,Math.min(r.y0,r.y1)-0.4,r.z);q.setFromEuler(e.set(-Math.atan2(r.y1-r.y0,r.len),r.a,0));s.set(1,1.2+Math.abs(r.y1-r.y0)*0.2,r.len);
      walls.setMatrixAt(j,m4.compose(p,q,s));
    });
    walls.count=c.walls.length;walls.castShadow=walls.receiveShadow=true;
    group.add(finish(far),finish(walls));
    parts.push({far,walls,pieces,first,near:null,cx:c.cx,cz:c.cz});
    first+=pieces.length*8;
  }
  return{
    group,count:n,
    update(x,z,camera=null,t=0){
      lod.update(x,z,camera);wind.value=t;
      const reach=PLANTS*VIEW_REACH,wanted=[];
      for(const c of parts){
        const d=squareDistance(x,z,c.cx,c.cz,CHUNK);
        c.far.visible=d<VISIBLE;c.walls.visible=d<WALLS;
        if(c.near){
          for(const cell of c.near)cell.mesh.visible=squareDistance(x,z,cell.cx,cell.cz,CELL)<reach;
          if(d>reach+FREE){for(const {mesh} of c.near){group.remove(mesh);mesh.dispose();}c.near=null;}
        }else if(d<reach&&c.pieces.length)wanted.push([d,c]);
      }
      wanted.sort((a,b)=>a[0]-b[0]).slice(0,BUILDS).forEach(([,c])=>buildPlants(c));
    }
  };
}
