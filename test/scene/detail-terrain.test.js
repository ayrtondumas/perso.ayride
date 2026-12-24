import {describe,test as base,expect} from "vitest";
import {createDetailTerrain,dequantize,softenRoadEdges} from "../../src/scene/detail-terrain.js";

const test=base.extend({
  base:async({},use)=>use({surfaceAt:()=>0,setHoles:()=>{}}),
  // Two neighbouring 100 m tiles at 10 m spacing, flat at 50 m.
  detail:async({base},use)=>{
    const n=11,heights=new Float32Array(2*n*n).fill(50);
    await use(createDetailTerrain({detail:{size:100,cell:10,tiles:[[0,0],[1,0]],imagery:[0,0]},heights,resolve:f=>f,waterLevel:0,base}));
  }
});

describe("detail terrain",()=>{
  test("keeps its own heights inside the tiles",({detail})=>{
    // given
    const p=[50,50];
    // when
    const h=detail.surfaceAt(...p);
    // then
    expect(h).toBeCloseTo(50);
  });

  test("eases outer edges into the base terrain so there is no seam",({detail})=>{
    // given
    const edges=[[0,50],[199.99,50],[50,0],[50,99.99]];
    // when
    const hs=edges.map(p=>detail.surfaceAt(...p));
    // then
    hs.forEach(h=>expect(Math.abs(h)).toBeLessThan(0.1));
  });

  test("leaves the edge shared by two tiles untouched",({detail})=>{
    // given
    const shared=[100,50];
    // when
    const h=detail.surfaceAt(...shared);
    // then
    expect(h).toBeCloseTo(50);
  });

  test("answers null outside the tiles so the base terrain takes over",({detail})=>{
    // given
    const p=[-50,50];
    // when
    const h=detail.surfaceAt(...p);
    // then
    expect(h).toBeNull();
  });

  test("draws far tiles at half resolution and near ones in full",async()=>{
    // given
    const n=11,heights=new Float32Array(2*n*n),base={surfaceAt:()=>0,setHoles:()=>{}};
    const detail=createDetailTerrain({detail:{size:100,cell:10,tiles:[[0,0],[9,0]],imagery:[0,0]},heights,resolve:f=>f,waterLevel:0,base});
    const tileAt=x=>detail.group.children.find(m=>m.geometry.attributes.position.array[0]===x&&m.geometry.attributes.position.count>n*n);
    // when
    detail.update(50,50);
    await new Promise(r=>setTimeout(r,0));
    // then
    const near=tileAt(0),far=tileAt(900);
    expect(near.geometry.index.count/6).toBe((n-1)**2+4*(n-1));
    expect(far.geometry.index.count/6).toBe(((n-1)/2)**2+4*(n-1)/2);
    // when
    detail.update(950,50);
    // then
    expect(tileAt(900).geometry.index.count/6).toBe((n-1)**2+4*(n-1));
  });
});

describe("dequantize",()=>{
  const STEP=0.125,N=21;
  const ramp=(tiles,slope)=>{
    const h=new Float32Array(tiles.length*N*N);
    tiles.forEach(([i],k)=>{for(let r=0;r<N;r++)for(let c=0;c<N;c++)h[k*N*N+r*N+c]=Math.round(((i*(N-1)+c)*2*slope)/STEP)*STEP;});
    return h;
  };
  const test=base.extend({
    tiles:async({},use)=>use([[0,0],[1,0]]),
    heights:async({tiles},use)=>use(ramp(tiles,0.01))
  });

  test("turns stored terraces back into a slope",({tiles,heights})=>{
    // given
    const truth=c=>c*2*0.01,row=10*N;
    // when
    dequantize(heights,tiles,N,STEP);
    // then
    for(let c=4;c<N;c++)expect(Math.abs(heights[row+c]-truth(c))).toBeLessThan(0.03);
  });

  test("keeps every height within half a step of the stored one",({tiles,heights})=>{
    // given
    const stored=heights.slice();
    // when
    dequantize(heights,tiles,N,STEP);
    // then
    heights.forEach((h,x)=>expect(Math.abs(h-stored[x])).toBeLessThanOrEqual(STEP/2+1e-6));
  });

  test("gives the edge two tiles share the same height on both sides",({tiles,heights})=>{
    // given
    const left=r=>r*N+N-1,right=r=>N*N+r*N;
    // when
    dequantize(heights,tiles,N,STEP);
    // then
    for(let r=0;r<N;r++)expect(heights[left(r)]).toBeCloseTo(heights[right(r)],5);
  });
});

describe("softenRoadEdges",()=>{
  const N=21,CELL=2,T=40;
  const cut=()=>{
    const h=new Float32Array(N*N);
    for(let r=0;r<N;r++)for(let c=0;c<N;c++){const d=Math.abs(c*CELL-20);h[r*N+c]=d<=4.5?0:Math.min(2,(d-4.5)*0.5);}
    return h;
  };
  const test=base.extend({
    tiles:async({},use)=>use([[0,0]]),
    heights:async({},use)=>use(cut()),
    line:async({},use)=>use([[20,-10],[20,50]])
  });

  test("keeps the road's own flat",({tiles,heights,line})=>{
    // given
    const row=10*N;
    // when
    softenRoadEdges(heights,tiles,N,CELL,T,line);
    // then
    for(let c=8;c<=12;c++)expect(heights[row+c]).toBe(0);
  });

  test("rounds off the crease where the cut meets the slope",({tiles,heights,line})=>{
    // given
    const row=10*N,before=heights.slice(),bend=x=>Math.abs(x[row+15]-2*x[row+14]+x[row+13]);
    // when
    softenRoadEdges(heights,tiles,N,CELL,T,line);
    // then
    expect(bend(heights)).toBeLessThan(bend(before));
  });

  test("leaves ground far from the road alone",({tiles,heights,line})=>{
    // given
    const row=10*N,before=heights.slice();
    // when
    softenRoadEdges(heights,tiles,N,CELL,T,line);
    // then
    expect(heights[row+0]).toBe(before[row+0]);
    expect(heights[row+20]).toBe(before[row+20]);
  });
});
