import * as THREE from "three";
import {segmentIndex} from "../bake/gpx.js";
import {MIX_UNKNOWN} from "../bake/trees-vhm.js";
import {leafPattern} from "./card-trees.js";

const OUTER=4800,REBUILD=600,DETAIL_SHAPES=1500;
// Jittered canopy grid, coarser with distance: [outer radius, cell]. Crowns grow with the cell and overlap, so a
// forest reads as closed canopy at every distance instead of trees dotted over bare ground.
const TIERS=[[1500,9],[3000,15],[OUTER,24]],OVERLAP=1.5,JITTER=0.7,SAMPLE=9,MIN_CANOPY=3;
const FAR_NEEDLES=["#1f3322","#243a26","#1b2d20","#2b4029"].map(c=>new THREE.Color(c));
const FAR_LEAVES=["#34492a","#3d5530","#4b5a2c","#5b5a2a"].map(c=>new THREE.Color(c));

const hash=(i,j,k)=>{const s=Math.sin(i*127.1+j*311.7+k*74.7)*43758.5453;return s-Math.floor(s);};
const smoothstep=(a,b,x)=>{const t=Math.min(1,Math.max(0,(x-a)/(b-a)));return t*t*(3-2*t);};

// Reads a photo once (at most SAMPLE m per pixel) and answers how forest-like a spot looks (dark, green-dominant).
function photoForest({texture,rect}){
  const img=texture.image,[rx,rz,rw,rh]=rect.toArray(),scale=Math.min(1,Math.max(rw/img.width,rh/img.height)/SAMPLE);
  const w=Math.max(1,Math.round(img.width*scale)),h=Math.max(1,Math.round(img.height*scale));
  const c=document.createElement("canvas");c.width=w;c.height=h;
  const g=c.getContext("2d",{willReadFrequently:true});g.drawImage(img,0,0,w,h);
  const px=g.getImageData(0,0,w,h).data;
  return(x,z)=>{
    const u=Math.floor((x-rx)/rw*w),v=Math.floor((z-rz)/rh*h);
    if(u<0||v<0||u>=w||v>=h)return -1;
    const k=(v*w+u)*4,r=px[k],gg=px[k+1],b=px[k+2],lum=0.3*r+0.59*gg+0.11*b;
    if(gg<r*1.02||gg<b*1.05||b>r*1.15)return 0;
    return Math.max(0,Math.min(1,(105-lum)/45));
  };
}

// The sharper corridor photo where it covers the spot, the overview elsewhere.
function forestMap(overview,detail){
  const far=photoForest(overview),near=detail?photoForest(detail):()=>-1;
  return(x,z)=>{const f=near(x,z);return f>=0?f:Math.max(0,far(x,z));};
}

// LiDAR canopy grid (see bakeVhmCanopy): canopy height and conifer share at (x, z), null off the grid. It covers
// more than the far forest's reach around any point of the route.
function canopyMap({cell,width,height,heights,mixture},extent){
  const x0=-extent[0]/2,z0=-extent[1]/2;
  return(x,z)=>{
    const k=Math.floor((x-x0)/cell),r=Math.floor((z-z0)/cell);
    if(k<0||r<0||k>=width||r>=height)return null;
    const m=mixture[r*width+k];
    return{height:heights[r*width+k],conifer:m===MIX_UNKNOWN?null:m/100};
  };
}

// Unit-height shapes with matching crown diameters: low-poly for the nearer canopy, fewer faces further out.
const SHAPES={
  conifer:{diameter:0.64,near:new THREE.ConeGeometry(0.32,1,5).translate(0,0.5,0),far:new THREE.ConeGeometry(0.32,1,4,1,true).translate(0,0.5,0)},
  broadleaf:{diameter:0.76,near:new THREE.IcosahedronGeometry(0.38,0).scale(1,0.85,1).translate(0,0.55,0),far:new THREE.OctahedronGeometry(0.38,0).scale(1,0.85,1).translate(0,0.55,0)},
  // Riviera pines (umbrella, Aleppo) from afar: broad low domes rather than spruce cones.
  pine:{diameter:0.9,near:new THREE.IcosahedronGeometry(0.45,0).scale(1,0.6,1).translate(0,0.55,0),far:new THREE.OctahedronGeometry(0.45,0).scale(1,0.6,1).translate(0,0.55,0)}
};

// Generated forest for the far view where the LiDAR `canopy` grid has trees (at their canopy height and mixture),
// or else where the photo looks like forest; kept `keepOut` m away from the route (real trees live there) and
// rebuilt around the rider as they move.
// `isWater(x, z)` keeps trees off lakes whose photo colour can pass for forest. On the "riviera" the conifers are pines.
export function createFarForest({overview,detail=null,canopy=null,extent,surfaceAt,line,datum=0,keepOut=600,isWater=()=>false,style="alpine"}){
  const needle=style==="riviera"?"pine":"conifer";
  const index=segmentIndex(line,200),forest=forestMap(overview,detail),lidar=canopy?canopyMap(canopy,extent):()=>null;
  const coniferShare=alt=>alt<700?0.35:alt<1100?0.65:0.9;
  const mats={};
  for(const kind of ["conifer","broadleaf"]){
    const m=mats[kind]=new THREE.MeshStandardMaterial({flatShading:true,roughness:1}),leaves=leafPattern(kind,{from:-1});
    m.onBeforeCompile=leaves;m.customProgramCacheKey=()=>"far-forest";
  }
  const kinds=["conifer","broadleaf"].flatMap(kind=>["near","far"].map(shape=>({kind,shape,pal:kind==="conifer"?FAR_NEEDLES:FAR_LEAVES,mesh:null,list:[]})));
  const group=new THREE.Group();
  const m4=new THREE.Matrix4(),q=new THREE.Quaternion(),p=new THREE.Vector3(),s=new THREE.Vector3(),up=new THREE.Vector3(0,1,0);
  let cx=Infinity,cz=Infinity;

  function fill(k){
    const n=k.list.length/5;
    if(!k.mesh||k.mesh.instanceMatrix.count<n){
      if(k.mesh){group.remove(k.mesh);k.mesh.dispose();}
      k.mesh=new THREE.InstancedMesh(SHAPES[k.kind==="conifer"?needle:k.kind][k.shape],mats[k.kind],Math.ceil(Math.max(64,n)*1.3));
      k.mesh.frustumCulled=false;group.add(k.mesh);
    }
    for(let t=0;t<n;t++){
      const [x,y,z,wd,h]=k.list.slice(t*5,t*5+5);
      p.set(x,y,z);q.setFromAxisAngle(up,hash(x,z,3)*6.28);s.set(wd,h,wd);
      k.mesh.setMatrixAt(t,m4.compose(p,q,s));
      k.mesh.setColorAt(t,k.pal[Math.floor(hash(z,x,5)*k.pal.length)]);
    }
    k.mesh.count=n;k.mesh.instanceMatrix.needsUpdate=true;if(k.mesh.instanceColor)k.mesh.instanceColor.needsUpdate=true;
  }

  function rebuild(x,z){
    cx=x;cz=z;
    kinds.forEach(k=>k.list.length=0);
    let r0=0;
    for(const [r1,cell] of TIERS){
      const i0=Math.floor((x-r1)/cell),i1=Math.floor((x+r1)/cell),j0=Math.floor((z-r1)/cell),j1=Math.floor((z+r1)/cell);
      for(let i=i0;i<=i1;i++)for(let j=j0;j<=j1;j++){
        const tx=(i+0.5+(hash(i,j,cell)-0.5)*JITTER)*cell,tz=(j+0.5+(hash(j,i,cell+1)-0.5)*JITTER)*cell,d=Math.hypot(tx-x,tz-z);
        if(d<r0||d>=r1)continue;
        const real=lidar(tx,tz);
        if(real?real.height<MIN_CANOPY:hash(i,j,cell+2)>=smoothstep(0.2,0.45,forest(tx,tz)))continue;
        if(index.distance([tx,tz],keepOut)<=keepOut||isWater(tx,tz))continue;
        const y=surfaceAt(tx,tz),conifer=hash(i,j,cell+3)<(real?.conifer??coniferShare(y+datum));
        const shape=SHAPES[conifer?needle:"broadleaf"],diam=cell*OVERLAP*(0.85+0.3*hash(j,i,cell+4));
        const h=Math.max(real?real.height*(0.9+0.2*hash(i,j,cell+5)):14+hash(i,j,cell+5)*16,diam*(conifer&&needle==="conifer"?1.3:0.9));
        kinds[(conifer?0:2)+(d<DETAIL_SHAPES?0:1)].list.push(tx,y-0.5-diam*0.08,tz,diam/shape.diameter,h);
      }
      r0=r1;
    }
    kinds.forEach(fill);
  }

  return{
    group,
    get count(){return kinds.reduce((n,k)=>n+(k.mesh?.count??0),0);},
    update(x,z){if(Math.hypot(x-cx,z-cz)>REBUILD)rebuild(x,z);}
  };
}
