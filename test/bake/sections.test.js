import {describe,test as base,expect} from "vitest";
import {routeSections,sectionIndex,bakeSection,sectionFile} from "../../src/bake/sections.js";

const test=base.extend({
  // A straight 10 km route east, a point every 10 m.
  line:async({},use)=>use(Array.from({length:1001},(_,i)=>[i*10,0])),
  ranges:async({line},use)=>use(routeSections(line,2000))
});

describe("routeSections",()=>{
  test("cuts the route into pieces of about the length asked, sharing their end points",({line,ranges})=>{
    // given
    const ends=ranges.map(([a,b])=>[line[a][0],line[b][0]]);
    // when
    const lengths=ends.map(([a,b])=>b-a);
    // then
    expect(ranges).toHaveLength(5);
    lengths.forEach(l=>expect(l).toBeCloseTo(2000,-1));
    for(let k=1;k<ranges.length;k++)expect(ranges[k][0]).toBe(ranges[k-1][1]);
    expect(ranges.at(-1)[1]).toBe(line.length-1);
  });

  test("keeps a route shorter than one section whole",()=>{
    // given
    const line=[[0,0],[300,0],[600,0]];
    // when
    const ranges=routeSections(line,2000);
    // then
    expect(ranges).toEqual([[0,2]]);
  });
});

describe("sectionIndex",()=>{
  test("gives a place to the first section whose route comes within reach",({line,ranges})=>{
    // given
    const index=sectionIndex(line,ranges);
    // when
    const owners=[[100,50],[3500,50],[4000,300],[5000,5000]].map(p=>index.owner(p,500));
    // then
    expect(owners).toEqual([0,1,1,-1]);
  });

  test("gives a line to the lowest section any of its points belongs to",({line,ranges})=>{
    // given
    const index=sectionIndex(line,ranges),street=[[7500,100],[3900,100]];
    // when
    const owner=index.ownerOf(street,150);
    // then
    expect(owner).toBe(1);
  });

  test("lists the earlier sections passing near a section",()=>{
    // given: out 4 km east and back 100 m north of it (section 3 is the way back past sections 0 and 1, and
    // meets section 2 at their shared end)
    const out=Array.from({length:401},(_,i)=>[i*10,0]),back=Array.from({length:400},(_,i)=>[3990-i*10,100]);
    const line=[...out,...back],index=sectionIndex(line,routeSections(line,2000));
    // when
    const near=index.near(3,200);
    // then
    expect(near).toEqual([0,1,2]);
  });
});

describe("bakeSection",()=>{
  test("lets exactly one section own whatever is near the route",({line,ranges})=>{
    // given
    const sections=ranges.map((_,k)=>bakeSection(line,ranges,k)),points=[[1990,20],[2010,20],[9990,0],[500,900]];
    // when
    const owners=points.map(p=>sections.filter(s=>s.owns(p,100)).map(s=>s.k));
    // then
    expect(owners).toEqual([[0],[0],[4],[]]);
  });

  test("bakes the whole route as one section without a section number",({line})=>{
    // given
    const whole=bakeSection(line);
    // when
    const kept=[[5000,90],[5000,110]].map(p=>whole.owns(p,100));
    // then
    expect(kept).toEqual([true,false]);
    expect(whole.file("streets.f32")).toBe("streets.f32");
    expect(whole.share).toBe(1);
  });

  test("shares the route out by length",({line,ranges})=>{
    // given
    const shares=ranges.map((_,k)=>bakeSection(line,ranges,k).share);
    // when
    const total=shares.reduce((a,b)=>a+b,0);
    // then
    expect(total).toBeCloseTo(1,3);
  });
});

describe("sectionFile",()=>{
  test("names a section's file after it, before the extension",()=>{
    // given
    const names=["streets.f32","detail-4.jpg","detail-heights.u16"];
    // when
    const files=names.map(n=>sectionFile(n,3));
    // then
    expect(files).toEqual(["streets.s3.f32","detail-4.s3.jpg","detail-heights.s3.u16"]);
  });
});
