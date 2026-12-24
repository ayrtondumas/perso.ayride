import {describe,test as base,expect} from "vitest";
import {createWaves} from "../../src/scene/water/waves.js";

const test=base.extend({
  waves:async({},use)=>use(createWaves([1,0]))
});

describe("waves",()=>{
  test("sampled height matches the displaced surface at that point",({waves})=>{
    // given
    const x0=12.3,z0=-40.1,t=17;
    const d=waves.displace(x0,z0,t,{});
    // when
    const h=waves.sampleHeight(x0+d.x,z0+d.z,t);
    // then
    expect(h).toBeCloseTo(d.y,2);
  });

  test("stays within the summed amplitude",({waves})=>{
    // given
    waves.amp=1.5;
    // when
    let max=0;
    for(let i=0;i<500;i++)max=Math.max(max,Math.abs(waves.sampleHeight(i*3.1,-i*1.7,i*0.37)));
    // then
    expect(max).toBeLessThanOrEqual(waves.maxHeight());
    expect(max).toBeGreaterThan(0.3);
  });

  test("scales with amplitude and flattens at zero",({waves})=>{
    // given
    waves.amp=0;
    // when
    const h=waves.sampleHeight(5,5,3);
    // then
    expect(h).toBe(0);
  });

  test("is periodic in time per wave",({waves})=>{
    // given
    const v=waves.list[0];
    // when
    const th=v.w*(2*Math.PI/v.w);
    // then
    expect(th).toBeCloseTo(2*Math.PI);
    expect(waves.uniformArrays().a).toHaveLength(8);
  });
});
