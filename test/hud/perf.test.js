import {describe,test as base,expect} from "vitest";
import {createPerf} from "../../src/hud/perf.js";

const test=base.extend({
  clock:async({},use)=>{const c={t:0,now:()=>c.t};await use(c);},
  perf:async({clock},use)=>use(createPerf({now:clock.now,smooth:0.5}))
});

describe("perf",()=>{
  test("charges each lap the time since the previous one",({clock,perf})=>{
    // given
    perf.on=true;
    // when
    perf.start();clock.t=2;perf.lap("update");clock.t=5;perf.lap("render");
    // then
    expect(perf.report()).toEqual([{name:"update",avg:2,peak:2},{name:"render",avg:3,peak:3}]);
  });

  test("smooths the average and keeps a decaying peak",({clock,perf})=>{
    // given
    perf.on=true;
    // when
    for(const ms of [4,0,0]){perf.start();clock.t+=ms;perf.lap("wake");}
    // then
    const [row]=perf.report();
    expect(row.avg).toBeCloseTo(1);
    expect(row.peak).toBeCloseTo(1);
  });

  test("records nothing while off and starts fresh when turned on",({clock,perf})=>{
    // given
    perf.on=true;perf.start();clock.t=3;perf.lap("old");
    // when
    perf.on=false;perf.start();clock.t=9;perf.lap("ignored");
    perf.on=true;
    // then
    expect(perf.report()).toEqual([]);
  });
});
