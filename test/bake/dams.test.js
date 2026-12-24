import {describe,test as base,expect} from "vitest";
import {bakeDams,decodeDams} from "../../src/bake/dams.js";
import {projector} from "../../src/bake/terrain.js";

const test=base.extend({
  proj:async({},use)=>use(projector({south:46.40,west:7.00,north:46.45,east:7.06})),
  // One dam returned twice (two chunks), one with a missing node, and a node that is not a way.
  overpass:async({},use)=>use(async()=>[
    {type:"way",id:1,geometry:[{lat:46.425,lon:7.03},{lat:46.426,lon:7.031}]},
    {type:"way",id:1,geometry:[{lat:46.425,lon:7.03},{lat:46.426,lon:7.031}]},
    {type:"way",id:2,geometry:[{lat:46.42,lon:7.02},null,{lat:46.421,lon:7.022}]},
    {type:"node",id:3,lat:46.42,lon:7.02}
  ])
});

describe("bakeDams",()=>{
  test("keeps each OSM dam line once, in local metres",async({proj,overpass})=>{
    // given
    const line=[[0,0],[1000,0]];
    // when
    const r=await bakeDams({proj,line},{overpass});
    // then
    const dams=decodeDams(new Float32Array(r.files["dams.f32"]));
    expect(r.meta.count).toBe(2);
    expect(dams.map(d=>d.length)).toEqual([2,2]);
    expect(dams[0][0]).toEqual(proj.toLocal(46.425,7.03).map(v=>Math.round(v*10)/10));
  });
});
