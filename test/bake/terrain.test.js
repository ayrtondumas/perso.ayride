import {describe,test as base,expect} from "vitest";
import {PNG} from "pngjs";
import {decodeTerrarium,distanceTo,shoreDistance,floodWater,projector,bake,lonToTileX,latToTileY,HEIGHT_ENCODING,traceShore,landAtEnds} from "../../src/bake/terrain.js";

const encode=h=>{const v=h+32768;return[Math.floor(v/256),Math.floor(v)%256,Math.round((v%1)*256)];};

const test=base.extend({
  tiles:async({},use)=>{
    const requested=[];
    const fetchTile=async(z,x,y)=>{
      requested.push([z,x,y]);
      const png=new PNG({width:256,height:256});
      for(let j=0;j<256;j++)for(let i=0;i<256;i++){
        const lake=i>64&&i<192&&j>64&&j<192;
        const [r,g,b]=encode(lake?100:150+i);
        const k=(j*256+i)*4;png.data[k]=r;png.data[k+1]=g;png.data[k+2]=b;png.data[k+3]=255;
      }
      return PNG.sync.write(png);
    };
    await use({fetchTile,requested,decodeImage:buf=>PNG.sync.read(buf)});
  },
  region:async({},use)=>{
    const z=14,x=8500,y=5800;
    const lon=x0=>x0/2**z*360-180;
    const lat=y0=>Math.atan(Math.sinh(Math.PI*(1-2*y0/2**z)))*180/Math.PI;
    await use({
      id:"test",name:"Test",zoom:z,metersPerPixel:20,waterLevel:100,
      bbox:{west:lon(x+0.1),east:lon(x+0.9),north:lat(y+0.1),south:lat(y+0.9)},
      route:[[lat(y+0.5),lon(x+0.5)],[lat(y+0.5),lon(x+0.6)]],
      start:"A",end:"B",routeClearance:20
    });
  }
});

describe("terrain helpers",()=>{
  test("decodes Terrarium elevation",()=>{
    // given
    const rgb=[[128,0,0],[128,100,128],[127,255,0]];
    // when
    const h=rgb.map(c=>decodeTerrarium(...c));
    // then
    expect(h).toEqual([0,100.5,-1]);
  });

  test("measures distance to the nearest seed cell",()=>{
    // given
    const seed=new Uint8Array([1,0,0,0, 0,0,0,0]);
    // when
    const d=distanceTo(seed,4,2);
    // then
    expect([...d]).toEqual([0,1,2,3,1,Math.SQRT2,Math.sqrt(5),Math.sqrt(10)]);
  });

  test("signs shore distance positive on water and negative on land",()=>{
    // given
    const water=new Uint8Array([0,1,1,1,1]);
    // when
    const sdf=shoreDistance(water,5,1,10);
    // then
    expect([...sdf]).toEqual([-10,10,20,30,40]);
  });

  test("floods only the water body connected to the seed",()=>{
    // given
    const h=new Float32Array([0,0,9,0, 0,9,9,0]);
    // when
    const mask=floodWater(h,4,2,1,0,0);
    // then
    expect([...mask]).toEqual([1,1,0,0, 1,0,0,0]);
  });

  test("projects lat/lon to local meters and back",()=>{
    // given
    const p=projector({south:46,west:6,north:47,east:7});
    // when
    const [x,z]=p.toLocal(46.75,6.25);
    const back=p.toLatLon(x,z);
    // then
    expect(z).toBeLessThan(0);
    expect(x).toBeLessThan(0);
    expect(back[0]).toBeCloseTo(46.75,9);
    expect(back[1]).toBeCloseTo(6.25,9);
  });
});

describe("bake",()=>{
  test("fetches only the tiles covering the box",async({tiles,region})=>{
    // given
    const {fetchTile,decodeImage,requested}=tiles;
    // when
    await bake(region,{fetchTile,decodeImage});
    // then
    expect(requested).toEqual([[14,8500,5800]]);
  });

  test("encodes heights relative to the water level and marks the lake as water",async({tiles,region})=>{
    // given
    const {fetchTile,decodeImage}=tiles;
    // when
    const {meta,height,shore}=await bake(region,{fetchTile,decodeImage});
    // then
    const mid=Math.floor(meta.height/2)*meta.width+Math.floor(meta.width/2);
    const rel=height[mid]*HEIGHT_ENCODING.scale+HEIGHT_ENCODING.offset;
    expect(shore[mid]).toBeGreaterThan(0);
    expect(rel).toBeLessThan(0);
    expect(shore[0]).toBeLessThan(0);
    expect(height[0]*HEIGHT_ENCODING.scale+HEIGHT_ENCODING.offset).toBeGreaterThan(40);
  });

  test("keeps route points in open water and reports metadata",async({tiles,region})=>{
    // given
    const {fetchTile,decodeImage}=tiles;
    // when
    const {meta}=await bake(region,{fetchTile,decodeImage});
    // then
    expect(meta).toMatchObject({id:"test",waterLevel:100,start:"A",end:"B",metersPerPixel:20});
    expect(meta.route).toHaveLength(2);
    expect(meta.route[1][0]).toBeGreaterThan(meta.route[0][0]);
  });

  test("refuses a route that starts on land",async({tiles,region})=>{
    // given
    const onLand={...region,route:[[region.bbox.north,region.bbox.west],...region.route]};
    // when
    const attempt=bake(onLand,tiles);
    // then
    await expect(attempt).rejects.toThrow(/not on water/);
  });
});

describe("tile math",()=>{
  test("maps lon/lat to slippy tile coordinates",()=>{
    // given
    const z=1;
    // when
    const out=[lonToTileX(-180,z),lonToTileX(0,z),latToTileY(0,z)];
    // then
    expect(out).toEqual([0,1,1]);
  });
});

describe("traceShore",()=>{
  test("follows a straight shoreline at the requested offset",()=>{
    // given
    const S=(x,z)=>z;
    // when
    const path=traceShore(S,[0,40],[500,90],{offset:60,step:20});
    // then
    expect(path.length).toBeGreaterThan(20);
    path.forEach(([x,z])=>expect(z).toBeCloseTo(60,1));
    expect(path.at(-1)[0]).toBeCloseTo(500,0);
  });

  test("bends around a round bay",()=>{
    // given
    const S=(x,z)=>Math.hypot(x,z)-1000;
    // when
    const path=traceShore(S,[1100,0],[0,1100],{offset:80,step:20});
    // then
    path.forEach(([x,z])=>expect(Math.hypot(x,z)).toBeCloseTo(1080,0));
    expect(path.every(([x,z])=>x>=-1&&z>=-1)).toBe(true);
  });

  test("gives up when the end is on another shore",()=>{
    // given
    const S=(x,z)=>Math.abs(z);
    // when
    const attempt=()=>traceShore(S,[0,50],[0,-50],{offset:50,step:20,maxSteps:200});
    // then
    expect(attempt).toThrow(/never reached/);
  });
});

describe("landAtEnds",()=>{
  test("starts and ends the route near the shore, easing out to the trace",()=>{
    // given
    const S=(x,z)=>z;
    const path=Array.from({length:51},(_,i)=>[i*100,75]);
    // when
    const out=landAtEnds(S,path,{landing:25,ease:250});
    // then
    expect(out[0]).toEqual([0,25]);
    expect(out.at(-1)).toEqual([5000,25]);
    expect(out[1]).toEqual([300,75]);
    expect(out.at(-2)).toEqual([4700,75]);
  });
});
