import {describe,test as base,expect} from "vitest";
import * as THREE from "three";
import {createTerrain} from "../../src/scene/terrain.js";

const W=200,H=200,CELL=20;

const test=base.extend({
  // 4 × 4 km at 20 m, 10 m high land east of x = 0, a lake bed 5 m under the water west of it.
  region:async({},use)=>{
    const heights=new Float32Array(W*H);
    for(let j=0;j<H;j++)for(let i=0;i<W;i++)heights[j*W+i]=i<W/2?-5:10;
    await use({meta:{width:W,height:H,metersPerPixel:CELL,extent:[W*CELL,H*CELL],route:[[-1000,0],[1000,0]],waterLevel:0},heights});
  },
  terrain:async({region},use)=>use(createTerrain(region,{dense:[20,20]})),
  inside:async({},use)=>use(m=>m.geometry.boundingBox)
});

describe("terrain chunks",()=>{
  test("share one vertex buffer and together cover every grid cell once",({terrain})=>{
    // given
    const chunks=terrain.mesh.children;
    // when
    const positions=new Set(chunks.map(m=>m.geometry.attributes.position));
    const quads=chunks.reduce((a,m)=>a+m.geometry.index.count/6,0);
    // then
    expect(positions.size).toBe(1);
    const count=chunks[0].geometry.attributes.position.count;
    const side=Math.sqrt(count);
    expect(quads).toBe((side-1)*(side-1));
  });

  test("hides chunks wholly under a lake and keeps those reaching the shore",({terrain,inside})=>{
    // given
    const levelAt=(x)=>x<0?0:null;
    // when
    terrain.hideUnderWater(levelAt);
    // then
    for(const m of terrain.mesh.children){
      const {min,max}=inside(m),centre=(min.x+max.x)/2;
      expect(m.visible).toBe(!(centre<0&&max.y<-0.5));
    }
    expect(terrain.mesh.children.some(m=>!m.visible)).toBe(true);
  });

  test("hides chunks wholly under detail tiles only",({terrain,inside})=>{
    // given
    const T=400,data=new Uint8Array(4*4*4);
    for(let j=0;j<4;j++)for(let i=0;i<4;i++)data[(j*4+i)*4]=255;
    const mask=new THREE.DataTexture(data,4,4);
    // when
    terrain.setMask(mask,[-2,-2],[4,4],T);
    // then
    for(const m of terrain.mesh.children){
      const {min,max}=inside(m),covered=min.x>=-800&&max.x<=800&&min.z>=-800&&max.z<=800;
      expect(m.visible).toBe(!covered);
    }
    expect(terrain.mesh.children.some(m=>!m.visible)).toBe(true);
  });
});
