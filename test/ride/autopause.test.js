import {describe,test as base,expect} from "vitest";
import {createAutoPause,isPedalling} from "../../src/ride/autopause.js";

const test=base.extend({
  auto:async({},use)=>use(createAutoPause({startAfter:0.5,pauseAfter:3}))
});
const run=(auto,sec,pedalling)=>{const out=[];for(let t=0;t<sec;t+=0.1){const e=auto.step(0.1,pedalling);if(e)out.push(e);}return out;};

describe("auto pause",()=>{
  test("waits for the first pedal strokes to start",({auto})=>{
    // given
    const idle=run(auto,10,false);
    // when
    const pedal=run(auto,1,true);
    // then
    expect(idle).toEqual([]);
    expect(pedal).toEqual(["start"]);
    expect(auto.started).toBe(true);
  });

  test("pauses a few seconds after the pedals stop and resumes when they turn again",({auto})=>{
    // given
    run(auto,1,true);
    // when
    const brief=run(auto,2,false);
    const stopped=[...brief,...run(auto,2,false)];
    const back=run(auto,1,true);
    // then
    expect(brief).toEqual([]);
    expect(stopped).toEqual(["pause"]);
    expect(back).toEqual(["resume"]);
  });

  test("ignores a single stroke while stopped",({auto})=>{
    // given
    run(auto,1,true);run(auto,4,false);
    // when
    const blip=[auto.step(0.2,true),...run(auto,1,false)].filter(Boolean);
    // then
    expect(blip).toEqual([]);
    expect(auto.moving).toBe(false);
  });

  test("after a manual pause it is moving again only once the pedals turn",({auto})=>{
    // given
    run(auto,1,true);
    // when
    auto.hold();
    const events=run(auto,1,true);
    // then
    expect(events).toEqual(["resume"]);
  });
});

describe("isPedalling",()=>{
  test("reads cadence or power from a live trainer",()=>{
    // given
    const cases=[{cadence:80,power:0,fresh:true},{cadence:0,power:120,fresh:true},{cadence:0,power:5,fresh:true},{cadence:90,power:200,fresh:false,fallback:0}];
    // when
    const out=cases.map(isPedalling);
    // then
    expect(out).toEqual([true,true,false,false]);
  });

  test("falls back to the demo or manual power without a trainer",()=>{
    // given
    const cases=[{fallback:160},{fallback:0}];
    // when
    const out=cases.map(isPedalling);
    // then
    expect(out).toEqual([true,false]);
  });
});
