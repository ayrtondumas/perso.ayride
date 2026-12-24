import {describe,test as base,expect} from "vitest";
import {builtGround} from "../../src/scene/built-ground.js";

const test=base.extend({
  grid:async({},use)=>use({tiles:[[0,0],[1,0]],size:40,cell:2}),
  // A flat 10 × 10 m roof `height` m up at (x, z): two triangles over the footprint.
  building:async({},use)=>use((x,z,height)=>({origin:[x,z],positions:new Float32Array([-5,height,-5,5,height,-5,5,height,5,-5,height,5]),indices:new Uint16Array([0,1,2,0,2,3])}))
});

describe("builtGround",()=>{
  test("marks the footprint grown by its margin, in the tile it lies in",({grid,building})=>{
    // given
    const list=[building(20,20,4)];
    // when
    const mask=builtGround(list,grid)(0);
    // then
    const at=(x,z)=>mask[Math.floor(z/2)*20+Math.floor(x/2)];
    expect(at(20,20)).toBe(1);
    expect(at(15.5,20)).toBe(1);
    expect(at(13.5,20)).toBe(1);
    expect(at(11,20)).toBe(0);
  });

  test("taller buildings get a wider margin, capped",({grid,building})=>{
    // given
    const list=[building(20,20,100)];
    // when
    const mask=builtGround(list,grid)(0);
    // then
    const at=(x,z)=>mask[Math.floor(z/2)*20+Math.floor(x/2)];
    expect(at(9.5,20)).toBe(1);
    expect(at(5,20)).toBe(0);
  });

  test("spills into the neighbouring tile, none for tiles without buildings",({grid,building})=>{
    // given
    const list=[building(38,20,4)];
    // when
    const masks=builtGround(list,grid);
    // then
    expect(masks(1)[10*20+0]).toBe(1);
    expect(builtGround([],grid)(0)).toBeNull();
  });
});
