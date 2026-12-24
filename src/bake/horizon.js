import {sampleDem,encodeHeights} from "./terrain.js";
import {bakeImagery,IMAGERY_SOURCES} from "./imagery.js";

export const HORIZON_DEFAULTS={margin:40000,zoom:9,cell:250,imagery:{zoom:10,metersPerPixel:100}};

// Coarse terrain and Sentinel-2 imagery `margin` m around the course's own terrain, for the mountains on the
// horizon. The bbox is grown symmetrically in degrees, so its grid shares the course's projection and local axes
// (origin at the north-west corner, `half` m from the centre each way).
export async function bakeHorizon({proj,extent,datum},{fetchDem,decodePng,imageryTile,decodeJpeg,encodeJpeg,onProgress=()=>{}},options={}){
  const o={...HORIZON_DEFAULTS,...options,imagery:{...HORIZON_DEFAULTS.imagery,...options.imagery}};
  const half=[extent[0]/2+o.margin,extent[1]/2+o.margin];
  const [north,west]=proj.toLatLon(-half[0],-half[1]),[south,east]=proj.toLatLon(half[0],half[1]);
  onProgress({stage:"horizon",text:"Fetching the distant mountains…"});
  const dem=await sampleDem({south,west,north,east},{zoom:o.zoom,cell:o.cell,fetchTile:fetchDem,decodeImage:decodePng});
  const {height,minHeight,maxHeight}=encodeHeights(dem.heights,datum);
  const files={"horizon.u16":height.buffer},credits=[];
  const meta={cell:o.cell,width:dem.w,height:dem.h,extent:dem.extent,minHeight,maxHeight};
  onProgress({stage:"horizon",text:"Fetching distant imagery…"});
  const im=await bakeImagery({proj,rect:[-dem.extent[0]/2,-dem.extent[1]/2,dem.extent[0]/2,dem.extent[1]/2],zoom:o.imagery.zoom,
    metersPerPixel:o.imagery.metersPerPixel,fetchTile:imageryTile(["s2cloudless"]),decodeImage:decodeJpeg,encodeJpeg}).catch(()=>null);
  if(im?.sources.length){
    files["horizon.jpg"]=im.jpeg;
    meta.imagery={file:"horizon.jpg",rect:im.rect.map(v=>Math.round(v*10)/10)};
    credits.push(...im.sources.map(s=>IMAGERY_SOURCES[s].credit));
  }
  return{meta,files,credits};
}
