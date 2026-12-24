import {describe,test as base,expect} from "vitest";
import {COVER,coverOf,parseCover,rasterize,rowsIn,landcoverQuery,bakeLandcover} from "../../src/bake/landcover.js";
import {projector} from "../../src/bake/terrain.js";

const square=(x,z,s)=>[[x,z],[x+s,z],[x+s,z+s],[x,z+s]];

const test=base.extend({
  proj:async({},use)=>use(projector({south:46.30,west:6.95,north:46.34,east:7.0})),
  // A 100 m vineyard square right next to the route, a meadow and a hedge, as Overpass would return them.
  overpass:async({proj},use)=>{
    const geo=ring=>[...ring,ring[0]].map(([x,z])=>{const [lat,lon]=proj.toLatLon(x,z);return{lat,lon};});
    const elements=[
      {type:"way",id:1,tags:{landuse:"vineyard"},geometry:geo(square(0,10,100))},
      {type:"way",id:2,tags:{landuse:"meadow"},geometry:geo(square(-150,10,100))},
      {type:"way",id:3,tags:{barrier:"hedge"},geometry:[[0,-20],[60,-20]].map(([x,z])=>{const [lat,lon]=proj.toLatLon(x,z);return{lat,lon};})}
    ];
    const queries=[];
    await use({queries,overpass:async q=>{queries.push(q);return elements;}});
  }
});

describe("land cover",()=>{
  test("classifies OSM tags into ground covers",()=>{
    // given
    const tags=[{landuse:"vineyard"},{landuse:"meadow"},{natural:"scree"},{landuse:"farmland"},{leisure:"garden"},{highway:"primary"}];
    // when
    const covers=tags.map(coverOf);
    // then
    expect(covers).toEqual([COVER.VINEYARD,COVER.GRASS,COVER.ROCK,COVER.FARMLAND,COVER.GARDEN,COVER.NONE]);
  });

  test("rasterizes polygons by cell centre and lets vineyards win over meadows",()=>{
    // given
    const grid=new Uint8Array(10*10);
    const polys=[{cover:COVER.GRASS,ring:square(0,0,20)},{cover:COVER.VINEYARD,ring:square(0,0,10)}];
    // when
    rasterize(grid,10,2,[0,0],polys);
    // then
    expect(grid[0]).toBe(COVER.VINEYARD);
    expect(grid[4*10+4]).toBe(COVER.VINEYARD);
    expect(grid[6*10+6]).toBe(COVER.GRASS);
  });

  test("lays parallel rows across a polygon along a direction",()=>{
    // given
    const ring=square(0,0,10);
    // when
    const rows=rowsIn(ring,[1,0],2);
    // then
    expect(rows).toHaveLength(5);
    rows.forEach(([[ax,az],[bx,bz]])=>{expect(az).toBeCloseTo(bz);expect(bx-ax).toBeCloseTo(10);});
  });

  test("queries land use and hedges in a grid cell",()=>{
    // given
    const cell=[46.3,6.96,46.32,6.99];
    // when
    const q=landcoverQuery(cell);
    // then
    expect(q).toMatch(/vineyard/);
    expect(q).toMatch(/barrier"="hedge/);
    expect(q).toMatch(/\[bbox:46\.3,6\.96,46\.32,6\.99\]/);
  });

  test("joins a multipolygon's split outer ways into one ring and ignores inner ones",()=>{
    // given
    const P=(lat,lon)=>({lat,lon});
    const el=[{type:"relation",id:9,tags:{natural:"water"},members:[
      {role:"outer",geometry:[P(0,0),P(0,1),P(1,1)]},{role:"outer",geometry:[P(0,0),P(1,0),P(1,1)]},
      {role:"inner",geometry:[P(0.2,0.2),P(0.2,0.4),P(0.4,0.4),P(0.2,0.2)]}]}];
    // when
    const {polys}=parseCover(el,(lat,lon)=>[lon,lat]);
    // then
    expect(polys).toHaveLength(1);
    expect(polys[0]).toMatchObject({cover:COVER.WATER,id:"relation9"});
    expect(polys[0].ring).toHaveLength(5);
  });
});

describe("bakeLandcover",()=>{
  test("paints the detail tiles and plants vine rows along the contours and hedge bushes",async({proj,overpass})=>{
    // given
    const line=[[-200,0],[200,0]],detail={size:400,tiles:[[-1,0],[0,0]]};
    const slopeAt=()=>[0,0.3];
    // when
    const r=await bakeLandcover({proj,line,detail,slopeAt},{overpass:overpass.overpass},{});
    // then
    const grid=new Uint8Array(r.files["landcover.u8"]),n=200;
    expect(grid[n*n+10*n+10]).toBe(COVER.VINEYARD);
    expect(grid[10*n+150]).toBe(COVER.GRASS);
    const vines=new Float32Array(r.files["vines.f32"]);
    expect(r.meta.vines).toBeGreaterThan(100);
    expect(r.meta.vineStride).toBe(6);
    for(let i=0;i<vines.length;i+=6)expect(Math.abs(Math.sin(vines[i+2]))).toBeCloseTo(0,3);
    expect(r.meta.plants).toBeGreaterThan(20);
  });
});
