import {describe,test,expect} from "vitest";
import {WORKOUTS,BUILTIN_ORDER} from "../../src/workout/blocks.js";

const total=w=>w.blocks.reduce((a,b)=>a+b.sec,0);

describe("built-in workouts",()=>{
  test("every built-in workout starts with a warm-up and ends with a cool-down",()=>{
    // given
    const ids=BUILTIN_ORDER;
    // when
    const ends=ids.map(id=>[WORKOUTS[id].blocks[0].label,WORKOUTS[id].blocks.at(-1).label]);
    // then
    ends.forEach(e=>expect(e).toEqual(["Warm-up","Cool-down"]));
  });

  test("20/40s are two sets of ten 20 s surges with 40 s easy between",()=>{
    // given
    const blocks=WORKOUTS.t2040.blocks;
    // when
    const surges=blocks.filter(b=>b.sec===20),easy=blocks.filter(b=>b.sec===40);
    // then
    expect(surges).toHaveLength(20);
    expect(easy).toHaveLength(18);
    expect(surges.every(b=>b.lo===147&&b.hi===153)).toBe(true);
  });

  test("the long Zone 2 rides two hours",()=>{
    // given
    const w=WORKOUTS.z2long;
    // when
    const sec=total(w);
    // then
    expect(sec).toBe(7200);
  });

  test("torque efforts carry their low cadence target",()=>{
    // given
    const blocks=WORKOUTS.torque.blocks;
    // when
    const efforts=blocks.filter(b=>b.label.startsWith("Torque"));
    // then
    expect(efforts).toHaveLength(5);
    expect(efforts.every(b=>b.rpm===55)).toBe(true);
  });
});
