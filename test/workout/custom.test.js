import {describe,test,expect} from "vitest";
import {toBlocks,snapSec,clampPct,clampRpm,insertIndex,moveBlock,newBlock,starterWorkout,blockText} from "../../src/workout/custom.js";

describe("built workouts",()=>{
  test("turns warm-ups and cool-downs into ramps and constants into steady blocks",()=>{
    // given
    const custom={blocks:[{type:"warmup",sec:600,from:45,to:75},{type:"constant",sec:1200,power:105,rpm:95},{type:"cooldown",sec:300,from:70,to:40}]};
    // when
    const out=toBlocks(custom);
    // then
    expect(out[0]).toMatchObject({kind:"z2",sec:600,lo:40,hi:50,end:{lo:70,hi:80},label:"Warm-up"});
    expect(out[1]).toEqual({kind:"over",sec:1200,lo:102,hi:108,label:"Steady 105% at 95 rpm",rpm:95});
    expect(out[2]).toMatchObject({kind:"z2",sec:300,lo:65,hi:75,end:{lo:35,hi:45},label:"Cool-down"});
    expect(out[2].rpm).toBeUndefined();
  });

  test("starts a new workout with a warm-up, a block and a cool-down",()=>{
    // given
    const make=starterWorkout;
    // when
    const w=make();
    // then
    expect(w.blocks.map(b=>b.type)).toEqual(["warmup","constant","cooldown"]);
  });

  test("describes a block by its power",()=>{
    // given
    const blocks=[newBlock("constant"),newBlock("warmup")];
    // when
    const out=blocks.map(blockText);
    // then
    expect(out).toEqual(["75%","45%→75%"]);
  });
});

describe("builder limits",()=>{
  test("snaps durations to 30 s between 30 s and 4 h",()=>{
    // given
    const secs=[10,44,46,601,99999];
    // when
    const out=secs.map(snapSec);
    // then
    expect(out).toEqual([30,30,60,600,14400]);
  });

  test("keeps power between 20 and 200% and cadence between 30 and 150 rpm or none",()=>{
    // given
    const pcts=[5,87.4,350],rpms=[0,null,20,92.6,200];
    // when
    const p=pcts.map(clampPct),r=rpms.map(clampRpm);
    // then
    expect(p).toEqual([20,87,200]);
    expect(r).toEqual([null,null,30,93,150]);
  });
});

describe("dragging blocks",()=>{
  test("drops a block before the first centre to its right",()=>{
    // given
    const centres=[50,150,300];
    // when
    const out=[0,100,200,400].map(x=>insertIndex(centres,x));
    // then
    expect(out).toEqual([0,1,2,3]);
  });

  test("moves a block forward and back",()=>{
    // given
    const blocks=["a","b","c","d"];
    // when
    const forward=moveBlock(blocks,0,3),back=moveBlock(blocks,3,1);
    // then
    expect(forward).toEqual(["b","c","a","d"]);
    expect(back).toEqual(["a","d","b","c"]);
  });
});
