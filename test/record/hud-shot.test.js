import {describe,test,expect} from "vitest";
import {gradientStops,outerShadow,wrapLines} from "../../src/record/hud-shot.js";

describe("gradientStops",()=>{
  test("reads the colours of a top-to-bottom gradient and nothing else",()=>{
    // given
    const vertical="linear-gradient(rgb(32, 35, 38), rgb(12, 13, 15))",turned="linear-gradient(90deg, rgb(1, 2, 3), rgb(4, 5, 6))";
    // when
    const stops=[vertical,turned,"none"].map(gradientStops);
    // then
    expect(stops).toEqual([["rgb(32, 35, 38)","rgb(12, 13, 15)"],null,null]);
  });
});

describe("outerShadow",()=>{
  test("takes the first shadow that isn't inset",()=>{
    // given
    const css="rgba(255, 255, 255, 0.08) 0px 1px 0px 0px inset, rgba(0, 0, 0, 0.5) 0px 16px 36px 0px";
    // when
    const shadow=outerShadow(css);
    // then
    expect(shadow).toEqual({color:"rgba(0, 0, 0, 0.5)",x:0,y:16,blur:36});
    expect(outerShadow("none")).toBeNull();
  });
});

describe("wrapLines",()=>{
  test("breaks a wrapped text where the browser's line boxes end",()=>{
    // given
    const measure=s=>s.length*10;
    // when
    const lines=wrapLines("Pedal a little harder",[90,140],measure);
    // then
    expect(lines).toEqual(["Pedal a","little harder"]);
  });
});
