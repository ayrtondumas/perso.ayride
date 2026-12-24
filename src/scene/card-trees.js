import * as THREE from "three";

// Near-tree technique after Godot's "making trees" tutorial: crowns of alpha-tested leaf cards, normals pointing
// out of the crown so it lights as one soft volume, back-light transmission and a height-weighted wind sway.

const OPAQUE=[0.015,0.985];

// Grey textures (tinted by the instance colour), with an opaque white top-left corner the trunk samples (flipY).
function cardTexture(w,h,paint){
  const c=document.createElement("canvas");c.width=w;c.height=h;
  const g=c.getContext("2d");
  g.clearRect(0,0,w,h);g.fillStyle="#fff";g.fillRect(0,0,8,8);
  let seed=7;const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
  paint(g,rnd,w,h);
  const t=new THREE.CanvasTexture(c);
  t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=4;
  return t;
}

const leafTexture=()=>cardTexture(256,256,(g,rnd)=>{
  for(let i=0;i<260;i++){
    const a=rnd()*Math.PI*2,r=Math.sqrt(rnd())*112,x=128+Math.cos(a)*r,y=128+Math.sin(a)*r,v=150+rnd()*105|0;
    g.save();g.translate(x,y);g.rotate(rnd()*Math.PI*2);
    g.fillStyle=`rgb(${v},${v},${v*0.96|0})`;g.beginPath();g.ellipse(0,0,8+rnd()*4,4+rnd()*2,0,0,Math.PI*2);g.fill();
    g.strokeStyle=`rgba(60,60,60,0.35)`;g.lineWidth=1;g.beginPath();g.moveTo(-7,0);g.lineTo(7,0);g.stroke();
    g.restore();
  }
});

const needleTexture=()=>cardTexture(256,128,(g,rnd)=>{
  g.strokeStyle="rgb(110,100,90)";g.lineWidth=3;g.beginPath();g.moveTo(12,64);g.lineTo(250,64);g.stroke();
  for(let x=14;x<250;x+=1.1){
    const reach=(1-x/256)*54+10,v=120+rnd()*120|0;
    g.strokeStyle=`rgb(${v},${v},${v})`;g.lineWidth=2.2;
    for(const s of [-1,1]){g.beginPath();g.moveTo(x,64);g.lineTo(x+reach*0.45,64+s*reach*(0.8+rnd()*0.25));g.stroke();}
  }
  for(let i=0;i<90;i++){
    const x=40+rnd()*200,y=64+(rnd()-0.5)*70*(1-x/300),v=110+rnd()*90|0;
    g.strokeStyle=`rgb(${v},${v},${v})`;g.lineWidth=2;g.beginPath();g.moveTo(x,64);g.lineTo(x+18,y);g.stroke();
  }
});

// A palm frond: a rib along the card with stiff leaflets either side, angled toward the tip and shorter at both ends.
const frondTexture=()=>cardTexture(256,64,(g,rnd)=>{
  g.strokeStyle="rgb(150,140,110)";g.lineWidth=2.5;g.beginPath();g.moveTo(10,32);g.lineTo(252,32);g.stroke();
  // Thick, dense leaflets so the cut-out frond stays whole in the small mip levels instead of breaking into specks.
  for(let x=14;x<250;x+=1.4){
    const s=(x-14)/236,reach=26*Math.sin(Math.PI*Math.min(1,s*1.15+0.05)),v=120+rnd()*110|0;
    g.strokeStyle=`rgb(${v},${v},${v*0.92|0})`;g.lineWidth=3.2;
    for(const side of [-1,1]){g.beginPath();g.moveTo(x,32);g.lineTo(x+reach*0.55,32+side*reach*(0.85+rnd()*0.2));g.stroke();}
  }
});

// Big palmate vine leaves (five round lobes and veins) filling most of the card, ragged at the edges.
const vineLeafTexture=()=>cardTexture(256,256,(g,rnd)=>{
  for(let i=0;i<70;i++){
    const x=24+rnd()*208,y=24+rnd()*208,r=10+rnd()*6,rot=rnd()*Math.PI*2,v=150+rnd()*105|0;
    g.save();g.translate(x,y);g.rotate(rot);g.fillStyle=`rgb(${v},${v},${v*0.95|0})`;
    for(let l=0;l<5;l++){const a=(l-2)*0.62;g.beginPath();g.arc(Math.sin(a)*r*0.75,-Math.cos(a)*r*0.75,r*(l===2?0.75:0.6),0,Math.PI*2);g.fill();}
    g.beginPath();g.arc(0,0,r*0.55,0,Math.PI*2);g.fill();
    g.strokeStyle="rgba(60,60,50,0.4)";g.lineWidth=1;
    for(let l=0;l<5;l++){const a=(l-2)*0.62;g.beginPath();g.moveTo(0,r*0.3);g.lineTo(Math.sin(a)*r*1.1,-Math.cos(a)*r*1.1);g.stroke();}
    g.restore();
  }
});

// Card soup builder: quads with a shared "fluffy" normal per vertex, plus a trunk. Each vertex keeps its card's
// centre so the shader can undo the instance's non-uniform scale on the card itself. A `rigid` card (a piece of a
// longer shape, e.g. a palm frond) is left whole, like the trunk: no per-card resize, drop or scale correction.
function builder(){
  const pos=[],nrm=[],uv=[],col=[],mid=[],seed=[];let cards=0;
  const quad=(corners,uvs,normalAt,color,center,rigid=false)=>{
    const r=(Math.sin(++cards*12.9898)*43758.5453%1+1)%1;
    for(const k of [0,1,2,0,2,3]){
      seed.push(rigid?-1:r);
      pos.push(...corners[k]);nrm.push(...normalAt(corners[k]));uv.push(...uvs[k]);col.push(color.r,color.g,color.b);mid.push(...(rigid?corners[k]:center));
    }
  };
  const trunk=(r0,r1,h,color)=>{
    for(let s=0;s<5;s++){
      const a0=s/5*Math.PI*2,a1=(s+1)/5*Math.PI*2,p=(a,r,y)=>[Math.cos(a)*r,y,Math.sin(a)*r];
      const n=a=>[Math.cos(a),0,Math.sin(a)];
      for(const [c,a] of [[p(a0,r0,0),a0],[p(a1,r0,0),a1],[p(a1,r1,h),a1],[p(a0,r0,0),a0],[p(a1,r1,h),a1],[p(a0,r1,h),a0]]){
        pos.push(...c);nrm.push(...n(a));uv.push(...OPAQUE);col.push(color.r,color.g,color.b);mid.push(...c);seed.push(-1);
      }
    }
  };
  const done=()=>{
    const g=new THREE.BufferGeometry();
    g.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));
    g.setAttribute("normal",new THREE.Float32BufferAttribute(nrm,3));
    g.setAttribute("uv",new THREE.Float32BufferAttribute(uv,2));
    g.setAttribute("color",new THREE.Float32BufferAttribute(col,3));
    g.setAttribute("cardCenter",new THREE.Float32BufferAttribute(mid,3));
    g.setAttribute("cardSeed",new THREE.Float32BufferAttribute(seed,1));
    return g;
  };
  return{quad,trunk,done};
}

// Card tint above 1 balances the grey leaf textures against the flat low-poly trees they dissolve into.
const LIFT=1.3;
// Inner and lower cards are darker, a cheap stand-in for the crown shading itself.
const shade=f=>new THREE.Color().setScalar(LIFT*(0.55+0.45*f));

// Unit-height broadleaf: trunk plus 40 leaf-cluster cards on an ellipsoid shell.
export function broadleafCards(bark){
  const b=builder(),c=[0,0.62,0];let seed=11;const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
  b.trunk(0.035,0.02,0.55,bark);
  const fluffy=p=>{const d=[p[0]-c[0],(p[1]-c[1])*1.2,p[2]-c[2]],l=Math.hypot(...d)||1;return d.map(v=>v/l);};
  for(let i=0;i<90;i++){
    const u=rnd()*2-1,a=rnd()*Math.PI*2,s=Math.sqrt(1-u*u),k=0.55+0.45*rnd();
    const center=[c[0]+Math.cos(a)*s*0.3*k,c[1]+u*0.27*k,c[2]+Math.sin(a)*s*0.3*k];
    const n=new THREE.Vector3(center[0]-c[0],center[1]-c[1],center[2]-c[2]).normalize().add(new THREE.Vector3(rnd()-0.5,rnd()-0.5,rnd()-0.5)).normalize();
    const t=new THREE.Vector3(0,1,0).cross(n).normalize(),bt=n.clone().cross(t).normalize(),r=0.13+rnd()*0.05;
    const corner=(x,y)=>[center[0]+(t.x*x+bt.x*y)*r,center[1]+(t.y*x+bt.y*y)*r,center[2]+(t.z*x+bt.z*y)*r];
    b.quad([corner(-1,-1),corner(1,-1),corner(1,1),corner(-1,1)],[[0.06,0.06],[1,0.06],[1,1],[0.06,1]],fluffy,shade(0.6*(k-0.55)/0.45+0.4*(u*0.5+0.5)),center);
  }
  return b.done();
}

// Unit-height conifer: trunk and whorls of drooping branch cards, longer toward the bottom, with short inner
// branches between them so the crown is full of needles rather than see-through.
export function coniferCards(bark){
  const b=builder();let seed=5;const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
  b.trunk(0.03,0.008,1,bark);
  const normalAt=p=>{const l=Math.hypot(p[0],p[2])||1e-3;const v=[p[0]/l*0.75,0.55,p[2]/l*0.75],m=Math.hypot(...v);return v.map(q=>q/m);};
  const branch=(y,a,len,wd,droop,f)=>{
    const dx=Math.cos(a),dz=Math.sin(a),px=-dz,pz=dx,root=[0,y,0],tip=[dx*len,y-droop,dz*len];
    b.quad([[px*wd*0.25,y,pz*wd*0.25],[tip[0]+px*wd,tip[1]+0.02,tip[2]+pz*wd],[tip[0]-px*wd,tip[1]+0.02,tip[2]-pz*wd],[-px*wd*0.25,y,-pz*wd*0.25]],
      [[0.06,0.75],[1,1],[1,0],[0.06,0.25]],normalAt,shade(f),root);
  };
  const tiers=20;
  for(let t=0;t<tiers;t++){
    const y=0.15+t/tiers*0.82,len=0.06+0.27*(1-t/tiers),f=0.3+0.7*t/tiers,count=t<tiers-3?9:5;
    for(let k=0;k<count;k++)branch(y,(k+rnd()*0.5)/count*Math.PI*2+t*0.7,len,len*0.55,len*0.45,f);
    if(t<tiers-2)for(let k=0;k<4;k++)branch(y+0.4/tiers,(k+0.5+rnd()*0.4)/4*Math.PI*2+t*1.3,len*0.55,len*0.45,len*0.35,f*0.8);
  }
  return b.done();
}

// Unit-height palm: a slim trunk and a crown of arching frond cards, the young ones standing up, the old ones hanging.
export function palmCards(bark,green){
  const b=builder(),top=0.84;let seed=23;const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
  b.trunk(0.042,0.03,top+0.02,bark);
  const fluffy=p=>{const d=[p[0],(p[1]-top)*0.6+0.25,p[2]],l=Math.hypot(...d)||1;return d.map(v=>v/l);};
  const fronds=16;
  for(let i=0;i<fronds;i++){
    const a=(i+rnd()*0.6)/fronds*Math.PI*2,young=i%4===0,lift=young?0.85:0.45-rnd()*0.3,len=(young?0.38:0.56)+rnd()*0.08;
    const droop=young?0.2:0.45+rnd()*0.15;
    const dx=Math.cos(a),dz=Math.sin(a),px=-dz,pz=dx,at=s=>[dx*len*s*(1-0.18*s),top+len*(Math.sin(lift)*s-droop*s*s),dz*len*s*(1-0.18*s)];
    for(let k=0;k<4;k++){
      const s0=k/4,s1=(k+1)/4,w0=0.08*Math.sin(Math.PI*(s0*0.85+0.08)),w1=0.08*Math.sin(Math.PI*(s1*0.85+0.08)),p0=at(s0),p1=at(s1);
      const center=[(p0[0]+p1[0])/2,(p0[1]+p1[1])/2,(p0[2]+p1[2])/2];
      b.quad([[p0[0]-px*w0,p0[1],p0[2]-pz*w0],[p1[0]-px*w1,p1[1],p1[2]-pz*w1],[p1[0]+px*w1,p1[1],p1[2]+pz*w1],[p0[0]+px*w0,p0[1],p0[2]+pz*w0]],
        [[0.04+0.96*s0,0],[0.04+0.96*s1,0],[0.04+0.96*s1,1],[0.04+0.96*s0,1]],fluffy,shade(young?0.9:0.55+0.35*(1-s1)).multiply(green),center,true);
    }
  }
  return b.done();
}

// Unit-height umbrella pine (Pinus pinea): a bare trunk under a broad, flat crown of needle cards.
export function pineCards(bark){
  const b=builder(),c=[0,0.8,0];let seed=31;const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
  b.trunk(0.035,0.022,0.78,bark);
  const fluffy=p=>{const d=[p[0]-c[0],(p[1]-c[1])*2.5+0.3,p[2]-c[2]],l=Math.hypot(...d)||1;return d.map(v=>v/l);};
  for(let i=0;i<110;i++){
    const u=rnd()*2-1,a=rnd()*Math.PI*2,s=Math.sqrt(1-u*u),k=0.55+0.45*rnd();
    const center=[Math.cos(a)*s*0.46*k,c[1]+u*0.12*k+0.04*s,Math.sin(a)*s*0.46*k];
    const n=new THREE.Vector3(center[0],(center[1]-c[1])*3,center[2]).normalize().add(new THREE.Vector3(rnd()-0.5,rnd()-0.5,rnd()-0.5)).normalize();
    const t=new THREE.Vector3(0,1,0).cross(n).normalize(),bt=n.clone().cross(t).normalize(),r=0.12+rnd()*0.05;
    const corner=(x,y)=>[center[0]+(t.x*x+bt.x*y)*r,center[1]+(t.y*x+bt.y*y)*r,center[2]+(t.z*x+bt.z*y)*r];
    b.quad([corner(-1,-1),corner(1,-1),corner(1,1),corner(-1,1)],[[0.06,0.06],[1,0.06],[1,1],[0.06,1]],fluffy,shade(0.35+0.65*(u*0.5+0.5)),center);
  }
  return b.done();
}

// Per-tree hash from the instance position, so every tree differs but stays the same frame to frame.
const TREE_HASH=/* glsl */`
#ifdef USE_INSTANCING
  float tTree=fract(sin(dot(instanceMatrix[3].xz,vec2(12.9898,78.233)))*43758.5453);
#else
  float tTree=0.5;
#endif
`;

// Each tree drops a few of its cards (6-20 %) and resizes the rest (75-120 %), so silhouettes are irregular, and
// tints them per card and per tree. Instances are scaled (width, height, width): cards are then resized around their
// centre to `width·(height/width)^grow` in every direction, so narrow trees keep round leaf clusters (and level
// branches) instead of stretched ones.
// One metre of trellised vine row along local z, in metres: a trunk, then a hedge of leaf cards from 0.45 to 1.75 m,
// facing mostly sideways, with normals out from the row's axis so the hedge shades as one soft wall. Segments
// overlap so consecutive ones read as a continuous row.
export function vineCards(wood){
  const b=builder();let seed=17;const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
  b.trunk(0.03,0.025,0.5,wood);
  const fluffy=p=>{const d=[p[0],(p[1]-1.1)*0.5,0],l=Math.hypot(...d)||1;return d.map(v=>v/l);};
  for(let i=0;i<14;i++){
    const y=0.5+rnd()*1.2,side=rnd()<0.5?-1:1,w=0.3*Math.sin(Math.PI*Math.min(1,(y-0.4)/1.4));
    const center=[side*w*(0.3+0.7*rnd()),y,(rnd()-0.5)*1.2];
    const n=new THREE.Vector3(side,(rnd()-0.5)*0.6,(rnd()-0.5)*0.8).normalize();
    const t=new THREE.Vector3(0,1,0).cross(n).normalize(),bt=n.clone().cross(t).normalize(),r=0.24+rnd()*0.1;
    const corner=(x,yy)=>[center[0]+(t.x*x+bt.x*yy)*r,center[1]+(t.y*x+bt.y*yy)*r,center[2]+(t.z*x+bt.z*yy)*r];
    b.quad([corner(-1,-1),corner(1,-1),corner(1,1),corner(-1,1)],[[0.06,0.06],[1,0.06],[1,1],[0.06,1]],fluffy,shade(0.4+0.6*(y-0.5)/1.2),center);
  }
  return b.done();
}

const SWAY=TREE_HASH+/* glsl */`
  vCardTint=vec3(1.0);
  if(cardSeed>=0.0){
    float tA=fract(sin((cardSeed+tTree)*91.345)*47453.5453),tB=fract(sin((cardSeed*3.1+tTree)*57.13)*23421.631);
    transformed=tA<0.06+0.14*tTree?cardCenter:cardCenter+(transformed-cardCenter)*mix(0.75,1.2,tB);
    vCardTint=mix(0.82,1.12,tB)*vec3(mix(0.92,1.08,tTree),1.0,mix(1.06,0.94,tTree));
  }
#ifdef USE_INSTANCING
  vec2 tPhase=vec2(instanceMatrix[3].x,instanceMatrix[3].z)*0.07;
  float tRatio=length(instanceMatrix[0].xyz)/length(instanceMatrix[1].xyz),tSize=pow(tRatio,-uGrow);
  transformed=cardCenter+(transformed-cardCenter)*vec3(tSize,tRatio*tSize,tSize);
#else
  vec2 tPhase=vec2(0.0);
#endif
  float tw=smoothstep(0.25,1.0,position.y);
  transformed.x+=sin(uTime*1.7+tPhase.x+position.y*3.0)*0.012*tw;
  transformed.z+=sin(uTime*1.7*1.123+tPhase.y+position.y*2.6)*0.012*tw;
`;

const BACKLIGHT=/* glsl */`
#if NUM_DIR_LIGHTS > 0
  {
    float back=pow(max(0.0,dot(-normalize(vViewPosition),directionalLights[0].direction)),4.0);
    reflectedLight.indirectDiffuse+=diffuseColor.rgb*directionalLights[0].color*back*uTransmission;
  }
#endif
`;

// Leaf (or needle) pattern for solid low-poly crowns, which have no UVs: the card texture sampled triplanar in world
// space every `tile` m, gaps between leaves darkened, only above object height `from` so trunks stay bark.
export function leafPattern(kind,{tile=kind==="conifer"?1:2.5,from=kind==="conifer"?0.14:0.3}={}){
  const map=kind==="conifer"?needleTexture():leafTexture();
  map.wrapS=map.wrapT=THREE.RepeatWrapping;
  return sh=>{
    Object.assign(sh.uniforms,{uLeafMap:{value:map},uLeafTile:{value:tile},uLeafFrom:{value:from}});
    sh.vertexShader=sh.vertexShader.replace("#include <common>","#include <common>\nvarying vec3 vLeafPos,vLeafTint;\nvarying float vLeafY;")
      .replace("#include <project_vertex>",LEAF_VERTEX+"#include <project_vertex>");
    sh.fragmentShader=sh.fragmentShader.replace("#include <common>","#include <common>\nuniform sampler2D uLeafMap;\nuniform float uLeafTile,uLeafFrom;\nvarying vec3 vLeafPos,vLeafTint;\nvarying float vLeafY;")
      .replace("#include <color_fragment>","#include <color_fragment>\n"+LEAF_FRAGMENT);
  };
}

const LEAF_VERTEX=TREE_HASH+/* glsl */`
  vLeafTint=mix(0.85,1.12,fract(tTree*7.13))*vec3(mix(0.92,1.08,tTree),1.0,mix(1.06,0.94,tTree));
  vec4 tLeaf=vec4(transformed,1.0);
#ifdef USE_INSTANCING
  tLeaf=instanceMatrix*tLeaf;
#endif
  vLeafPos=(modelMatrix*tLeaf).xyz;vLeafY=position.y;
`;

// The 1.18 keeps the crown's average brightness where the flat colour was.
const LEAF_FRAGMENT=/* glsl */`
  {
    vec3 tw=abs(normalize(cross(dFdx(vLeafPos),dFdy(vLeafPos))));tw/=tw.x+tw.y+tw.z;
    vec3 tp=vLeafPos/uLeafTile;
    vec4 tl=texture2D(uLeafMap,tp.zy)*tw.x+texture2D(uLeafMap,tp.xz)*tw.y+texture2D(uLeafMap,tp.xy)*tw.z;
    float leaf=1.18*mix(0.45,1.0,tl.a)*mix(0.7,1.25,tl.r);
    diffuseColor.rgb*=mix(vec3(1.0),leaf*vLeafTint,step(uLeafFrom,vLeafY));
  }
`;

// `extend(shader)` runs after the card patches, for callers adding their own.
export function cardTreeMaterial(kind,{wind,extend}){
  const map=kind==="conifer"?needleTexture():kind==="vine"?vineLeafTexture():kind==="palm"?frondTexture():leafTexture();
  const m=new THREE.MeshStandardMaterial({map,vertexColors:true,alphaTest:0.45,side:THREE.DoubleSide,roughness:0.95});
  m.onBeforeCompile=sh=>{
    sh.uniforms.uTime=wind;sh.uniforms.uTransmission={value:kind==="conifer"?0.35:kind==="palm"?0.6:0.9};sh.uniforms.uGrow={value:kind==="broadleaf"?0.35:0};
    sh.vertexShader=sh.vertexShader.replace("#include <common>","#include <common>\nuniform float uTime,uGrow;\nattribute vec3 cardCenter;\nattribute float cardSeed;\nvarying vec3 vCardTint;")
      .replace("#include <begin_vertex>","#include <begin_vertex>\n"+SWAY);
    sh.fragmentShader=sh.fragmentShader.replace("#include <common>","#include <common>\nuniform float uTransmission;\nvarying vec3 vCardTint;")
      .replace("#include <color_fragment>","#include <color_fragment>\ndiffuseColor.rgb*=vCardTint;")
      .replace("#include <normal_fragment_begin>","#include <normal_fragment_begin>\nnormal=normalize(vNormal);")
      .replace("#include <lights_fragment_end>","#include <lights_fragment_end>\n"+BACKLIGHT);
    extend?.(sh);
  };
  m.customProgramCacheKey=()=>"card-tree-"+kind;
  return m;
}
