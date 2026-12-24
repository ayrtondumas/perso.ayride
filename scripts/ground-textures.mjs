import fs from "node:fs/promises";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import jpeg from "jpeg-js";
import {GROUND_LAYERS,GROUND_SIZE} from "../src/scene/ground-detail.js";

// Packs the CC0 ambientCG ground materials into public/textures/ground-detail.jpg, one GROUND_SIZE square per
// layer stacked vertically: R the luminance detail (mean 0.5, ±2σ over the full range; the aerial photo stays the
// colour), G and B the OpenGL normal's x and y.
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const CACHE=path.join(ROOT,".cache","ground-textures"),OUT=path.join(ROOT,"public","textures");

async function material(id){
  const dir=path.join(CACHE,id),file=n=>path.join(dir,`${id}_1K-JPG_${n}.jpg`);
  try{await fs.access(file("Color"));}catch{
    await fs.mkdir(dir,{recursive:true});
    const r=await fetch(`https://ambientcg.com/get?file=${id}_1K-JPG.zip`);
    if(!r.ok)throw new Error(`${id}: HTTP ${r.status}`);
    const zip=path.join(dir,"src.zip");
    await fs.writeFile(zip,Buffer.from(await r.arrayBuffer()));
    execFileSync("unzip",["-oq",zip,"-d",dir]);
  }
  const read=async n=>jpeg.decode(await fs.readFile(file(n)),{useTArray:true,maxMemoryUsageInMB:1024});
  return{color:await read("Color"),normal:await read("NormalGL")};
}

function resized(img,S){
  const out=new Uint8Array(S*S*4),s=img.width/S;
  for(let y=0;y<S;y++)for(let x=0;x<S;x++){
    const acc=[0,0,0];
    for(let dy=0;dy<s;dy++)for(let dx=0;dx<s;dx++){const k=((Math.floor(y*s)+dy)*img.width+Math.floor(x*s)+dx)*4;for(let c=0;c<3;c++)acc[c]+=img.data[k+c];}
    for(let c=0;c<3;c++)out[(y*S+x)*4+c]=acc[c]/(s*s);
  }
  return out;
}

const S=GROUND_SIZE,data=Buffer.alloc(S*S*GROUND_LAYERS.length*4,255);
for(const [i,{id}] of GROUND_LAYERS.entries()){
  const {color,normal}=await material(id),c=resized(color,S),n=resized(normal,S),lum=new Float32Array(S*S);
  let mean=0;
  for(let k=0;k<S*S;k++){lum[k]=0.2126*c[k*4]+0.7152*c[k*4+1]+0.0722*c[k*4+2];mean+=lum[k];}
  mean/=S*S;
  let sd=0;for(let k=0;k<S*S;k++)sd+=(lum[k]-mean)**2;
  sd=Math.sqrt(sd/(S*S))||1;
  const o=i*S*S*4;
  for(let k=0;k<S*S;k++){
    data[o+k*4]=Math.max(0,Math.min(255,Math.round((0.5+(lum[k]-mean)/(4*sd))*255)));
    data[o+k*4+1]=n[k*4];data[o+k*4+2]=n[k*4+1];
  }
  console.log(id,"mean",mean.toFixed(1),"sd",sd.toFixed(1));
}
await fs.mkdir(OUT,{recursive:true});
await fs.writeFile(path.join(OUT,"ground-detail.jpg"),jpeg.encode({data,width:S,height:S*GROUND_LAYERS.length},78).data);
await fs.writeFile(path.join(OUT,"ground-detail.txt"),"Ground detail textures from ambientCG (https://ambientcg.com), CC0 1.0:\n"+GROUND_LAYERS.map(l=>`- layer ${GROUND_LAYERS.indexOf(l)} ${l.name}: ${l.id}`).join("\n")+"\n");
console.log("wrote",path.join(OUT,"ground-detail.jpg"));
