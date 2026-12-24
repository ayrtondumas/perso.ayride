import {describe,test,expect} from "vitest";
import {seaRings,joinCoastlines,coastQuery} from "../../src/bake/coast.js";
import {pointInPolygon,polygonArea} from "../../src/bake/osm.js";

const RECT=[0,0,100,100];
const wet=(rings,p)=>rings.some(r=>pointInPolygon(p,r));

describe("sea from coastlines",()=>{
  test("a coast running east has the sea on its right, to the south",()=>{
    // when
    const rings=seaRings([[[-10,50],[110,50]]],RECT);
    // then
    expect(rings).toHaveLength(1);
    expect(polygonArea(rings[0])).toBeCloseTo(5000);
    expect(wet(rings,[50,75])).toBe(true);
    expect(wet(rings,[50,25])).toBe(false);
  });

  test("the same coast running west has the sea to the north",()=>{
    // when
    const rings=seaRings([[[110,50],[-10,50]]],RECT);
    // then
    expect(wet(rings,[50,25])).toBe(true);
    expect(wet(rings,[50,75])).toBe(false);
  });

  test("a coast cutting a corner closes the sea round that corner",()=>{
    // when
    const rings=seaRings([[[-10,40],[70,120]]],RECT);
    // then
    expect(wet(rings,[5,95])).toBe(true);
    expect(wet(rings,[90,10])).toBe(false);
  });

  test("a coast leaving the rectangle and coming back makes one sea round both parts",()=>{
    // given
    const coast=[[-10,50],[40,50],[40,-20],[60,-20],[60,50],[110,50]];
    // when
    const rings=seaRings([coast],RECT);
    // then
    expect(rings).toHaveLength(1);
    expect(wet(rings,[10,90])).toBe(true);
    expect(wet(rings,[90,90])).toBe(true);
    expect(wet(rings,[10,10])).toBe(false);
    expect(wet(rings,[50,10])).toBe(true);
  });

  test("a coast cut short inside the rectangle and an island give no sea",()=>{
    // given
    const cut=[[-10,50],[50,50]],island=[[40,40],[60,40],[60,60],[40,40]];
    // when
    const rings=seaRings([cut,island],RECT);
    // then
    expect(rings).toEqual([]);
  });

  test("coastline ways are joined end to start, whatever order they come in",()=>{
    // given
    const P=(lat,lon)=>({lat,lon}),way=(id,...pts)=>({type:"way",id,geometry:pts.map(([a,b])=>P(a,b))});
    const elements=[way(2,[1,1],[1,2]),way(1,[1,0],[1,1]),way(3,[1,2],[1,3]),way(2,[1,1],[1,2])];
    // when
    const lines=joinCoastlines(elements);
    // then
    expect(lines).toEqual([[[1,0],[1,1],[1,2],[1,3]]]);
  });

  test("asks for the coastline in one fixed cell",()=>{
    // when
    const q=coastQuery([43.5,7,43.6,7.1]);
    // then
    expect(q).toMatch(/\[bbox:43\.5,7,43\.6,7\.1\]/);
    expect(q).toMatch(/natural"="coastline/);
  });
});
