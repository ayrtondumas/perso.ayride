import {describe,test,expect} from "vitest";
import * as cmd from "../../src/ftms/commands.js";

const bytes=u=>[...u];

describe("FTMS control point commands",()=>{
  test("request control, start, stop and pause",()=>{
    // given
    const encoded=[cmd.requestControl(),cmd.start(),cmd.stop(),cmd.pause()];
    // when
    const out=encoded.map(bytes);
    // then
    expect(out).toEqual([[0x00],[0x07],[0x08,0x01],[0x08,0x02]]);
  });

  test("target power is a little-endian sint16",()=>{
    // given
    const watts=263;
    // when
    const out=bytes(cmd.setTargetPower(watts));
    // then
    expect(out).toEqual([0x05,0x07,0x01]);
  });

  test("target power saturates at sint16 bounds",()=>{
    // given
    const watts=40000;
    // when
    const out=bytes(cmd.setTargetPower(watts));
    // then
    expect(out).toEqual([0x05,0xff,0x7f]);
  });

  test("simulation parameters encode wind, grade, crr and cw",()=>{
    // given
    const params={windMps:-1.5,gradePct:1.25,crr:0.004,cw:0.51};
    // when
    const out=bytes(cmd.setSim(params));
    // then
    expect(out).toEqual([0x11, 0x24,0xfa, 0x7d,0x00, 40, 51]);
  });

  test("negative grade is two's complement",()=>{
    // given
    const params={gradePct:-2};
    // when
    const out=bytes(cmd.setSim(params));
    // then
    expect(out.slice(3,5)).toEqual([0x38,0xff]);
  });
});
