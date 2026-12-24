import {describe,test as base,expect} from "vitest";
import {createEngine,bandState,bandAt,FISH_STREAK_SEC,OVERTIME_SEC} from "../../src/workout/engine.js";

const test=base.extend({
  blocks:async({},use)=>use([
    {kind:"z2",sec:60,lo:50,hi:70,label:"easy"},
    {kind:"over",sec:30,lo:100,hi:110,label:"hard"},
    {kind:"z2",sec:60,lo:40,hi:60,end:{lo:20,hi:40},label:"ramp down"}
  ]),
  engine:async({blocks},use)=>use(createEngine(blocks,200))
});

describe("bandState",()=>{
  test("in the band speeds up toward the top",()=>{
    // given
    const lo=100,hi=140;
    // when
    const bottom=bandState(100,lo,hi),top=bandState(140,lo,hi);
    // then
    expect(bottom).toEqual({state:"in",sf:0.72,excess:0});
    expect(top.sf).toBe(1);
  });

  test("below the band drifts",()=>{
    // given
    const p=50;
    // when
    const out=bandState(p,100,140);
    // then
    expect(out.state).toBe("low");
    expect(out.sf).toBeCloseTo(0.1+0.62*0.25);
  });

  test("above the band overpowers and slows",()=>{
    // given
    const p=140*1.3+1;
    // when
    const out=bandState(p,100,140);
    // then
    expect(out).toMatchObject({state:"high",excess:1,sf:0.45});
  });
});

describe("bandAt",()=>{
  test("interpolates a ramp block",()=>{
    // given
    const block={lo:40,hi:60,end:{lo:20,hi:40}};
    // when
    const out=bandAt(block,0.5,200);
    // then
    expect(out).toEqual({lo:60,hi:100});
  });
  test("holds a watts block at its watts whatever the FTP",()=>{
    // given
    const block={kind:"z2",sec:60,lo:85,hi:95,watts:true};
    // when
    const low=bandAt(block,0,150),high=bandAt(block,0,320);
    // then
    expect(low).toEqual({lo:85,hi:95});
    expect(high).toEqual({lo:85,hi:95});
  });

  test("moves the band by the difficulty offset, never below zero, and never free ride",()=>{
    // given
    const block={kind:"z2",sec:60,lo:50,hi:70},free={kind:"free",sec:60,lo:0,hi:400};
    // when
    const harder=bandAt(block,0,200,10),easier=bandAt(block,0,200,-120),open=bandAt(free,0,200,10);
    // then
    expect(harder).toEqual({lo:110,hi:150});
    expect(easier).toEqual({lo:0,hi:20});
    expect(open).toEqual({lo:0,hi:800});
  });
});

describe("engine",()=>{
  test("advances blocks at the clock scale and flags the change",({engine})=>{
    // given
    engine.scale=10;
    // when
    const first=engine.step(5.9,120);
    const second=engine.step(0.2,120);
    // then
    expect(first.blockChanged).toBe(false);
    expect(second.blockChanged).toBe(true);
    expect(engine.block().label).toBe("hard");
  });

  test("tracks time in the band and the current band in watts",({engine})=>{
    // given
    const power=120;
    // when
    const out=engine.step(10,power);
    engine.step(10,10);
    // then
    expect(out).toMatchObject({state:"in",lo:100,hi:140});
    expect(engine.inBand).toBe(10);
    expect(engine.total).toBe(20);
  });

  test("lands a fish after a full streak in the band",({engine})=>{
    // given
    engine.blocks=[{kind:"z2",sec:FISH_STREAK_SEC*2,lo:50,hi:70}];
    // when
    let caught=0;
    for(let i=0;i<FISH_STREAK_SEC;i++)caught+=engine.step(1,120).fishCaught?1:0;
    // then
    expect(caught).toBe(1);
    expect(engine.fish).toBe(1);
  });

  test("finishes once and stops the clock",({engine})=>{
    // given
    engine.scale=1;
    // when
    const end=engine.step(200,100);
    const after=engine.step(5,100);
    // then
    expect(end.finished).toBe(true);
    expect(after.finished).toBe(false);
    expect(engine.t).toBe(150);
    expect(engine.done).toBe(true);
  });

  test("open, keeps riding past the last block in an open free block",({blocks})=>{
    // given
    const engine=createEngine(blocks,200,{open:true});
    // when
    const end=engine.step(155,100);
    // then
    expect(end.finished).toBe(false);
    expect(end.workoutDone).toBe(true);
    expect(engine.done).toBe(false);
    expect(engine.t).toBe(155);
    expect(engine.block()).toMatchObject({kind:"free",control:"sim",overtime:true});
    expect(blocks).toHaveLength(3);
  });

  test("open, grows the free block as it runs out, never finishing",({blocks})=>{
    // given
    const engine=createEngine(blocks,200,{open:true});
    engine.step(155,100);
    // when
    const more=engine.step(OVERTIME_SEC,100);
    // then
    expect(more.extended).toBe(true);
    expect(more.workoutDone).toBe(false);
    expect(engine.totalSec()).toBe(150+2*OVERTIME_SEC);
    expect(engine.done).toBe(false);
  });

  test("open, keeps band stats to the workout itself",({blocks})=>{
    // given
    const engine=createEngine(blocks,200,{open:true});
    engine.step(150,60);
    const total=engine.total,inBand=engine.inBand;
    // when
    engine.step(300,60);
    // then
    expect(engine.total).toBe(total);
    expect(engine.inBand).toBe(inBand);
  });

  test("open, starts over from the workout's own blocks",({blocks})=>{
    // given
    const engine=createEngine(blocks,200,{open:true});
    engine.step(155,100);
    // when
    engine.reset(blocks);
    // then
    expect(engine.blocks).toBe(blocks);
    expect(engine.overtime()).toBe(false);
  });

  test("rides the difficulty offset until the next workout starts",({engine,blocks})=>{
    // given
    engine.bias=15;
    // when
    const harder=engine.step(1,100);
    engine.reset(blocks);
    const fresh=engine.step(1,100);
    // then
    expect(harder).toMatchObject({lo:115,hi:155});
    expect(fresh).toMatchObject({lo:100,hi:140});
  });

  test("follows a ramp inside the current block",({engine})=>{
    // given
    engine.step(120,50);
    // when
    const out=engine.step(0,50);
    // then
    expect(out.lo).toBeCloseTo(60);
    expect(out.hi).toBeCloseTo(100);
  });
});
