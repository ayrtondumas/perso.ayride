import {describe,test as base,expect,vi} from "vitest";
import {createPedals,createCadence,parsePowerMeasurement,CP_MEASUREMENT} from "../../src/pedals/pedals.js";
import {FakeCharacteristic,fakeDevice,fakeTimers,dv} from "../fakes.js";

const crank=(revs,time)=>({crankRevs:revs,crankTime:time});

const test=base.extend({
  clock:async({},use)=>use({t:0}),
  timers:async({},use)=>use(fakeTimers()),
  chars:async({},use)=>use({[CP_MEASUREMENT]:new FakeCharacteristic()}),
  device:async({chars},use)=>use(fakeDevice({chars,name:"ASSIOMA12345"})),
  bluetooth:async({device},use)=>use({requestDevice:vi.fn(async()=>device)}),
  data:async({},use)=>use([]),
  cadence:async({},use)=>use(createCadence({staleMs:2500})),
  pedals:async({bluetooth,timers,clock,data},use)=>use(createPedals({bluetooth,timers,now:()=>clock.t,onData:d=>data.push(d)}))
});

describe("parsePowerMeasurement",()=>{
  test("reads power and crank revolution data after the balance field",()=>{
    // given
    const value=dv([0x21,0x00,0xfa,0x00,0x64,0x0a,0x00,0x00,0x04]);
    // when
    const out=parsePowerMeasurement(value);
    // then
    expect(out).toEqual({power:250,crankRevs:10,crankTime:1024});
  });

  test("skips torque and wheel data to reach the crank data",()=>{
    // given
    const value=dv([0x34,0x00,0x2c,0x01,0x10,0x00,1,0,0,0,0,0,0x05,0x00,0x00,0x02]);
    // when
    const out=parsePowerMeasurement(value);
    // then
    expect(out).toEqual({power:300,crankRevs:5,crankTime:512});
  });

  test("reads power alone when there is no crank data",()=>{
    // given
    const value=dv([0x00,0x00,0x96,0x00]);
    // when
    const out=parsePowerMeasurement(value);
    // then
    expect(out).toEqual({power:150});
  });
});

describe("cadence",()=>{
  test("counts revolutions over crank event time",({cadence})=>{
    // given
    cadence.step(crank(100,0),0);
    // when
    const rpm=cadence.step(crank(101,800),800);
    // then
    expect(rpm).toBeCloseTo(76.8,1);
  });

  test("keeps the cadence between crank events and wraps the 16-bit counters",({cadence})=>{
    // given
    cadence.step(crank(0xffff,0xfc00),0);
    cadence.step(crank(0,0x0000),1000);
    // when
    const rpm=cadence.step(crank(0,0x0000),1500);
    // then
    expect(rpm).toBeCloseTo(60,5);
  });

  test("drops to zero once the cranks stop turning",({cadence})=>{
    // given
    cadence.step(crank(1,0),0);
    cadence.step(crank(2,1024),1000);
    // when
    const rpm=cadence.step(crank(2,1024),4000);
    // then
    expect(rpm).toBe(0);
  });

  test("starts over after a long gap instead of averaging across it",({cadence})=>{
    // given
    cadence.step(crank(1,0),0);
    cadence.step(crank(2,1024),1000);
    // when
    const first=cadence.step(crank(40,0x8000),60000);
    const next=cadence.step(crank(41,0x8000+768),60750);
    // then
    expect(first).toBe(0);
    expect(next).toBeCloseTo(80,5);
  });
});

describe("power pedals",()=>{
  test("asks for a cycling power sensor and forwards power and cadence",async({pedals,bluetooth,chars,clock,data})=>{
    // given
    const measurement=chars[CP_MEASUREMENT];
    await pedals.connect();
    // when
    measurement.emit([0x20,0x00,0xc8,0x00,0x01,0x00,0x00,0x00]);
    clock.t=750;measurement.emit([0x20,0x00,0xd2,0x00,0x02,0x00,0x00,0x03]);
    // then
    expect(bluetooth.requestDevice).toHaveBeenCalledWith({filters:[{services:[0x1818]}]});
    expect(data[0]).toEqual({power:200,cadence:0});
    expect(data[1].power).toBe(210);
    expect(data[1].cadence).toBeCloseTo(80,5);
  });
});
