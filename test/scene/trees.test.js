import {describe,test as base,expect} from "vitest";
import {neighbourDistances} from "../../src/scene/trees.js";

const test=base.extend({
  // Two trees 3 m apart, a third 5 m from the second, and a lone tree far away; [x, z, height, type].
  trees:async({},use)=>use(Float32Array.from([0,0,20,0, 3,0,22,1, 3,5,18,0, 500,500,15,0]))
});

describe("trees",()=>{
  test("measures each tree's nearest neighbour across grid cells",({trees})=>{
    // given
    const radius=10;
    // when
    const out=neighbourDistances(trees,radius);
    // then
    expect(Array.from(out.subarray(0,3))).toEqual([3,3,5]);
  });

  test("leaves trees without a neighbour within the radius unbounded",({trees})=>{
    // given
    const radius=4;
    // when
    const out=neighbourDistances(trees,radius);
    // then
    expect(Array.from(out)).toEqual([3,3,Infinity,Infinity]);
  });
});
