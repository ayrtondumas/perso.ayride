import {describe,test,expect} from "vitest";
import {sunElevation,dayPalette,PAL} from "../../src/scene/sky.js";

const elevationOf=sunY=>Math.atan(sunY/Math.hypot(0.35,1))*180/Math.PI;

describe("sunElevation",()=>{
  test("follows a long summer day at Swiss latitudes",()=>{
    // given
    const [lat,lon]=[46.5,7];
    // when
    const [dawn,noon,dusk]=[6,13.55,21].map(h=>sunElevation(h,lat,lon));
    // then
    expect(dawn).toBeGreaterThan(1);
    expect(dawn).toBeLessThan(6);
    expect(noon).toBeCloseTo(66.9,0);
    expect(dusk).toBeGreaterThan(1);
    expect(dusk).toBeLessThan(6);
  });
});

describe("dayPalette",()=>{
  test("puts the sun at the asked elevation",()=>{
    // given
    const elevations=[4,20,60];
    // when
    const out=elevations.map(e=>elevationOf(dayPalette(e).sunY));
    // then
    out.forEach((e,i)=>expect(e).toBeCloseTo(elevations[i],5));
  });

  test("is the road's golden hour with a low sun and blends towards noon",()=>{
    // given
    const low=dayPalette(2),mid=dayPalette(9.5),noon=dayPalette(80);
    // when
    const blend=mid.turbidity;
    // then
    expect(low.hor.getHex()).toBe(PAL.road.hor.getHex());
    expect(blend).toBeCloseTo((PAL.road.turbidity+PAL.under.turbidity)/2,5);
    expect(noon.rayleigh).toBe(1);
  });
});
