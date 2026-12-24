import {fromArrayBuffer,GeoTIFF,getDecoder} from "geotiff";
import {DRACOLoader} from "three/examples/jsm/loaders/DRACOLoader.js";
import {IMAGERY_SOURCES} from "../bake/imagery.js";
import {OVERPASS_URLS,OVERPASS_SWISS} from "../bake/osm.js";
import {asset} from "../asset.js";

const CACHE="windward-bake-v1",OVERPASS_ROUNDS=2;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

async function hash(text){
  const d=await crypto.subtle.digest("SHA-1",new TextEncoder().encode(text));
  return[...new Uint8Array(d)].map(b=>b.toString(16).padStart(2,"0")).join("");
}

// An Overpass answer cut short (timeout, out of memory) still comes back as HTTP 200, with a runtime remark at the end.
const cutShort=buf=>/"remark"\s*:\s*"runtime (error|remark)/.test(new TextDecoder().decode(new Uint8Array(buf,Math.max(0,buf.byteLength-2048))));

async function get(url,init={},tries=4){
  for(let i=0;i<tries;i++){
    try{
      const res=await fetch(url,init);
      if(res.ok)return res;
      if(res.status===404||res.status===400)return null;
      if(i===tries-1)throw new Error(`${url.split("?")[0]}: HTTP ${res.status}`);
    }catch(err){if(i===tries-1)throw err;}
    await sleep(1500*(i+1));
  }
}

// Without the app server, the Cache API keeps every tile and Overpass answer for this browser (those `keep` accepts).
async function browserCached(key,fetcher,keep=()=>true){
  const cache=await caches.open(CACHE);
  const hit=await cache.match(key);
  if(hit)return hit.status===204?null:hit.arrayBuffer();
  const res=await fetcher();
  if(!res){await cache.put(key,new Response(null,{status:204}));return null;}
  const buf=await res.arrayBuffer();
  if(!keep(buf))return buf;
  await cache.put(key,new Response(buf,{headers:{"content-type":res.headers.get("content-type")||"application/octet-stream"}}));
  return buf;
}

async function decodeImage(buf){
  const bmp=await createImageBitmap(new Blob([buf]),{colorSpaceConversion:"none",premultiplyAlpha:"none"});
  const c=new OffscreenCanvas(bmp.width,bmp.height),ctx=c.getContext("2d",{willReadFrequently:true});
  ctx.drawImage(bmp,0,0);bmp.close();
  const {data}=ctx.getImageData(0,0,c.width,c.height,{colorSpace:"srgb"});
  return{width:c.width,height:c.height,data};
}

async function encodeJpeg({data,width,height},quality){
  const c=new OffscreenCanvas(width,height);
  c.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(data.buffer,data.byteOffset,data.byteLength),width,height),0,0);
  return c.convertToBlob({type:"image/jpeg",quality:quality/100});
}

async function decodeTiff(buf){
  const img=await (await fromArrayBuffer(buf)).getImage(),[data]=await img.readRasters();
  return{width:img.getWidth(),height:img.getHeight(),data};
}

let draco=null;
function decodeDraco(bytes,attributes){
  draco??=new DRACOLoader().setDecoderPath(asset("draco/"));
  const ids={position:attributes.POSITION,...(attributes._BATCHID!=null?{_batchid:attributes._BATCHID}:{})};
  const types=Object.fromEntries(Object.keys(ids).map(k=>[k,"Float32Array"]));
  const copy=bytes.slice().buffer;
  return new Promise((resolve,reject)=>draco.decodeDracoFile(copy,g=>resolve({
    position:g.attributes.position.array,batchId:g.attributes._batchid?.array??null,
    index:g.index?g.index.array:Uint32Array.from({length:g.attributes.position.count},(_,i)=>i)
  }),ids,types,undefined,reject));
}

// Whether a bbox lies inside the image and every tile under it is empty (no bytes): it then reads as zeros, which is
// what the sparse decoder would give, without copying each pixel. Most LiDAR flight years are empty along a route.
async function allTilesEmpty(img,[e0,n0,e1,n1]){
  const counts=img.fileDirectory.TileByteCounts;
  if(!counts)return false;
  const [ox,oy]=img.getOrigin(),[rx,ry]=img.getResolution(),tw=img.getTileWidth(),th=img.getTileHeight();
  const across=Math.ceil(img.getWidth()/tw),down=Math.ceil(img.getHeight()/th);
  const c0=Math.floor((e0-ox)/rx/tw),c1=Math.floor((e1-ox)/rx/tw),r0=Math.floor((n1-oy)/ry/th),r1=Math.floor((n0-oy)/ry/th);
  if(c0<0||r0<0||c1>=across||r1>=down)return false;
  for(let r=r0;r<=r1;r++)for(let c=c0;c<=c1;c++)if(counts[r*across+c])return false;
  return true;
}

// With `proxy` (the app server), downloads go through it and are cached on disk for every browser.
export function browserDeps(onProgress,proxy=null){
  const terrarium=(z,x,y)=>`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
  const tiffs=new Map();
  const sparsePool={decode:async(fd,buf)=>buf.byteLength?(await getDecoder(fd)).decode(fd,buf):new ArrayBuffer(fd.TileWidth*fd.TileLength*(fd.BitsPerSample[0]/8)*(fd.SamplesPerPixel||1))};
  // Window of a cloud-optimised GeoTIFF over an LV95 bbox at `res` metres, fetched by HTTP ranges (cached by the proxy).
  // geotiff 2.1.3's remote sources trip over sparse COGs (zero-length tiles), so slices are plain range requests
  // (cached on disk by the proxy) and empty tiles decode to zeros.
  const rangeSource=src=>({
    fileSize:null,
    fetch:(slices,signal)=>Promise.all(slices.map(async({offset,length})=>{
      if(!length)return new ArrayBuffer(0);
      const res=await get(src,{headers:{range:`bytes=${offset}-${offset+length-1}`},signal},3);
      if(!res)throw new Error("Range not available: "+src);
      const buf=await res.arrayBuffer();
      return buf.byteLength>length?buf.slice(0,length):buf;
    })),
    close:async()=>{}
  });
  // Window of a cloud-optimised GeoTIFF over an LV95 bbox at `res` metres.
  const readCog=async(url,[e0,n0,e1,n1],res)=>{
    const src=proxy?proxy+"?url="+encodeURIComponent(url):url;
    if(!tiffs.has(src))tiffs.set(src,GeoTIFF.fromSource(rangeSource(src)));
    const width=Math.max(1,Math.round((e1-e0)/res)),height=Math.max(1,Math.round((n1-n0)/res)),tiff=await tiffs.get(src);
    if(await allTilesEmpty(await tiff.getImage(),[e0,n0,e1,n1]))return{data:new Float32Array(width*height),width,height};
    const [data]=await tiff.readRasters({bbox:[e0,n0,e1,n1],width,height,fillValue:-9999,pool:sparsePool});
    return{data,width,height};
  };
  const load=proxy
    ?async(url,init={},tries=4)=>{const res=await get(proxy+"?url="+encodeURIComponent(url),init,tries);return res?res.arrayBuffer():null;}
    :(url,init={},tries=4,key=url,keep)=>browserCached(key,()=>get(url,init,tries),keep);
  return{
    onProgress,decodePng:decodeImage,decodeJpeg:decodeImage,encodeJpeg,decodeTiff,decodeDraco,readCog,
    fetchJson:async url=>{
      const buf=await load(url,{headers:{accept:"application/json"}});
      if(!buf)throw new Error("Not found: "+url);
      return JSON.parse(new TextDecoder().decode(buf));
    },
    fetchBinary:url=>load(url),
    fetchDem:async(z,x,y)=>{
      const buf=await load(terrarium(z,x,y));
      if(!buf)throw new Error(`No elevation tile ${z}/${x}/${y}.`);
      return buf;
    },
    imageryTile:order=>async(z,x,y)=>{
      for(const source of order){
        const url=IMAGERY_SOURCES[source].url(z,x,y);
        const buf=await load(url,{},2).catch(()=>null);
        if(buf&&buf.byteLength>1200)return{buffer:buf,source};
      }
      return null;
    },
    // One try per mirror and round: a mirror that is down or rate-limiting costs one timeout, not three.
    overpass:async(query,{swiss=false}={})=>{
      const key="https://overpass.cache/"+await hash(query);
      for(let round=0;round<OVERPASS_ROUNDS;round++){
        if(round)await sleep(5000);
        for(const url of swiss?[OVERPASS_SWISS,...OVERPASS_URLS]:OVERPASS_URLS){
          try{
            const buf=await load(url,{method:"POST",body:new URLSearchParams({data:query})},1,key+"@"+url,b=>!cutShort(b));
            if(!buf)continue;
            const json=JSON.parse(new TextDecoder().decode(buf));
            if(cutShort(buf))throw new Error(json.remark);
            return json.elements;
          }catch(err){console.warn("overpass",url,err.message);}
        }
      }
      throw new Error("All Overpass servers failed.");
    }
  };
}
