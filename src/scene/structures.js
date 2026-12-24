import * as THREE from "three";
import {mergeGeometries} from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {concrete} from "./masonry.js";

// Deck edge (road half-width plus shoulder), parapet and bore sizes in metres.
const DECK=3.9,DECK_DEPTH=1.1,PARAPET=0.9,PARAPET_W=0.3,PIER_EVERY=36,PIER_W=1.6,BORE=5.2,BORE_H=6.4,ARCH=12,LAMP_EVERY=24,PILLAR_EVERY=6,HEADWALL=8;
const CONCRETE=new THREE.Color("#a7a399"),UNDER=new THREE.Color("#7d7a72"),BORE_WALL=new THREE.Color("#5a5853");

function normals(line){
  return line.map((_,i)=>{
    const a=line[Math.max(0,i-1)],b=line[Math.min(line.length-1,i+1)];
    const dx=b[0]-a[0],dz=b[1]-a[1],l=Math.hypot(dx,dz)||1;
    return[-dz/l,dx/l];
  });
}

// A strip swept along points from..to: `profile` gives the cross-section [offset, height] pairs (relative to the
// road centre and height), consecutive pairs joined by quads.
function sweep(line,heights,nrm,from,to,profile,color){
  const pos=[],col=[];
  const at=(i,[o,h])=>[line[i][0]+nrm[i][0]*o,heights[i]+h,line[i][1]+nrm[i][1]*o];
  for(let i=from;i<to;i++)for(let k=0;k<profile.length-1;k++){
    const a=at(i,profile[k]),b=at(i,profile[k+1]),c=at(i+1,profile[k]),d=at(i+1,profile[k+1]);
    pos.push(...a,...c,...b,...b,...c,...d);
  }
  for(let i=0;i<pos.length/3;i++)col.push(color.r,color.g,color.b);
  const g=new THREE.BufferGeometry();
  g.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute("color",new THREE.Float32BufferAttribute(col,3));
  g.computeVertexNormals();
  return g;
}

// Deck sides and underside, a parapet each side, and piers down to the ground where it is far below.
function bridge(line,heights,nrm,{from,to},surfaceAt){
  const side=s=>[[s*DECK,-0.05],[s*(DECK+PARAPET_W),-0.05],[s*(DECK+PARAPET_W),PARAPET],[s*DECK,PARAPET],[s*DECK,-0.05]];
  const parts=[
    sweep(line,heights,nrm,from,to,side(1),CONCRETE),sweep(line,heights,nrm,from,to,side(-1).reverse(),CONCRETE),
    sweep(line,heights,nrm,from,to,[[-DECK-PARAPET_W,-0.05],[-DECK-PARAPET_W,-DECK_DEPTH],[DECK+PARAPET_W,-DECK_DEPTH],[DECK+PARAPET_W,-0.05]],UNDER)
  ];
  let along=0;
  for(let i=from+1;i<to;i++){
    along+=Math.hypot(line[i][0]-line[i-1][0],line[i][1]-line[i-1][1]);
    if(along<PIER_EVERY)continue;
    along=0;
    const [x,z]=line[i],ground=surfaceAt(x,z),top=heights[i]-DECK_DEPTH;
    if(top-ground<3)continue;
    const pier=new THREE.BoxGeometry(PIER_W,top-ground+2,PIER_W*2.2).toNonIndexed();
    pier.rotateY(Math.atan2(nrm[i][0],nrm[i][1])).translate(x,(top+ground-2)/2,z);
    pier.deleteAttribute("uv");
    pier.setAttribute("color",new THREE.Float32BufferAttribute(new Array(pier.attributes.position.count).fill(0).flatMap(()=>[UNDER.r,UNDER.g,UNDER.b]),3));
    parts.push(pier);
  }
  return mergeGeometries(parts);
}

// Arched bore from road level with a floor out to the walls and a uv running along it for the ceiling lamps. Where
// the valley side lies open (an avalanche gallery: ground there below the road), that wall becomes pillars every
// PILLAR_EVERY m under a roof beam, so the view stays open.
function bore(line,heights,nrm,{from,to},surfaceAt){
  const arch=Array.from({length:ARCH+1},(_,k)=>{const a=Math.PI*k/ARCH;return[Math.cos(a)*BORE,Math.sin(a)*BORE_H];});
  const profile=[[DECK-0.1,-0.06],[BORE,-0.3],...arch,[-BORE,-0.3],[-DECK+0.1,-0.06]],half=(profile.length-1)/2;
  const open=line.map(([x,z],i)=>[-1,1].map(sd=>surfaceAt(x+nrm[i][0]*sd*(BORE+4),z+nrm[i][1]*sd*(BORE+4))<heights[i]+1.5));
  const pos=[],uv=[],at=(i,[o,h])=>[line[i][0]+nrm[i][0]*o,heights[i]+h,line[i][1]+nrm[i][1]*o],parts=[];
  let along=0,sincePillar=0;
  for(let i=from;i<to;i++){
    const step=Math.hypot(line[i+1][0]-line[i][0],line[i+1][1]-line[i][1]),next=along+step;
    for(let k=0;k<profile.length-1;k++){
      const side=k<half?1:-1,lowWall=Math.min(profile[k][1],profile[k+1][1])<BORE_H*0.62&&k>0&&k<profile.length-2;
      if(lowWall&&open[i][side>0?1:0]&&open[i+1][side>0?1:0])continue;
      const a=at(i,profile[k]),b=at(i,profile[k+1]),c=at(i+1,profile[k]),d=at(i+1,profile[k+1]);
      pos.push(...a,...c,...b,...b,...c,...d);
      const u0=k/(profile.length-1),u1=(k+1)/(profile.length-1);
      uv.push(u0,along,u0,next,u1,along,u1,along,u0,next,u1,next);
    }
    sincePillar+=step;
    if(sincePillar>=PILLAR_EVERY){
      sincePillar=0;
      for(const [sd,j] of [[1,1],[-1,0]])if(open[i][j]){
        const [x,y,z]=at(i,[sd*(BORE-0.3),0]),pillar=new THREE.BoxGeometry(0.5,BORE_H*0.62,0.7).toNonIndexed();
        pillar.rotateY(Math.atan2(nrm[i][0],nrm[i][1])).translate(x,y+BORE_H*0.31-0.3,z);
        pillar.setAttribute("uv",new THREE.Float32BufferAttribute(new Array(pillar.attributes.position.count*2).fill(0),2));
        pillar.setAttribute("color",new THREE.Float32BufferAttribute(new Array(pillar.attributes.position.count).fill(0).flatMap(()=>[CONCRETE.r,CONCRETE.g,CONCRETE.b]),3));
        parts.push(pillar);
      }
    }
    along=next;
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute("uv",new THREE.Float32BufferAttribute(uv,2));
  g.setAttribute("color",new THREE.Float32BufferAttribute(new Array(pos.length/3).fill(0).flatMap(()=>[BORE_WALL.r,BORE_WALL.g,BORE_WALL.b]),3));
  g.computeVertexNormals();
  parts.forEach(q=>q.deleteAttribute("normal"));
  return mergeGeometries([g,...parts.map(q=>{q.computeVertexNormals();return q;})]);
}

// Concrete portal face at point i, facing out of the bore (dir 1 at the entrance, -1 at the exit): a wall
// HEADWALL m wide around the arch opening, up to the crown plus a lintel.
function headwall(line,heights,nrm,i,dir){
  const j=Math.max(0,Math.min(line.length-1,i-dir)),tx=(line[i][0]-line[j][0]),tz=(line[i][1]-line[j][1]),tl=Math.hypot(tx,tz)||1;
  const shape=new THREE.Shape([[-HEADWALL,-0.4],[HEADWALL,-0.4],[HEADWALL,BORE_H+1.6],[-HEADWALL,BORE_H+1.6]].map(([a,b])=>new THREE.Vector2(a,b)));
  shape.holes.push(new THREE.Path(Array.from({length:ARCH+1},(_,k)=>{const a=Math.PI*k/ARCH;return new THREE.Vector2(Math.cos(a)*BORE,Math.sin(a)*BORE_H);}).concat([new THREE.Vector2(-BORE,-0.4),new THREE.Vector2(BORE,-0.4)])));
  const g=new THREE.ExtrudeGeometry(shape,{depth:0.8,bevelEnabled:false}).toNonIndexed();
  g.applyMatrix4(new THREE.Matrix4().makeBasis(new THREE.Vector3(nrm[i][0],0,nrm[i][1]),new THREE.Vector3(0,1,0),new THREE.Vector3(tx/tl,0,tz/tl)));
  g.translate(line[i][0],heights[i],line[i][1]);
  g.deleteAttribute("normal");g.computeVertexNormals();
  g.setAttribute("uv",new THREE.Float32BufferAttribute(new Array(g.attributes.position.count*2).fill(0),2));
  g.setAttribute("color",new THREE.Float32BufferAttribute(new Array(g.attributes.position.count).fill(0).flatMap(()=>[CONCRETE.r,CONCRETE.g,CONCRETE.b]),3));
  return g;
}

// Tunnel span trimmed to where the hillside covers the bore (centre or either side above most of the arch), so the
// tube starts at the portal instead of sticking out of the slope.
function covered(line,heights,nrm,{from,to},surfaceAt){
  const cover=i=>{const [x,z]=line[i];return Math.max(...[0,-1,1].map(sd=>surfaceAt(x+nrm[i][0]*sd*BORE,z+nrm[i][1]*sd*BORE)))>heights[i]+BORE_H*0.6;};
  let a=from,b=to;
  while(a<b&&!cover(a))a++;
  while(b>a&&!cover(b))b--;
  return b-a>=2?{from:Math.max(from,a-1),to:Math.min(to,b+1)}:null;
}

// Dark concrete with a lamp every LAMP_EVERY m along the crown of the arch.
function boreMaterial(){
  const m=new THREE.MeshStandardMaterial({vertexColors:true,roughness:0.9,side:THREE.DoubleSide});
  m.onBeforeCompile=sh=>{
    sh.vertexShader=sh.vertexShader.replace("#include <common>","#include <common>\nvarying vec2 vBore;")
      .replace("#include <begin_vertex>","#include <begin_vertex>\nvBore=uv;");
    sh.fragmentShader=sh.fragmentShader.replace("#include <common>","#include <common>\nvarying vec2 vBore;")
      .replace("#include <emissivemap_fragment>",`#include <emissivemap_fragment>
        float lamp=(1.0-smoothstep(0.02,0.05,abs(vBore.x-0.5)))*(1.0-smoothstep(1.2,1.8,abs(mod(vBore.y,${LAMP_EVERY}.0)-${LAMP_EVERY/2}.0)));
        totalEmissiveRadiance+=vec3(1.0,0.78,0.45)*lamp*6.0+diffuseColor.rgb*0.18;`);
  };
  concrete(m,{perimeter:Math.PI*(BORE+BORE_H)/2+2*(BORE-DECK)});
  const key=m.customProgramCacheKey;m.customProgramCacheKey=()=>"tunnel-bore-"+key();
  return m;
}

// Bridges and tunnels along the route (`structures` from findStructures), plus what the terrain needs to open the
// tunnels: `tunnelSegments` [{a, b, ya, yb}] centre-line pieces with road heights, and `inTunnel(i)` per line point.
export function createStructures(line,heights,structures,surfaceAt){
  const nrm=normals(line),group=new THREE.Group(),bridges=[],bores=[],tunnelSegments=[],inside=new Uint8Array(line.length);
  for(const s of structures){
    if(s.kind==="bridge")bridges.push(bridge(line,heights,nrm,s,surfaceAt));
    else{
      // The whole span is cut out of the ground (the approach runs in a cutting), the bore only where covered.
      for(let i=s.from;i<s.to;i++)tunnelSegments.push({a:line[i],b:line[i+1],ya:heights[i],yb:heights[i+1]});
      const t=covered(line,heights,nrm,s,surfaceAt);
      if(!t)continue;
      bores.push(bore(line,heights,nrm,t,surfaceAt),headwall(line,heights,nrm,t.from,1),headwall(line,heights,nrm,t.to,-1));
      inside.fill(1,t.from,t.to+1);
    }
  }
  if(bridges.length){
    const mesh=new THREE.Mesh(mergeGeometries(bridges),concrete(new THREE.MeshStandardMaterial({vertexColors:true,roughness:0.9})));
    mesh.castShadow=mesh.receiveShadow=true;group.add(mesh);
  }
  if(bores.length)group.add(new THREE.Mesh(mergeGeometries(bores),boreMaterial()));
  return{group,tunnelSegments,inTunnel:i=>!!inside[Math.max(0,Math.min(line.length-1,i))],bore:{half:BORE,height:BORE_H}};
}

const DAM_STEP=3,DAM_CREST=4,DAM_REACH=60,DAM_SKIRT=4,DAM_SMOOTH=6;

// Concrete dam walls along OSM crest lines: a crest deck with low parapets at the terrain's height on the line, and
// both faces dropping to the lowest ground within DAM_REACH m on their side (smoothed along the crest) (the downstream face over the bare-earth
// slope the terrain models make of it, the upstream one into the lake).
export function createDams(lines,surfaceAt){
  const parts=[];
  for(const l of lines){
    const pts=[];
    for(let i=0;i<l.length-1;i++){
      const [ax,az]=l[i],[bx,bz]=l[i+1],n=Math.max(1,Math.ceil(Math.hypot(bx-ax,bz-az)/DAM_STEP));
      for(let t=0;t<n;t++)pts.push([ax+(bx-ax)*t/n,az+(bz-az)*t/n]);
    }
    pts.push(l[l.length-1]);
    if(pts.length<2)continue;
    const nrm=normals(pts),crest=pts.map(([x,z])=>surfaceAt(x,z)+0.3);
    const foot=pts.map(([x,z],i)=>[-1,1].map(sd=>{
      let low=Infinity;for(let d=DAM_CREST;d<=DAM_REACH;d+=4)low=Math.min(low,surfaceAt(x+nrm[i][0]*sd*d,z+nrm[i][1]*sd*d));
      return low-DAM_SKIRT;
    }));
    const raw=foot.map(f=>f.slice());
    for(let i=0;i<pts.length;i++)for(const j of [0,1]){
      let sum=0,n=0;
      for(let k=Math.max(0,i-DAM_SMOOTH);k<=Math.min(pts.length-1,i+DAM_SMOOTH);k++){sum+=raw[k][j];n++;}
      foot[i][j]=Math.min(raw[i][j],sum/n);
    }
    const h=DAM_CREST/2,profile=[[-h-0.3,1.1],[-h,1.1],[-h,0],[h,0],[h,1.1],[h+0.3,1.1]];
    parts.push(sweep(pts,crest,nrm,0,pts.length-1,profile,CONCRETE));
    for(const [sd,j] of [[-1,0],[1,1]]){
      const pos=[],col=[];
      for(let i=0;i<pts.length-1;i++){
        const at=(k,y)=>[pts[k][0]+nrm[k][0]*sd*(h+0.3),y,pts[k][1]+nrm[k][1]*sd*(h+0.3)];
        const a=at(i,crest[i]+1.1),b=at(i+1,crest[i+1]+1.1),c=at(i,foot[i][j]),d=at(i+1,foot[i+1][j]);
        pos.push(...(sd>0?[...a,...c,...b,...b,...c,...d]:[...a,...b,...c,...b,...d,...c]));
      }
      for(let i=0;i<pos.length/3;i++)col.push(CONCRETE.r,CONCRETE.g,CONCRETE.b);
      const g=new THREE.BufferGeometry();
      g.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));
      g.setAttribute("color",new THREE.Float32BufferAttribute(col,3));
      g.computeVertexNormals();
      parts.push(g);
    }
  }
  const group=new THREE.Group();
  if(parts.length){
    const mesh=new THREE.Mesh(mergeGeometries(parts),concrete(new THREE.MeshStandardMaterial({vertexColors:true,roughness:0.92,side:THREE.DoubleSide})));
    mesh.castShadow=mesh.receiveShadow=true;group.add(mesh);
  }
  return{group,count:lines.length};
}
