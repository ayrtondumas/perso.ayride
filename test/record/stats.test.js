import {describe,test,expect} from "vitest";
import {rideStats} from "../../src/record/stats.js";

const t0=Date.UTC(2026,9,30,7,0,0);
const ride=(n,f)=>Array.from({length:n},(_,i)=>({timestamp:new Date(t0+i*1000),power:200,speed:8,distance:(i+1)*8,...f(i)}));

describe("rideStats",()=>{
  test("sums energy and averages power, heart rate and cadence",()=>{
    // given
    const records=ride(60,i=>({heartRate:i<30?120:140,cadence:90}));
    // when
    const s=rideStats(records);
    // then
    expect(s).toMatchObject({seconds:60,distance:480,avgPower:200,maxPower:200,np:200,kj:12,avgHr:130,maxHr:140,avgCadence:90,gain:null});
  });

  test("weights hard efforts above the average in normalized power",()=>{
    // given
    const records=ride(120,i=>({power:i%60<30?100:300}));
    // when
    const s=rideStats(records);
    // then
    expect(s.avgPower).toBe(200);
    expect(s.np).toBeGreaterThan(215);
  });

  test("leaves pauses out of the moving time",()=>{
    // given
    const records=[...ride(10,()=>({})),...ride(10,i=>({timestamp:new Date(t0+(600+i)*1000)}))];
    // when
    const s=rideStats(records);
    // then
    expect(s.seconds).toBe(20);
  });

  test("counts climbing without the altitude noise",()=>{
    // given
    const records=ride(200,i=>({altitude:400+(i<100?i:200-i)+(i%2?0.8:-0.8)}));
    // when
    const s=rideStats(records);
    // then
    expect(s.gain).toBeGreaterThan(95);
    expect(s.gain).toBeLessThan(102);
  });

  test("has nothing to say about an empty ride",()=>{
    // given
    const records=[];
    // when
    const s=rideStats(records);
    // then
    expect(s).toBeNull();
  });
});
