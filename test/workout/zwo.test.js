import {describe,test as base,expect} from "vitest";
import {Window} from "happy-dom";
import {parseZwo,ZwoError,kindFor} from "../../src/workout/zwo.js";

const test=base.extend({
  parser:async({},use)=>{
    const w=new Window();
    await use(new w.DOMParser());
    await w.happyDOM.close();
  }
});

const wrap=(body,name="Test session")=>`<workout_file><author>me</author><name>${name}</name><description>desc</description><sportType>bike</sportType><workout>${body}</workout></workout_file>`;

describe("parseZwo",()=>{
  test("reads name, description and a steady state",({parser})=>{
    // given
    const xml=wrap(`<SteadyState Duration="600" Power="0.88"/>`);
    // when
    const out=parseZwo(xml,parser);
    // then
    expect(out.name).toBe("Test session");
    expect(out.description).toBe("desc");
    expect(out.blocks).toEqual([{kind:"under",sec:600,lo:85,hi:91,label:"Steady 88%"}]);
  });

  test("turns warm-up and ramp into ramp blocks",({parser})=>{
    // given
    const xml=wrap(`<Warmup Duration="300" PowerLow="0.40" PowerHigh="0.70"/><Ramp Duration="120" PowerLow="0.95" PowerHigh="1.15"/>`);
    // when
    const [warm,ramp]=parseZwo(xml,parser).blocks;
    // then
    expect(warm).toMatchObject({kind:"z2",sec:300,lo:35,hi:45,end:{lo:65,hi:75}});
    expect(ramp).toMatchObject({kind:"over",lo:92,hi:98,end:{lo:112,hi:118}});
  });

  test("cool-down always ramps down",({parser})=>{
    // given
    const xml=wrap(`<Cooldown Duration="300" PowerLow="0.25" PowerHigh="0.65"/>`);
    // when
    const [cool]=parseZwo(xml,parser).blocks;
    // then
    expect(cool.lo).toBe(60);
    expect(cool.end.lo).toBe(20);
  });

  test("expands intervals into on and off blocks",({parser})=>{
    // given
    const xml=wrap(`<IntervalsT Repeat="3" OnDuration="60" OffDuration="30" OnPower="1.2" OffPower="0.5" Cadence="95"/>`);
    // when
    const blocks=parseZwo(xml,parser).blocks;
    // then
    expect(blocks.map(b=>[b.kind,b.sec])).toEqual([["over",60],["z2",30],["over",60],["z2",30],["over",60],["z2",30]]);
    expect(blocks[2].label).toBe("Interval 2 of 3 · on 120%");
  });

  test("accepts the PowerOnLow/PowerOnHigh interval variant",({parser})=>{
    // given
    const xml=wrap(`<IntervalsT Repeat="1" OnDuration="60" OffDuration="60" PowerOnLow="0.9" PowerOnHigh="1.0" PowerOffLow="0.5" PowerOffHigh="0.6"/>`);
    // when
    const [on,off]=parseZwo(xml,parser).blocks;
    // then
    expect(on.lo).toBeCloseTo(92);
    expect(off.lo).toBeCloseTo(50);
  });

  test("keeps free ride and max effort in SIM",({parser})=>{
    // given
    const xml=wrap(`<FreeRide Duration="600" FlatRoad="1"/><MaxEffort Duration="20"/>`);
    // when
    const blocks=parseZwo(xml,parser).blocks;
    // then
    expect(blocks.map(b=>[b.kind,b.control])).toEqual([["z2","sim"],["over","sim"]]);
  });

  test("ignores text events inside blocks",({parser})=>{
    // given
    const xml=wrap(`<SteadyState Duration="60" Power="0.6"><textevent timeoffset="10" message="go"/></SteadyState>`);
    // when
    const blocks=parseZwo(xml,parser).blocks;
    // then
    expect(blocks).toHaveLength(1);
  });

  test.for([
    ["not XML","<workout_file><workout>",/valid XML/],
    ["the wrong root","<plan><workout/></plan>",/workout_file/],
    ["no workout section","<workout_file><name>x</name></workout_file>",/no <workout>/],
    ["no usable blocks",wrap(`<Unknown Duration="10"/>`),/no blocks/],
    ["a missing duration",wrap(`<SteadyState Power="0.7"/>`),/Duration/],
    ["a missing power",wrap(`<SteadyState Duration="60"/>`),/power target/]
  ])("rejects %s",([,xml,msg],{parser})=>{
    // given
    const input=xml;
    // when
    const attempt=()=>parseZwo(input,parser);
    // then
    expect(attempt).toThrow(ZwoError);
    expect(attempt).toThrow(msg);
  });
});

describe("kindFor",()=>{
  test("splits Zone 2, under and over at 80% and 100%",()=>{
    // given
    const pcts=[79,80,100,101];
    // when
    const out=pcts.map(kindFor);
    // then
    expect(out).toEqual(["z2","under","under","over"]);
  });
});
