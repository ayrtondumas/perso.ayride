import {describe,test as base,expect} from "vitest";
import {Decoder,Stream} from "@garmin/fitsdk";
import {encodeActivity} from "../../src/record/fit.js";

const decode=bytes=>{
  const d=new Decoder(Stream.fromByteArray(bytes));
  return{isFit:d.isFIT(),intact:d.checkIntegrity(),...d.read()};
};

const test=base.extend({
  ride:async({},use)=>{
    const t0=Date.UTC(2026,9,30,7,0,0);
    const records=Array.from({length:120},(_,i)=>({
      timestamp:new Date(t0+i*1000),power:i<60?150:260,cadence:90,heartRate:130,speed:8,distance:(i+1)*8
    }));
    use({records,laps:[{startIndex:0,label:"easy"},{startIndex:60,label:"over"}]});
  }
});

describe("encodeActivity",()=>{
  test("produces a valid FIT file",({ride})=>{
    // given
    const input=ride;
    // when
    const out=decode(encodeActivity(input));
    // then
    expect(out.isFit).toBe(true);
    expect(out.intact).toBe(true);
    expect(out.errors).toEqual([]);
  });

  test("writes every record with power, cadence and distance",({ride})=>{
    // given
    const input=ride;
    // when
    const {messages}=decode(encodeActivity(input));
    // then
    expect(messages.recordMesgs).toHaveLength(120);
    expect(messages.recordMesgs[0]).toMatchObject({power:150,cadence:90,heartRate:130,distance:8});
    expect(messages.recordMesgs[119].power).toBe(260);
  });

  test("marks the ride as a virtual cycling activity with one lap per block",({ride})=>{
    // given
    const input=ride;
    // when
    const {messages}=decode(encodeActivity(input));
    // then
    expect(messages.fileIdMesgs[0].type).toBe("activity");
    expect(messages.sessionMesgs[0]).toMatchObject({sport:"cycling",subSport:"virtualActivity",numLaps:2,avgPower:205,maxPower:260,totalDistance:960});
    expect(messages.lapMesgs.map(l=>[l.avgPower,l.totalDistance,l.totalElapsedTime])).toEqual([[150,480,60],[260,480,60]]);
    expect(messages.activityMesgs).toHaveLength(1);
  });

  test("refuses an empty recording",()=>{
    // given
    const empty={records:[]};
    // when
    const attempt=()=>encodeActivity(empty);
    // then
    expect(attempt).toThrow(/Nothing recorded/);
  });

  test("writes the GPS track and altitude when the records have them",({ride})=>{
    // given
    const records=ride.records.map((r,i)=>({...r,lat:46.4925+i*1e-5,lon:6.6831,altitude:420.4+i*0.2}));
    // when
    const {messages}=decode(encodeActivity({...ride,records}));
    // then
    expect(messages.recordMesgs[0].positionLat*180/2**31).toBeCloseTo(46.4925,6);
    expect(messages.recordMesgs[0].positionLong*180/2**31).toBeCloseTo(6.6831,6);
    expect(messages.recordMesgs[10].enhancedAltitude).toBeCloseTo(422.4,1);
  });

  test("marks the ride as a virtual cycling activity",({ride})=>{
    // given
    const input=ride;
    // when
    const {messages}=decode(encodeActivity(input));
    // then
    expect(messages.sessionMesgs[0]).toMatchObject({sport:"cycling",subSport:"virtualActivity"});
  });
});
