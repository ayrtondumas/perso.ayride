import {describe,test as base,expect} from "vitest";
import {createController} from "../../src/ftms/controller.js";
import {FakeCharacteristic,fakeTimers,flush,dv} from "../fakes.js";

const test=base.extend({
  timers:async({},use)=>use(fakeTimers()),
  events:async({},use)=>use([]),
  cp:async({},use)=>use(new FakeCharacteristic()),
  controller:async({timers,events},use)=>use(createController({timers,timeoutMs:3000,onEvent:e=>events.push(e)}))
});

const ok=async cp=>{cp.respond(1);await flush();};

describe("controller startup",()=>{
  test("subscribes to indications before requesting control and starting",async({controller,cp})=>{
    // given
    cp.auto=()=>1;
    // when
    await controller.attach(cp);
    // then
    expect(cp.log).toEqual(["notify","write:0","write:7"]);
  });

  test("replays the last target after re-attaching",async({controller,cp})=>{
    // given
    cp.auto=()=>1;
    await controller.attach(cp);
    await controller.setTargetPower(240);
    const again=new FakeCharacteristic({auto:()=>1});
    // when
    await controller.attach(again);
    await flush();
    // then
    expect(again.writes).toEqual([[0x00],[0x07],[0x05,0xf0,0x00]]);
  });
});

describe("command queue",()=>{
  test("keeps one command in flight until its indication arrives",async({controller,cp})=>{
    // given
    controller.attach(cp);
    await flush();
    // when
    const before=cp.writes.length;
    await ok(cp);
    // then
    expect(before).toBe(1);
    expect(cp.writes).toEqual([[0x00],[0x07]]);
  });

  test("ignores indications for a different opcode",async({controller,cp})=>{
    // given
    controller.attach(cp);
    await flush();
    // when
    cp.emit([0x80,0x07,0x01]);
    await flush();
    // then
    expect(cp.writes).toEqual([[0x00]]);
  });

  test("coalesces target writes so only the latest is sent",async({controller,cp})=>{
    // given
    controller.attach(cp);
    await flush();
    const first=controller.setTargetPower(200);
    controller.setTargetPower(210);
    controller.setSim(1.5);
    // when
    await ok(cp);await ok(cp);await ok(cp);
    // then
    expect(await first).toBeNull();
    expect(cp.writes).toEqual([[0x00],[0x07],[0x11,0,0,0x96,0,40,51]]);
  });

  test("moves on after a timeout and retries the target once",async({controller,cp,timers,events})=>{
    // given
    cp.auto=b=>b[0]===0x05?null:1;
    await controller.attach(cp);
    controller.setTargetPower(250);
    await flush();
    // when
    await timers.advance(3000);
    await timers.advance(3000);
    await timers.advance(3000);
    // then
    expect(cp.writes.filter(w=>w[0]===0x05)).toHaveLength(2);
    expect(events.filter(e=>e.type==="timeout")).toHaveLength(2);
  });
});

describe("control permission",()=>{
  test("re-requests control and replays the target when not permitted",async({controller,cp})=>{
    // given
    let denied=false;
    cp.auto=b=>b[0]===0x05&&!denied?(denied=true,5):1;
    await controller.attach(cp);
    // when
    controller.setTargetPower(300);
    await flush();
    // then
    expect(cp.writes.slice(2)).toEqual([[0x05,0x2c,0x01],[0x00],[0x07],[0x05,0x2c,0x01]]);
  });

  test("re-requests control when the trainer reports it lost",async({controller,cp})=>{
    // given
    cp.auto=()=>1;
    await controller.attach(cp);
    await controller.setSim(-1);
    // when
    controller.onStatus(dv([0xff]));
    await flush();
    // then
    expect(cp.writes.slice(3)).toEqual([[0x00],[0x07],[0x11,0,0,0x9c,0xff,40,51]]);
  });

  test("gives up after repeated refusals and says so",async({controller,cp,events})=>{
    // given
    cp.auto=b=>b[0]===0x00?5:1;
    // when
    await controller.attach(cp);
    await flush();
    // then
    expect(cp.writes).toEqual([[0x00],[0x00],[0x00]]);
    expect(events.map(e=>e.type)).toContain("control-denied");
  });
});
