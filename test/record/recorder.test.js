import {describe,test as base,expect} from "vitest";
import {createRecorder,speedFromPower} from "../../src/record/recorder.js";

const test=base.extend({
  clock:async({},use)=>use({ms:Date.UTC(2026,9,30,7,0,0)}),
  recorder:async({clock},use)=>use(createRecorder({now:()=>clock.ms}))
});

describe("recorder",()=>{
  test("writes one record per wall-clock second",({recorder,clock})=>{
    // given
    recorder.start();
    // when
    for(let i=0;i<30;i++){recorder.sample({power:200,speedKmh:36,cadence:90});clock.ms+=100;}
    // then
    expect(recorder.records).toHaveLength(3);
    expect(recorder.records.map(r=>r.distance)).toEqual([10,20,30]);
  });

  test("keeps the last reading for fields that did not update",({recorder,clock})=>{
    // given
    recorder.start();
    recorder.sample({power:180,cadence:85});
    clock.ms+=1000;
    // when
    recorder.sample({power:190});
    // then
    expect(recorder.records[1]).toMatchObject({power:190,cadence:85});
  });

  test("estimates speed from power without trainer speed",({recorder})=>{
    // given
    recorder.start();
    // when
    recorder.sample({power:200});
    // then
    expect(recorder.records[0].speed).toBeCloseTo(speedFromPower(200));
  });

  test("starts a lap at the next record",({recorder,clock})=>{
    // given
    recorder.start();
    recorder.sample({power:100});clock.ms+=1000;recorder.sample({power:100});
    // when
    recorder.lap("Over 1");
    // then
    expect(recorder.laps).toEqual([{startIndex:0,label:null},{startIndex:2,label:"Over 1"}]);
  });

  test("records the position and altitude",({recorder})=>{
    // given
    recorder.start();
    // when
    recorder.sample({power:200,lat:46.5,lon:6.6,altitude:420});
    // then
    expect(recorder.records[0]).toMatchObject({lat:46.5,lon:6.6,altitude:420});
  });

  test("leaves a time gap without distance across a pause",({recorder,clock})=>{
    // given
    recorder.start();
    recorder.sample({power:200,speedKmh:36});
    clock.ms+=1000;recorder.sample({power:200});
    recorder.pause();
    // when
    clock.ms+=60000;recorder.sample({power:200});
    recorder.resume();
    recorder.sample({power:200});
    // then
    expect(recorder.records.map(r=>[(r.timestamp-recorder.records[0].timestamp)/1000,r.distance])).toEqual([[0,10],[1,20],[61,30]]);
  });

  test("ignores samples when not recording",({recorder})=>{
    // given
    const r=recorder;
    // when
    r.sample({power:100});
    // then
    expect(r.records).toEqual([]);
  });
});

describe("speedFromPower",()=>{
  test("gives a plausible flat-road speed",()=>{
    // given
    const watts=[0,100,250];
    // when
    const kmh=watts.map(w=>speedFromPower(w)*3.6);
    // then
    expect(kmh[0]).toBe(0);
    expect(kmh[1]).toBeGreaterThan(24);
    expect(kmh[1]).toBeLessThan(30);
    expect(kmh[2]).toBeGreaterThan(34);
    expect(kmh[2]).toBeLessThan(40);
  });
});
