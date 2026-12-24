import {describe,test as base,expect} from "vitest";
import jpeg from "jpeg-js";
import {bakeImagery} from "../../src/bake/imagery.js";
import {projector} from "../../src/bake/terrain.js";

const test=base.extend({
  proj:async({},use)=>use(projector({south:46.49,west:6.69,north:46.5,east:6.71})),
  tiles:async({},use)=>{
    const calls=[];
    const solid=(r,g,b)=>{const d=new Uint8Array(256*256*4);for(let i=0;i<d.length;i+=4){d[i]=r;d[i+1]=g;d[i+2]=b;d[i+3]=255;}return Buffer.from(jpeg.encode({data:d,width:256,height:256},95).data);};
    use({
      calls,fetchTile:async(z,x,y)=>{calls.push([z,x,y]);return{buffer:solid(40,160,60),source:"fake"};},
      decodeImage:buf=>jpeg.decode(buf,{useTArray:true,formatAsRGBA:false}),
      encodeJpeg:(img,quality)=>jpeg.encode(img,quality).data
    });
  }
});

describe("bakeImagery",()=>{
  test("resamples tiles into a local grid at the requested resolution",async({proj,tiles})=>{
    // given
    const rect=[-500,-400,500,400];
    // when
    const out=await bakeImagery({proj,rect,zoom:14,metersPerPixel:10,fetchTile:tiles.fetchTile,decodeImage:tiles.decodeImage,encodeJpeg:tiles.encodeJpeg});
    // then
    expect([out.width,out.height]).toEqual([100,80]);
    expect(out.rect).toEqual([-500,-400,1000,800]);
    expect(out.sources).toEqual(["fake"]);
    const img=jpeg.decode(out.jpeg,{useTArray:true});
    const k=(40*100+50)*4;
    expect(Math.abs(img.data[k]-40)).toBeLessThan(8);
    expect(Math.abs(img.data[k+1]-160)).toBeLessThan(8);
  });

  test("caps the output size",async({proj,tiles})=>{
    // given
    const rect=[-500,-400,500,400];
    // when
    const out=await bakeImagery({proj,rect,zoom:14,metersPerPixel:1,maxSize:200,fetchTile:tiles.fetchTile,decodeImage:tiles.decodeImage,encodeJpeg:tiles.encodeJpeg});
    // then
    expect(Math.max(out.width,out.height)).toBe(200);
  });

  test("only fetches tiles covering the rectangle",async({proj,tiles})=>{
    // given
    const rect=[-100,-100,100,100];
    // when
    await bakeImagery({proj,rect,zoom:12,metersPerPixel:10,fetchTile:tiles.fetchTile,decodeImage:tiles.decodeImage,encodeJpeg:tiles.encodeJpeg});
    // then
    expect(tiles.calls).toHaveLength(1);
  });
});
