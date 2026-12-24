import {describe,test as base,expect} from "vitest";
import {treeKind,parseElements,prepareBuildings,buildingHeight,roofFor,simplify,pointInPolygon,polygonArea,distanceToPolyline,scatterTrees,cellQuery,rng,ROOF,TREE} from "../../src/bake/osm.js";
import {encodeBuildings,decodeBuildings} from "../../src/scene/osm-format.js";

const square=(x,z,s)=>[[x,z],[x+s,z],[x+s,z+s],[x,z+s]];
const way=(id,tags,ring)=>({type:"way",id,tags,geometry:[...ring,ring[0]].map(([x,z])=>({lat:z,lon:x}))});

const test=base.extend({
  rnd:async({},use)=>use(rng(3)),
  toLocal:async({},use)=>use((lat,lon)=>[lon,lat]),
  keepAll:async({},use)=>use(()=>true)
});

describe("geometry helpers",()=>{
  test("measures area and containment",()=>{
    // given
    const ring=square(0,0,10);
    // when
    const out=[polygonArea(ring),pointInPolygon([5,5],ring),pointInPolygon([15,5],ring)];
    // then
    expect(out).toEqual([100,true,false]);
  });

  test("drops nearly collinear points when simplifying",()=>{
    // given
    const ring=[[0,0],[5,0.1],[10,0],[10,10],[0,10]];
    // when
    const out=simplify(ring,0.5);
    // then
    expect(out).toEqual([[0,0],[10,0],[10,10],[0,10]]);
  });

  test("measures distance to a polyline",()=>{
    // given
    const line=[[0,0],[100,0]];
    // when
    const d=[distanceToPolyline([50,30],line),distanceToPolyline([130,40],line)];
    // then
    expect(d).toEqual([30,50]);
  });
});

describe("building heights and roofs",()=>{
  test("prefers explicit height, then levels",({rnd})=>{
    // given
    const tagged=[{building:"yes",height:"12.5 m"},{building:"yes","building:levels":"4"}];
    // when
    const out=tagged.map(t=>buildingHeight(t,200,rnd));
    // then
    expect(out).toEqual([12.5,13]);
  });

  test("guesses by type when untagged",({rnd})=>{
    // given
    const types=["garage","house","apartments"];
    // when
    const [g,h,a]=types.map(b=>buildingHeight({building:b},100,rnd));
    // then
    expect(g).toBeLessThan(4);
    expect(h).toBeGreaterThan(6);expect(h).toBeLessThan(9.1);
    expect(a).toBeGreaterThan(12);
  });

  test("pitches small houses and keeps big blocks flat",()=>{
    // given
    const cases=[[{building:"house"},120],[{building:"yes"},900],[{building:"apartments"},150],[{building:"yes","roof:shape":"gabled"},900]];
    // when
    const out=cases.map(([t,a])=>roofFor(t,a));
    // then
    expect(out).toEqual([ROOF.PYRAMID,ROOF.FLAT,ROOF.FLAT,ROOF.PYRAMID]);
  });
});

describe("parseElements",()=>{
  test("sorts buildings, forests, parks and trees and skips duplicates",({toLocal})=>{
    // given
    const els=[
      way(1,{building:"house"},square(0,0,10)),way(1,{building:"house"},square(0,0,10)),
      way(2,{landuse:"forest"},square(50,50,100)),way(3,{leisure:"park"},square(200,0,50)),
      {type:"relation",id:4,tags:{natural:"wood"},members:[{role:"outer",geometry:[...square(0,300,40),[0,300]].map(([x,z])=>({lat:z,lon:x}))},{role:"inner",geometry:[]}]},
      {type:"node",id:5,lat:7,lon:8,tags:{natural:"tree"}}
    ];
    // when
    const out=parseElements(els,toLocal);
    // then
    expect(out.buildings).toHaveLength(1);
    expect(out.buildings[0].ring).toEqual(square(0,0,10));
    expect(out.forests).toHaveLength(2);
    expect(out.parks).toHaveLength(1);
    expect(out.trees).toEqual([[8,7,-1]]);
  });
});

describe("parseElements with missing nodes",()=>{
  test("drops the null points Overpass leaves in ways and multipolygon members",({toLocal})=>{
    // given
    const geo=pts=>pts.map(p=>p&&{lat:p[1],lon:p[0]});
    const els=[
      {type:"way",id:1,tags:{landuse:"forest"},geometry:geo([[0,0],[100,0],null,[100,100],[0,100],[0,0]])},
      {type:"relation",id:2,tags:{natural:"wood"},members:[{role:"outer",geometry:geo([[0,300],[40,300],null,[40,340],[0,340],[0,300]])}]}
    ];
    // when
    const out=parseElements(els,toLocal);
    // then
    expect(out.forests).toHaveLength(2);
    expect(out.forests.flat().every(p=>Number.isFinite(p[0])&&Number.isFinite(p[1]))).toBe(true);
  });
});

describe("prepareBuildings",()=>{
  test("drops tiny sheds, canopies and buildings outside the corridor",({rnd})=>{
    // given
    const list=[
      {ring:square(0,0,10),tags:{building:"house"}},
      {ring:square(0,0,3),tags:{building:"shed"}},
      {ring:square(0,0,20),tags:{building:"roof"}},
      {ring:square(5000,0,10),tags:{building:"house"}}
    ];
    // when
    const out=prepareBuildings(list,{keep:([x])=>x<1000,rnd});
    // then
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({roof:ROOF.PYRAMID});
  });

  test("round-trips through the binary format",({rnd,keepAll})=>{
    // given
    const list=prepareBuildings([{ring:square(1.25,-3.5,12),tags:{building:"apartments"}},{ring:[[0,0],[8,0],[4,6]],tags:{building:"yes"}}],{keep:keepAll,rnd});
    // when
    const back=decodeBuildings(encodeBuildings(list));
    // then
    expect(back.map(b=>b.ring)).toEqual(list.map(b=>b.ring.map(([x,z])=>[Math.fround(x),Math.fround(z)])));
    expect(back[0].height).toBeCloseTo(list[0].height,4);
  });
});

describe("scatterTrees",()=>{
  test("fills forests at the requested density and keeps single trees",({rnd,keepAll})=>{
    // given
    const input={forests:[square(0,0,100)],parks:[],trees:[[500,500]]};
    // when
    const f=scatterTrees(input,{rnd,keep:keepAll,density:0.01,conifer:()=>1});
    // then
    expect(f.length/4).toBeGreaterThanOrEqual(95);
    expect(f.length/4).toBeLessThanOrEqual(105);
    expect(f[3]).toBe(TREE.CONIFER);
  });

  test("caps the total",({rnd,keepAll})=>{
    // given
    const input={forests:[square(0,0,1000)],parks:[],trees:[]};
    // when
    const f=scatterTrees(input,{rnd,keep:keepAll,density:0.01,cap:500});
    // then
    expect(f.length/4).toBe(500);
  });
});

describe("cellQuery",()=>{
  test("asks for buildings, woods, parks and trees with geometry",()=>{
    // given
    const bbox=[46.5,6.6,46.55,6.65];
    // when
    const q=cellQuery(bbox);
    // then
    expect(q).toContain('way["building"](46.5,6.6,46.55,6.65)');
    expect(q).toContain('relation["landuse"="forest"]');
    expect(q).toContain('node["natural"="tree"]');
    expect(q.endsWith("out geom;")).toBe(true);
  });
});

describe("treeKind",()=>{
  test("palms from leaf_type or a palm genus, not from a palmate maple",()=>{
    // when
    const kinds=[{leaf_type:"palm"},{species:"Phoenix canariensis"},{genus:"Washingtonia"},{taxon:"Arecaceae"},{species:"Acer palmatum"}].map(treeKind);
    // then
    expect(kinds).toEqual([TREE.PALM,TREE.PALM,TREE.PALM,TREE.PALM,TREE.BROADLEAF]);
  });

  test("conifers from leaf_type or a needle genus, broadleaves from any other name",()=>{
    // when
    const kinds=[{leaf_type:"needleleaved"},{species:"Pinus pinea"},{species:"Cupressus sempervirens"},{genus:"Olea"},{leaf_type:"broadleaved"}].map(treeKind);
    // then
    expect(kinds).toEqual([TREE.CONIFER,TREE.CONIFER,TREE.CONIFER,TREE.BROADLEAF,TREE.BROADLEAF]);
  });

  test("an untagged tree is left for the runtime to pick",()=>{
    // then
    expect(treeKind({natural:"tree"})).toBe(TREE.UNKNOWN);
  });
});
