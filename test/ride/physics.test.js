import {describe,test,expect} from "vitest";
import {speedFromPower,acceleration} from "../../src/ride/physics.js";

describe("speedFromPower on a grade",()=>{
  test("climbs slower than it rides the flat",()=>{
    // given
    const watts=250;
    // when
    const [flat,climb]=[0,0.08].map(g=>speedFromPower(watts,g)*3.6);
    // then
    expect(climb).toBeLessThan(flat/2);
    expect(climb).toBeGreaterThan(9);
    expect(climb).toBeLessThan(14);
  });

  test("rolls downhill without pedalling",()=>{
    // given
    const grade=-0.06;
    // when
    const kmh=speedFromPower(0,grade)*3.6;
    // then
    expect(kmh).toBeGreaterThan(45);
    expect(kmh).toBeLessThan(65);
  });

  test("stands still on the flat without power",()=>{
    // given
    const watts=0;
    // when
    const v=speedFromPower(watts,0);
    // then
    expect(v).toBe(0);
  });
});

describe("acceleration",()=>{
  test("is zero at the steady speed",()=>{
    // given
    const v=speedFromPower(200,0.03);
    // when
    const a=acceleration(200,v,0.03);
    // then
    expect(Math.abs(a)).toBeLessThan(1e-6);
  });

  test("slows a coasting rider on a climb",()=>{
    // given
    const v=8;
    // when
    const a=acceleration(0,v,0.05);
    // then
    expect(a).toBeLessThan(-0.4);
  });
});

describe("climbing from a standstill",()=>{
  const ride=(watts,grade,seconds)=>{
    let v=0;
    for(let t=0;t<seconds;t+=0.1)v=Math.max(0,v+acceleration(watts,v,grade)*0.1);
    return v;
  };

  test.each([[200,0.17],[110,0.09],[150,0.2]])("reaches the steady speed at %i W on a %f grade",(watts,grade)=>{
    // given
    const steady=speedFromPower(watts,grade);
    // when
    const v=ride(watts,grade,60);
    // then
    expect(steady).toBeGreaterThan(0.5);
    expect(v).toBeCloseTo(steady,2);
  });
});
