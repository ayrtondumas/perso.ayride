import {describe,test as base,expect} from "vitest";
import {createWakeMap} from "../../src/scene/wake-map.js";

const test=base.extend({
  wake:async({},use)=>use(createWakeMap({size:16,res:64}))
});

describe("wake map",()=>{
  test("a particle stamps a disc centred on itself",({wake})=>{
    // given
    wake.emit(8,8,0,0,10,{foam:1});
    // when
    wake.update(1/60);
    // then
    const centre=wake.sample(8,8).foam;
    expect(centre).toBeGreaterThan(0);
    expect(wake.sample(8.5,8).foam).toBeCloseTo(wake.sample(7.5,8).foam,6);
    expect(wake.sample(8.5,8).foam).toBeLessThan(centre);
    expect(wake.sample(12,8).foam).toBe(0);
  });

  test("a disc over the edge wraps to the other side",({wake})=>{
    // given
    wake.emit(0.05,8,0,0,10,{foam:1});
    // when
    wake.update(1/60);
    // then
    expect(wake.sample(-0.3,8).foam).toBeGreaterThan(0);
    expect(wake.sample(15.7,8).foam).toBeCloseTo(wake.sample(-0.3,8).foam,9);
  });

  test("foam fades out to exactly zero once the particles are gone",({wake})=>{
    // given
    wake.emit(8,8,0,0,0.5,{foam:1,aer:1,wave:1});
    // when
    for(let i=0;i<60*40;i++)wake.update(1/60);
    // then
    expect(wake.count).toBe(0);
    expect(wake.sample(8,8)).toEqual({foam:0,aer:0,wave:0});
    expect(wake.texture.image.data.every(v=>v===0)).toBe(true);
  });

  test("dips the surface by the crest height, saturating like the texture",({wake})=>{
    // given
    for(let i=0;i<40;i++)wake.emit(8,8,0,0,10,{wave:1,aer:0});
    // when
    wake.update(1/60);
    // then
    expect(wake.sample(8,8).wave).toBeGreaterThan(0);
    expect(wake.dip(8,8,1.05)).toBeCloseTo(Math.min(1,wake.sample(8,8).wave)*1.05,9);
    expect(wake.dip(14,8,1.05)).toBe(0);
  });
});
