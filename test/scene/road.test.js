import {describe,test as base,expect} from "vitest";
import {sampleRoadColors,findStructures,confirmStructures} from "../../src/scene/road.js";
import {SURFACE,RAIL_SURFACE,BRIDGE,TUNNEL} from "../../src/bake/streets.js";

const test=base.extend({
  // A straight road along x; the photo is grey asphalt within 2.5 m of it, green verge beyond, and one red car.
  line:async({},use)=>use(Array.from({length:11},(_,i)=>[i*10,0])),
  photo:async({},use)=>use((x,z)=>Math.abs(z)<2.5?(Math.abs(x-50)<1&&z>0?[200,20,20]:[100,100,104]):Math.abs(z)<6?[90,120,60]:null)
});

describe("sampleRoadColors",()=>{
  test("takes a gravel track's own colour, which is no asphalt",({line})=>{
    // given
    const sample=(x,z)=>Math.abs(z)<1.5?[170,150,120]:[90,120,60];
    const surface=line.map(()=>SURFACE.GRAVEL);
    // when
    const asAsphalt=sampleRoadColors(line,sample).road,asGravel=sampleRoadColors(line,sample,surface).road;
    // then
    expect(asAsphalt[5]).toBeNull();
    expect(asGravel[5]).toEqual([170,150,120]);
  });

  test("reads the asphalt on the lanes and the verge on the shoulders",({line,photo})=>{
    // given
    const sample=photo;
    // when
    const {road,shoulder}=sampleRoadColors(line,sample);
    // then
    expect(road[2]).toEqual([100,100,104]);
    expect(shoulder[2]).toEqual([90,120,60]);
  });

  test("ignores a car on the road",({line,photo})=>{
    // given
    const sample=photo;
    // when
    const {road}=sampleRoadColors(line,sample);
    // then
    expect(road[5]).toEqual([100,100,104]);
  });

  test("leaves points the photo does not cover unset",({line})=>{
    // given
    const sample=x=>x<40?[100,100,104]:null;
    // when
    const {road}=sampleRoadColors(line,sample);
    // then
    expect(road[2]).not.toBeNull();
    expect(road[8]).toBeNull();
  });

  test("gives a stretch under the trees the asphalt of the nearest open road",({line})=>{
    // given
    const sample=(x,z)=>x>55&&Math.abs(z)<2.5?[40,90,35]:Math.abs(z)<2.5?[100,100,104]:[90,120,60];
    // when
    const {road}=sampleRoadColors(line,sample);
    // then
    expect(road[8]).toEqual([100,100,104]);
  });
});

describe("findStructures",()=>{
  // Terrain-following road heights 3 m under a GPX profile climbing 2 %, every 10 m.
  const profile=Array.from({length:200},(_,i)=>100+i*0.2),road=profile.map(p=>p-3);

  test("lifts the road onto a bridge where the terrain drops into a ravine",()=>{
    // given
    const heights=road.map((h,i)=>i>=90&&i<=105?h-40*Math.sin(Math.PI*(i-89)/17):h);
    // when
    const {heights:out,structures}=findStructures(heights,profile);
    // then
    expect(structures).toHaveLength(1);
    expect(structures[0].kind).toBe("bridge");
    expect(out[97]).toBeCloseTo(profile[97]-3,1);
    expect(out[50]).toBe(heights[50]);
  });

  test("runs the road through a tunnel where the terrain rises over it",()=>{
    // given
    const heights=road.map((h,i)=>i>=60&&i<=140?h+120*Math.sin(Math.PI*(i-59)/82):h);
    // when
    const {heights:out,structures}=findStructures(heights,profile);
    // then
    expect(structures.map(s=>s.kind)).toEqual(["tunnel"]);
    expect(out[100]).toBeCloseTo(profile[100]-3,1);
  });

  test("leaves a road that follows the terrain alone",()=>{
    // given
    const heights=road.map((h,i)=>h+Math.sin(i/7)*0.8);
    // when
    const {structures}=findStructures(heights,profile);
    // then
    expect(structures).toEqual([]);
  });
});

describe("confirmStructures",()=>{
  const N=20;
  const test=base.extend({
    ground:async({},use)=>use(Array.from({length:N},(_,i)=>100+i)),
    found:async({ground},use)=>use(kind=>({heights:ground.map((h,i)=>i>=5&&i<=14?h+(kind==="bridge"?8:-8):h),structures:[{kind,from:5,to:14}]})),
    way:async({},use)=>use(flags=>({surface:SURFACE.GRAVEL,width:4,flags}))
  });
  const along=(way,from=0,to=N-1)=>Array.from({length:N},(_,i)=>i>=from&&i<=to?way:null);

  test("drops a bridge where OSM maps the road in the open",({ground,found,way})=>{
    // given
    const hits=along(way(0));
    // when
    const {heights,structures}=confirmStructures(found("bridge"),ground,hits);
    // then
    expect(structures).toEqual([]);
    expect(heights).toEqual(ground);
  });

  test("keeps a bridge OSM maps as one",({ground,found,way})=>{
    // given
    const hits=along(way(0)).map((h,i)=>i>=8&&i<=11?way(BRIDGE):h);
    // when
    const {structures}=confirmStructures(found("bridge"),ground,hits);
    // then
    expect(structures).toHaveLength(1);
  });

  test("keeps a tunnel when its tunnel way matches, even beside an open road",({ground,found,way})=>{
    // given
    const hits=along(way(0)).map((h,i)=>i>=9&&i<=12?way(TUNNEL):h);
    // when
    const {structures}=confirmStructures(found("tunnel"),ground,hits);
    // then
    expect(structures.map(s=>s.kind)).toEqual(["tunnel"]);
  });

  test("drops a tunnel where OSM has only an open road",({ground,found,way})=>{
    // given
    const hits=along(way(0));
    // when
    const {structures}=confirmStructures(found("tunnel"),ground,hits);
    // then
    expect(structures).toEqual([]);
  });

  test("keeps spans OSM barely covers or that run on rails",({ground,found,way})=>{
    // given
    const sparse=along(way(0),5,7),rail=along({surface:RAIL_SURFACE,width:3,flags:0});
    // when
    const a=confirmStructures(found("bridge"),ground,sparse),b=confirmStructures(found("bridge"),ground,rail);
    // then
    expect(a.structures).toHaveLength(1);
    expect(b.structures).toHaveLength(1);
  });
});
