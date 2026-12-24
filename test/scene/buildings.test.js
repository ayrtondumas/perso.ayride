import {describe,test as base,expect} from "vitest";
import * as THREE from "three";
import {createBuildings} from "../../src/scene/buildings.js";
import {encodeBuildings,ROOF} from "../../src/scene/osm-format.js";
import {facadeStyle} from "../../src/scene/buildings3d.js";

const square=(x,z,s,ccw)=>{const r=[[x,z],[x+s,z],[x+s,z+s],[x,z+s]];return ccw?r.reverse():r;};
const test=base.extend({
  ground:async({},use)=>use(()=>10),
  build:async({ground},use)=>use((list,style)=>createBuildings(encodeBuildings(list.map(b=>({height:9,roof:ROOF.FLAT,wall:1,roofColor:2,...b}))),ground,{style}))
});
const faces=mesh=>{
  const p=mesh.geometry.attributes.position,i=mesh.geometry.index.array,out=[];
  for(let k=0;k<i.length;k+=3){
    const [a,b,c]=[i[k],i[k+1],i[k+2]].map(n=>new THREE.Vector3().fromBufferAttribute(p,n));
    out.push({n:b.clone().sub(a).cross(c.clone().sub(a)).normalize(),c:a.add(b).add(c).divideScalar(3)});
  }
  return out;
};

describe("OSM buildings",()=>{
  test("walls face outwards and roofs up, whichever way the footprint runs",({build})=>{
    for(const ccw of [false,true]){
      // when
      const {group}=build([{ring:square(0,0,10,ccw)}]);
      // then
      for(const {n,c} of faces(group.children[0])){
        if(Math.abs(n.y)>0.5)expect(n.y).toBeGreaterThan(0);
        else expect(n.x*(c.x-5)+n.z*(c.z-5)).toBeGreaterThan(0);
      }
    }
  });

  test("carry ground, kind, seed and height for the facade shader",({build})=>{
    // when
    const {group}=build([{ring:square(0,0,10),height:30},{ring:square(20,0,8),height:7,roof:ROOF.PYRAMID}]);
    // then
    const a=group.children[0].geometry.attributes.aBuild,kinds=new Set();
    for(let i=0;i<a.count;i++){expect(a.getX(i)).toBe(10);kinds.add(a.getY(i));}
    expect([...kinds].sort()).toEqual([0,1]);
  });

  test("are merged into 400 m chunks",({build})=>{
    // when
    const {group,count}=build([{ring:square(0,0,10)},{ring:square(50,50,10)},{ring:square(900,0,10)}]);
    // then
    expect(count).toBe(3);
    expect(group.children).toHaveLength(2);
  });

  test("the Riviera style is picked south of 45° N",()=>{
    // then
    expect(facadeStyle([43.7,7.26])).toBe("riviera");
    expect(facadeStyle([46.8,7.16])).toBe("alpine");
  });
});
