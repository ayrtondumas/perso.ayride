import {describe,test as base,expect,vi} from "vitest";
import {createHrm,parseHeartRate,HR_MEASUREMENT} from "../../src/hrm/hrm.js";
import {FakeCharacteristic,fakeDevice,fakeTimers,dv} from "../fakes.js";

const test=base.extend({
  timers:async({},use)=>use(fakeTimers()),
  chars:async({},use)=>use({[HR_MEASUREMENT]:new FakeCharacteristic()}),
  device:async({chars},use)=>use(fakeDevice({chars,name:"HRM-Pro"})),
  bluetooth:async({device},use)=>use({requestDevice:vi.fn(async()=>device)}),
  states:async({},use)=>use([]),
  data:async({},use)=>use([]),
  hrm:async({bluetooth,timers,states,data},use)=>use(createHrm({
    bluetooth,timers,backoff:[1000,2000],onData:d=>data.push(d),onState:s=>states.push(s)
  }))
});

describe("parseHeartRate",()=>{
  test("reads an 8-bit rate",()=>{
    // given
    const value=dv([0x00,142]);
    // when
    const out=parseHeartRate(value);
    // then
    expect(out).toEqual({heartRate:142});
  });

  test("reads a 16-bit rate with sensor contact, energy and RR intervals",()=>{
    // given
    const value=dv([0x1f,0x2c,0x01,0x10,0x00,0x00,0x04,0x00,0x02]);
    // when
    const out=parseHeartRate(value);
    // then
    expect(out).toEqual({heartRate:300,contact:true,rr:[1,0.5]});
  });
});

describe("heart rate monitor",()=>{
  test("asks for a heart rate strap and forwards its readings",async({hrm,bluetooth,chars,data,states})=>{
    // given
    const measurement=chars[HR_MEASUREMENT];
    // when
    await hrm.connect();
    measurement.emit([0x00,128]);
    // then
    expect(bluetooth.requestDevice).toHaveBeenCalledWith({filters:[{services:[0x180d]}]});
    expect(measurement.notifying).toBe(true);
    expect(data).toEqual([{heartRate:128}]);
    expect(states.at(-1)).toEqual({state:"connected",name:"HRM-Pro"});
    expect(hrm.connected).toBe(true);
  });

  test("reconnects with backoff after a dropout and resubscribes once",async({hrm,device,chars,timers,states})=>{
    // given
    await hrm.connect();
    device.failNext(1);
    // when
    device.drop();
    await timers.advance(1000);
    await timers.advance(2000);
    // then
    expect(states.filter(s=>s.state==="reconnecting").map(s=>s.delay)).toEqual([1000,2000]);
    expect(chars[HR_MEASUREMENT].listeners.size).toBe(1);
    expect(states.at(-1).state).toBe("connected");
  });

  test("stays disconnected after a manual disconnect",async({hrm,device,timers,states})=>{
    // given
    await hrm.connect();
    // when
    hrm.disconnect();
    await timers.advance(10000);
    // then
    expect(device.connectCalls).toBe(1);
    expect(hrm.connected).toBe(false);
    expect(states.at(-1).state).toBe("disconnected");
  });

  test("explains when Web Bluetooth is missing",async()=>{
    // given
    const hrm=createHrm({bluetooth:undefined});
    // when
    const attempt=hrm.connect();
    // then
    await expect(attempt).rejects.toThrow(/Web Bluetooth/);
  });
});
