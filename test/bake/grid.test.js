import {describe,test as base,expect,vi} from "vitest";
import {cellsAlong,cellBbox,overpassAlong,nearRoute,limited,OVERPASS_CELL} from "../../src/bake/grid.js";
import {projector} from "../../src/bake/terrain.js";
import {segmentIndex} from "../../src/bake/gpx.js";

const test=base.extend({
  // Two courses projected around different centres; the second rides the first one's middle part.
  long:async({},use)=>use(projector({south:46.60,west:7.50,north:46.70,east:7.70})),
  short:async({},use)=>use(projector({south:46.64,west:7.58,north:46.66,east:7.62})),
  ride:async({},use)=>use((proj,from,to)=>[from,to].map(([lat,lon])=>proj.toLocal(lat,lon)))
});
const keys=cells=>cells.map(c=>cellBbox(c,OVERPASS_CELL).join(","));

describe("bake grid",()=>{
  test("cells are fixed on the globe, whatever the course",({long,short,ride})=>{
    // given
    const a=ride(long,[46.62,7.52],[46.68,7.68]),b=ride(short,[46.645,7.585],[46.655,7.615]);
    // when
    const ca=keys(cellsAlong(a,long,800)),cb=keys(cellsAlong(b,short,800));
    // then
    expect(cb.length).toBeGreaterThan(0);
    cb.forEach(k=>expect(ca).toContain(k));
  });

  test("a cell's bbox has fixed decimals on the grid",()=>{
    // when
    const box=cellBbox([2331,254],OVERPASS_CELL);
    // then
    expect(box).toEqual([46.62,7.62,46.64,7.65]);
  });

  test("a wider reach takes in more cells",({long,ride})=>{
    // given
    const line=ride(long,[46.62,7.52],[46.68,7.68]);
    // when
    const near=cellsAlong(line,long,250),far=cellsAlong(line,long,2500);
    // then
    expect(far.length).toBeGreaterThan(near.length);
    keys(near).forEach(k=>expect(keys(far)).toContain(k));
  });

  test("asks Overpass once per cell and counts the failed ones",async({long,ride})=>{
    // given
    const line=ride(long,[46.62,7.52],[46.68,7.68]),total=cellsAlong(line,long,400).length;
    let calls=0;
    const overpass=vi.fn(async q=>{if(calls++===0)throw new Error("busy");return[{id:calls,q}];});
    // when
    const r=await overpassAlong({proj:long,line},400,bbox=>bbox.join(","),{overpass});
    // then
    expect(new Set(overpass.mock.calls.map(c=>c[0])).size).toBe(total);
    expect(r).toMatchObject({cells:total,failed:1});
    expect(r.elements).toHaveLength(total-1);
  });

  test("a line is near the route when one of its points is within reach",()=>{
    // given
    const index=segmentIndex([[0,0],[1000,0]],100);
    // when
    const near=nearRoute(index,[[500,900],[500,240]],250),far=nearRoute(index,[[500,900],[500,260]],250);
    // then
    expect(near).toBe(true);
    expect(far).toBe(false);
  });

  test("a limited function runs at most n calls at once, in order",async()=>{
    // given
    let active=0,peak=0;const order=[];
    const slow=limited(async k=>{active++;peak=Math.max(peak,active);await new Promise(r=>setTimeout(r,5));order.push(k);active--;return k*2;},2);
    // when
    const out=await Promise.all([1,2,3,4,5].map(k=>slow(k)));
    // then
    expect(out).toEqual([2,4,6,8,10]);
    expect(peak).toBe(2);
    expect(order).toEqual([1,2,3,4,5]);
  });

  test("a failed call frees its slot",async()=>{
    // given
    const f=limited(async k=>{if(k===1)throw new Error("busy");return k;},1);
    // when
    const out=await Promise.allSettled([f(1),f(2)]);
    // then
    expect(out.map(r=>r.status)).toEqual(["rejected","fulfilled"]);
  });
});
