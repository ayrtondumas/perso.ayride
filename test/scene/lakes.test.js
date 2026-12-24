import {describe,test as base,expect} from "vitest";
import {encodeLakes,prepareLakes,sinkUnderLakes,lakeTest,surveyedLevel} from "../../src/scene/lakes.js";

const square=(x,z,s)=>[[x,z],[x+s,z],[x+s,z+s],[x,z+s]];

const test=base.extend({
  // Two halves of one lake touching at x=100 (levels 1260 and 1255) and a separate pond far away.
  lakes:async({},use)=>use(encodeLakes([
    {level:1260,ring:square(0,0,100)},{level:1255,ring:square(100,0,100)},{level:900,ring:square(1000,1000,50)}
  ]))
});

describe("lakes",()=>{
  test("gives touching lake areas the lowest of their levels and leaves others alone",({lakes})=>{
    // given
    const data=lakes;
    // when
    const out=prepareLakes(data);
    // then
    expect(out.map(l=>l.level)).toEqual([1255,1255,900]);
  });

  test("keeps a lake below the route that runs along its shore, and its touching parts with it",({lakes})=>{
    // given
    const route=[[-100,50,1300],[-30,50,1250],[0,-200,1100]];
    // when
    const out=prepareLakes(lakes,{route,reach:60,clearance:1});
    // then
    expect(out.map(l=>l.level)).toEqual([1249,1249,900]);
  });

  test("reads a lake's level from the flat water a lidar model recorded inside it",()=>{
    // given
    const detail={size:100,cell:2,tiles:[[0,0]]},n=51,heights=new Float32Array(n*n);
    for(let r=0;r<n;r++)for(let c=0;c<n;c++)heights[r*n+c]=c<10?905+c:902.4;
    // when
    const level=surveyedLevel(square(0,0,100),detail,heights);
    // then
    expect(level).toBeCloseTo(902.4);
  });

  test("finds no surveyed level where the terrain inside the lake is not flat",()=>{
    // given
    const detail={size:100,cell:2,tiles:[[0,0]]},n=51,heights=Float32Array.from({length:n*n},(_,i)=>900+(i%n)*0.5);
    // when
    const level=surveyedLevel(square(0,0,100),detail,heights);
    // then
    expect(level).toBeNull();
  });

  test("gives touching areas the surveyed level when one of them was measured",({lakes})=>{
    // given
    const surveyed=l=>l.level===1260?1258:null;
    // when
    const out=prepareLakes(lakes,{surveyed});
    // then
    expect(out.map(l=>l.level)).toEqual([1258,1258,900]);
  });

  test("keeps a surveyed lake's dry bank on a lidar grid",()=>{
    // given
    const list=prepareLakes(encodeLakes([{level:1260,ring:square(0,0,100)}]),{surveyed:()=>1250});
    const w=11,h=11,heights=new Float32Array(w*h).fill(450);heights[5*w+5]=455;heights[5*w+6]=450.5;
    // when
    sinkUnderLakes(heights,{w,h,cell:10,origin:[0,0]},list,{datum:800,depth:1.5,bank:true});
    // then
    expect(heights[5*w+5]).toBe(455);
    expect(heights[5*w+4]).toBeCloseTo(1250-800-1.5);
    expect(heights[5*w+6]).toBeCloseTo(450.5-0.75);
  });

  test("sinks the terrain inside lakes below the water and leaves the shore",({lakes})=>{
    // given
    const w=30,h=3,heights=new Float32Array(w*h).fill(470);
    const list=prepareLakes(lakes);
    // when
    sinkUnderLakes(heights,{w,h,cell:10,origin:[-50,40]},list,{datum:800,depth:1.5});
    // then
    expect(heights[1*w+10]).toBeCloseTo(1255-800-1.5);
    expect(heights[1*w+2]).toBe(470);
  });

  test("tells whether a point is on a lake",({lakes})=>{
    // given
    const isWater=lakeTest(prepareLakes(lakes));
    // when
    const out=[isWater(50,50),isWater(150,50),isWater(500,500)];
    // then
    expect(out).toEqual([true,true,false]);
  });

  test("also sinks the water-level strip between two touching areas but not a drop next to the lake",()=>{
    // given
    const data=encodeLakes([{level:1000,ring:square(0,0,100)},{level:1000,ring:square(110,0,100)}]);
    const w=40,h=1,heights=new Float32Array(w*h).fill(200.2);
    heights[39]=150;
    // when
    sinkUnderLakes(heights,{w,h,cell:10,origin:[-90,50]},prepareLakes(data),{datum:800,depth:1.5});
    // then
    expect(heights[19]).toBeCloseTo(198.5);
    expect(heights[39]).toBe(150);
    expect(heights[0]).toBeCloseTo(200.2,4);
  });
});
