import {describe,test as base,expect} from "vitest";
import {parseBikeData,parseControlResponse,parseStatus,parseFeatures,parsePowerRange,STATUS} from "../../src/ftms/parse.js";

const test=base.extend({
  dv:async({},use)=>use(bytes=>new DataView(new Uint8Array(bytes).buffer))
});

describe("parseBikeData",()=>{
  test("reads speed, cadence and power when present",({dv})=>{
    // given
    const data=dv([0x44,0x00, 0xc4,0x09, 0xb4,0x00, 0xfa,0x00]);
    // when
    const out=parseBikeData(data);
    // then
    expect(out).toEqual({speed:25,cadence:90,power:250});
  });

  test("skips speed when the More Data bit is set",({dv})=>{
    // given
    const data=dv([0x45,0x00, 0xa0,0x00, 0x2c,0x01]);
    // when
    const out=parseBikeData(data);
    // then
    expect(out).toEqual({cadence:80,power:300});
  });

  test("steps over average speed, distance and resistance to reach power",({dv})=>{
    // given
    const data=dv([0x73,0x00, 0x00,0x00, 0x10,0x27,0x00, 0x05,0x00, 0x96,0x00]);
    // when
    const out=parseBikeData(data);
    // then
    expect(out).toEqual({distance:10000,power:150});
  });

  test("reads heart rate after power and energy fields",({dv})=>{
    // given
    const data=dv([0xc1,0x03, 0x64,0x00, 0x64,0x00, 1,2,3,4,5, 0x8c]);
    // when
    const out=parseBikeData(data);
    // then
    expect(out).toEqual({power:100,heartRate:140});
  });

  test("keeps negative power as signed",({dv})=>{
    // given
    const data=dv([0x41,0x00, 0xfb,0xff]);
    // when
    const out=parseBikeData(data);
    // then
    expect(out.power).toBe(-5);
  });
});

describe("parseControlResponse",()=>{
  test("returns the request opcode and result",({dv})=>{
    // given
    const data=dv([0x80,0x05,0x01]);
    // when
    const out=parseControlResponse(data);
    // then
    expect(out).toEqual({opcode:0x05,result:0x01});
  });

  test("ignores anything that is not a response",({dv})=>{
    // given
    const data=dv([0x05,0x00,0x01]);
    // when
    const out=parseControlResponse(data);
    // then
    expect(out).toBeNull();
  });
});

describe("parseStatus",()=>{
  test("decodes control permission lost",({dv})=>{
    // given
    const data=dv([0xff]);
    // when
    const out=parseStatus(data);
    // then
    expect(out).toEqual({code:STATUS.CONTROL_LOST});
  });

  test("decodes target power changed",({dv})=>{
    // given
    const data=dv([0x08,0xc8,0x00]);
    // when
    const out=parseStatus(data);
    // then
    expect(out).toEqual({code:STATUS.TARGET_POWER,power:200});
  });

  test("decodes simulation parameter grade",({dv})=>{
    // given
    const data=dv([0x12,0x00,0x00,0x38,0xff,0x28,0x33]);
    // when
    const out=parseStatus(data);
    // then
    expect(out).toEqual({code:STATUS.SIM_PARAMS,gradePct:-2});
  });

  test("tells pause from stop",({dv})=>{
    // given
    const data=dv([0x02,0x02]);
    // when
    const out=parseStatus(data);
    // then
    expect(out.paused).toBe(true);
  });
});

describe("parseFeatures",()=>{
  test("detects power target and simulation support",({dv})=>{
    // given
    const data=dv([0,0,0,0, 0x08,0x20,0,0]);
    // when
    const out=parseFeatures(data);
    // then
    expect(out).toMatchObject({power:true,sim:true});
  });

  test("reports no control for a read-only machine",({dv})=>{
    // given
    const data=dv([0xff,0xff,0,0, 0,0,0,0]);
    // when
    const out=parseFeatures(data);
    // then
    expect(out).toMatchObject({power:false,sim:false});
  });
});

describe("parsePowerRange",()=>{
  test("reads min, max and step",({dv})=>{
    // given
    const data=dv([0x00,0x00, 0xd0,0x07, 0x01,0x00]);
    // when
    const out=parsePowerRange(data);
    // then
    expect(out).toEqual({min:0,max:2000,step:1});
  });
});
