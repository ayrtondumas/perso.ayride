import {describe,test as base,expect} from "vitest";
import {bakeHorizon} from "../../src/bake/horizon.js";
import {projector,HEIGHT_ENCODING} from "../../src/bake/terrain.js";

// Terrarium tiles of a flat 1200 m plateau, and no imagery anywhere.
const terrarium=metres=>{const v=metres+32768,data=new Uint8Array(256*256*4);for(let i=0;i<256*256;i++)data.set([v>>8,v&255,0,255],i*4);return{width:256,height:256,data};};

const test=base.extend({
  proj:async({},use)=>use(projector({south:46.45,west:6.65,north:46.55,east:6.85})),
  deps:async({},use)=>use({
    fetchDem:async()=>new ArrayBuffer(8),decodePng:async()=>terrarium(1200),
    imageryTile:()=>async()=>null,decodeJpeg:async()=>null,encodeJpeg:async()=>null
  })
});

describe("bakeHorizon",()=>{
  test("covers the course and the margin around it on the course's own axes",async({proj,deps})=>{
    // given
    const extent=[15000,11000];
    // when
    const r=await bakeHorizon({proj,extent,datum:300},deps,{margin:20000,cell:500});
    // then
    expect(r.meta.extent[0]).toBeCloseTo(extent[0]+40000,-3);
    expect(r.meta.extent[1]).toBeCloseTo(extent[1]+40000,-3);
    const h=new Uint16Array(r.files["horizon.u16"]),mid=h[Math.floor(h.length/2)];
    expect(mid*HEIGHT_ENCODING.scale+HEIGHT_ENCODING.offset).toBeCloseTo(900,0);
  });

  test("leaves the imagery out when no tile can be fetched",async({proj,deps})=>{
    // given
    const extent=[15000,11000];
    // when
    const r=await bakeHorizon({proj,extent,datum:300},deps,{margin:20000,cell:500});
    // then
    expect(r.files["horizon.jpg"]).toBeUndefined();
    expect(r.meta.imagery).toBeUndefined();
  });
});
