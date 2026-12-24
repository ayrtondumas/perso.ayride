import {describe,test as base,expect} from "vitest";
import {createPedalo,PEDALO} from "../../src/scene/boat/pedalo.js";

const test=base.extend({
  pedalo:async({},use)=>use(createPedalo())
});

const TURN=Math.PI*2;

describe("pedalo drivetrain",()=>{
  test("turns the cranks once per pedal stroke at the trainer cadence",({pedalo})=>{
    // given
    const cadence=90;
    // when
    for(let i=0;i<60;i++)pedalo.update({dt:1/60,cadence});
    // then
    expect(pedalo.crankAngle).toBeCloseTo(1.5*TURN,6);
    expect(pedalo.parts.crank.rotation.x).toBeCloseTo(-1.5*TURN,6);
  });

  test("turns the paddle wheel in sync with the cadence",({pedalo})=>{
    // given
    const cadence=60;
    // when
    pedalo.update({dt:1,cadence});
    // then
    expect(PEDALO.ratio).toBe(1);
    expect(pedalo.wheelAngle).toBeCloseTo(TURN,6);
    expect(pedalo.parts.wheel.rotation.x).toBeCloseTo(-TURN,6);
  });

  test("stops when you stop pedalling",({pedalo})=>{
    // given
    pedalo.update({dt:0.5,cadence:80});
    const before=pedalo.crankAngle;
    // when
    pedalo.update({dt:2,cadence:0});
    // then
    expect(pedalo.crankAngle).toBe(before);
  });
});
