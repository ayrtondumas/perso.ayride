import {lonToTileX,latToTileY} from "./terrain.js";

export const IMAGERY_SOURCES={
  swissimage:{url:(z,x,y)=>`https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/${z}/${x}/${y}.jpeg`,credit:"Imagery © swisstopo (SWISSIMAGE)"},
  s2cloudless:{url:(z,x,y)=>`https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2023_3857/default/g/${z}/${y}/${x}.jpg`,credit:"Sentinel-2 cloudless by EOX (CC BY-NC-SA 4.0), contains modified Copernicus Sentinel data 2023"}
};

const T=256;

export async function pool(items,n,fn){
  let i=0;
  await Promise.all(Array.from({length:Math.min(n,items.length)},async()=>{while(i<items.length){const k=i++;await fn(items[k],k);}}));
}

// Resamples Web Mercator tiles into the local metric grid covering `rect` (local meters).
// `decodeImage(buffer)` gives {width,height,data} RGBA; `encodeJpeg({width,height,data},quality)` the encoded file.
export async function bakeImagery({proj,rect,zoom,metersPerPixel,maxSize=8192,fetchTile,decodeImage,encodeJpeg,concurrency=8,quality=85}){
  const [x0,z0,x1,z1]=rect;
  const mpp=Math.max(metersPerPixel,(x1-x0)/maxSize,(z1-z0)/maxSize);
  const w=Math.round((x1-x0)/mpp),h=Math.round((z1-z0)/mpp);
  const [north,west]=proj.toLatLon(x0,z0),[south,east]=proj.toLatLon(x1,z1);
  const tx0=Math.floor(lonToTileX(west,zoom)),tx1=Math.floor(lonToTileX(east,zoom));
  const ty0=Math.floor(latToTileY(north,zoom)),ty1=Math.floor(latToTileY(south,zoom));
  const MW=(tx1-tx0+1)*T,MH=(ty1-ty0+1)*T,mosaic=new Uint8Array(MW*MH*3);
  const tiles=[];
  for(let ty=ty0;ty<=ty1;ty++)for(let tx=tx0;tx<=tx1;tx++)tiles.push([tx,ty]);
  const used=new Set();
  await pool(tiles,concurrency,async([tx,ty])=>{
    const got=await fetchTile(zoom,tx,ty);
    if(!got)return;
    used.add(got.source);
    const img=await decodeImage(got.buffer);
    const ch=img.data.length/(img.width*img.height);
    for(let y=0;y<T;y++)for(let x=0;x<T;x++){
      const s=(Math.min(img.height-1,y)*img.width+Math.min(img.width-1,x))*ch,d=(((ty-ty0)*T+y)*MW+(tx-tx0)*T+x)*3;
      mosaic[d]=img.data[s];mosaic[d+1]=img.data[s+1];mosaic[d+2]=img.data[s+2];
    }
  });
  const out=new Uint8Array(w*h*4);
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const [lat,lon]=proj.toLatLon(x0+(i+0.5)*mpp,z0+(j+0.5)*mpp);
    const px=Math.min(MW-1,Math.max(0,(lonToTileX(lon,zoom)-tx0)*T-0.5)),py=Math.min(MH-1,Math.max(0,(latToTileY(lat,zoom)-ty0)*T-0.5));
    const ax=Math.floor(px),ay=Math.floor(py),bx=Math.min(MW-1,ax+1),by=Math.min(MH-1,ay+1),fx=px-ax,fy=py-ay,k=(j*w+i)*4;
    for(let c=0;c<3;c++){
      const a=mosaic[(ay*MW+ax)*3+c],b=mosaic[(ay*MW+bx)*3+c],cc=mosaic[(by*MW+ax)*3+c],d=mosaic[(by*MW+bx)*3+c];
      out[k+c]=Math.round((a*(1-fx)+b*fx)*(1-fy)+(cc*(1-fx)+d*fx)*fy);
    }
    out[k+3]=255;
  }
  return{
    jpeg:await encodeJpeg({data:out,width:w,height:h},quality),
    width:w,height:h,rect:[x0,z0,w*mpp,h*mpp],sources:[...used]
  };
}
