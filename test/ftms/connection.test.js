import {describe,test as base,expect,vi} from "vitest";
import {createConnection} from "../../src/ftms/connection.js";
import {CH} from "../../src/ftms/uuids.js";
import {FakeCharacteristic,fakeDevice,fakeTimers,flush,dv} from "../fakes.js";

const test=base.extend({
  timers:async({},use)=>use(fakeTimers()),
  chars:async({},use)=>use({
    [CH.indoorBikeData]:new FakeCharacteristic(),
    [CH.feature]:new FakeCharacteristic({value:dv([0,0,0,0,0x08,0x20,0,0])}),
    [CH.controlPoint]:new FakeCharacteristic(),
    [CH.status]:new FakeCharacteristic()
  }),
  device:async({chars},use)=>use(fakeDevice({chars})),
  bluetooth:async({device},use)=>use({requestDevice:vi.fn(async()=>device)}),
  controller:async({},use)=>use({attach:vi.fn(async()=>{}),detach:vi.fn(),onStatus:vi.fn()}),
  states:async({},use)=>use([]),
  data:async({},use)=>use([]),
  conn:async({bluetooth,controller,timers,states,data},use)=>use(createConnection({
    bluetooth,controller,timers,backoff:[1000,2000,4000],
    onData:d=>data.push(d),onState:s=>states.push(s)
  }))
});

describe("connection",()=>{
  test("asks for an FTMS trainer and wires data, status and control",async({conn,bluetooth,chars,controller,data,states})=>{
    // given
    const bike=chars[CH.indoorBikeData];
    // when
    await conn.connect();
    bike.emit([0x44,0x00,0xc4,0x09,0xb4,0x00,0xfa,0x00]);
    chars[CH.status].emit([0xff]);
    // then
    expect(bluetooth.requestDevice).toHaveBeenCalledWith({filters:[{services:[0x1826]}]});
    expect(data).toEqual([{speed:25,cadence:90,power:250}]);
    expect(controller.attach).toHaveBeenCalledWith(chars[CH.controlPoint]);
    expect(controller.onStatus).toHaveBeenCalledTimes(1);
    expect(states.at(-1)).toMatchObject({state:"connected",name:"KICKR",features:{power:true,sim:true}});
  });

  test("reports no control when the trainer has no control point",async({conn,chars,controller,states})=>{
    // given
    delete chars[CH.controlPoint];
    // when
    await conn.connect();
    // then
    expect(controller.attach).not.toHaveBeenCalled();
    expect(states.at(-1).features).toMatchObject({power:false,sim:false});
  });

  test("retries with backoff after a dropout, then resubscribes and re-attaches control",async({conn,device,chars,controller,timers,states})=>{
    // given
    await conn.connect();
    device.failNext(2);
    // when
    device.drop();
    await timers.advance(1000);
    await timers.advance(2000);
    await timers.advance(4000);
    // then
    expect(states.filter(s=>s.state==="reconnecting").map(s=>s.delay)).toEqual([1000,2000,4000]);
    expect(device.connectCalls).toBe(4);
    expect(controller.attach).toHaveBeenCalledTimes(2);
    expect(chars[CH.indoorBikeData].listeners.size).toBe(1);
    expect(states.at(-1).state).toBe("connected");
  });

  test("keeps the longest delay once the backoff schedule runs out",async({conn,device,timers,states})=>{
    // given
    await conn.connect();
    device.failNext(5);
    // when
    device.drop();
    for(const ms of [1000,2000,4000,4000,4000])await timers.advance(ms);
    // then
    expect(states.filter(s=>s.state==="reconnecting").map(s=>s.delay)).toEqual([1000,2000,4000,4000,4000,4000]);
  });

  test("does not reconnect after a manual disconnect",async({conn,device,timers,states})=>{
    // given
    await conn.connect();
    // when
    conn.disconnect();
    await timers.advance(20000);
    // then
    expect(device.connectCalls).toBe(1);
    expect(states.at(-1).state).toBe("disconnected");
  });

  test("explains when Web Bluetooth is missing",async({controller})=>{
    // given
    const conn=createConnection({bluetooth:undefined,controller});
    // when
    const attempt=conn.connect();
    // then
    await expect(attempt).rejects.toThrow(/Web Bluetooth/);
  });
});

describe("connection availability",()=>{
  test("explains when the browser can’t reach a Bluetooth adapter",async({controller})=>{
    // given
    const bluetooth={requestDevice:vi.fn(()=>new Promise(()=>{})),getAvailability:vi.fn(async()=>false)};
    const conn=createConnection({bluetooth,controller});
    // when
    const attempt=conn.connect();
    // then
    await expect(attempt).rejects.toThrow(/Bluetooth adapter/);
    expect(bluetooth.requestDevice).toHaveBeenCalledTimes(1);
  });
});
