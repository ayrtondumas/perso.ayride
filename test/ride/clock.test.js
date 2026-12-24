import {describe,test as base,expect,vi} from "vitest";
import {createRideClock,createTicker} from "../../src/ride/clock.js";

const test=base.extend({
  time:async({},use)=>{const t={ms:0};await use(t);},
  clock:async({time},use)=>use(createRideClock({now:()=>time.ms,maxStep:0.1,maxGap:5})),
  steps:async({},use)=>use([]),
  step:async({steps},use)=>use(h=>steps.push(h))
});
const sum=steps=>steps.reduce((a,h)=>a+h,0);

describe("ride clock",()=>{
  test("starts at the first call without stepping",({time,clock,steps,step})=>{
    // given
    time.ms=12000;
    // when
    clock.advance(step);
    // then
    expect(steps).toEqual([]);
  });

  test("replays a slow frame in full, in sub-steps",({time,clock,steps,step})=>{
    // given
    clock.advance(step);
    // when
    time.ms+=350;
    clock.advance(step);
    // then
    expect(sum(steps)).toBeCloseTo(0.35);
    expect(steps.length).toBe(4);
    expect(Math.max(...steps)).toBeLessThanOrEqual(0.1);
  });

  test("covers wall-clock time whatever the call rate",({time,clock,steps,step})=>{
    // given
    clock.advance(step);
    // when
    for(const ms of [16,16,250,16,700,2]){time.ms+=ms;clock.advance(step);}
    // then
    expect(sum(steps)).toBeCloseTo(1);
  });

  test("drops a gap longer than the limit",({time,clock,steps,step})=>{
    // given
    clock.advance(step);
    // when
    time.ms+=60000;
    clock.advance(step);
    time.ms+=100;
    clock.advance(step);
    // then
    expect(sum(steps)).toBeCloseTo(0.1);
  });

  test("starts over after a reset",({time,clock,steps,step})=>{
    // given
    clock.advance(step);
    clock.reset();
    // when
    time.ms+=2000;
    clock.advance(step);
    // then
    expect(steps).toEqual([]);
  });
});

describe("ticker",()=>{
  const fakeWorker=()=>{const w={terminate:vi.fn()};w.tick=()=>w.onmessage({data:0});return w;};

  test("calls back on every worker message",()=>{
    // given
    const w=fakeWorker(),fn=vi.fn();
    createTicker(fn,100,{makeWorker:()=>w});
    // when
    w.tick();w.tick();
    // then
    expect(fn).toHaveBeenCalledTimes(2);
  });

  test("terminates the worker when stopped",()=>{
    // given
    const w=fakeWorker(),ticker=createTicker(vi.fn(),100,{makeWorker:()=>w});
    // when
    ticker.stop();
    // then
    expect(w.terminate).toHaveBeenCalled();
  });

  test("falls back to a page timer without workers",()=>{
    // given
    vi.useFakeTimers();
    const fn=vi.fn(),ticker=createTicker(fn,100,{makeWorker:()=>{throw new Error("no workers");}});
    // when
    vi.advanceTimersByTime(350);
    ticker.stop();
    vi.advanceTimersByTime(500);
    // then
    expect(fn).toHaveBeenCalledTimes(3);
    vi.useRealTimers();
  });
});
