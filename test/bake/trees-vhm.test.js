import {describe,test as base,expect} from "vitest";
import {treetops,bakeVhmTrees,readVhm,VHM_URLS,MIX_URL} from "../../src/bake/trees-vhm.js";
import {projector} from "../../src/bake/terrain.js";
import {toLv95} from "../../src/bake/lv95.js";
import {TREE} from "../../src/scene/osm-format.js";

// Canopy height grid with gaussian crowns of `h` metres and `r` metres radius at the given cells.
const canopy=(n,crowns)=>{
  const g=new Float32Array(n*n);
  for(let r=0;r<n;r++)for(let c=0;c<n;c++)
    for(const [cc,rr,h,rad] of crowns)g[r*n+c]=Math.max(g[r*n+c],h*Math.exp(-((c-cc)**2+(r-rr)**2)/(2*rad*rad)));
  return g;
};

const test=base.extend({
  proj:async({},use)=>use(projector({south:46.60,west:7.04,north:46.63,east:7.07})),
  cogs:async({proj},use)=>{
    const reads=[];
    const [e0,n0]=toLv95(...proj.toLatLon(-200,200));
    // A 2 km² canopy with one 20 m tree every 10 m in LV95, and a 70 % conifer forest mixture.
    const readCog=async(url,[a,b,c,d],res)=>{
      reads.push(url);
      const width=Math.round((c-a)/res),height=Math.round((d-b)/res),data=new Float32Array(width*height);
      for(let r=0;r<height;r++)for(let k=0;k<width;k++){
        const e=a+(k+0.5)*res,n=d-(r+0.5)*res;
        data[r*width+k]=url===MIX_URL?70:Math.max(0,20-((e-e0)%10-5)**2-((n-n0)%10-5)**2);
      }
      return{data,width,height};
    };
    await use({reads,readCog});
  }
});

describe("treetops",()=>{
  test("finds one top per crown with its height",()=>{
    // given
    const chm=canopy(60,[[15,15,22,3],[40,20,14,2.5],[30,45,8,2]]);
    // when
    const tops=treetops(chm,60);
    // then
    expect(tops.map(([c,r])=>[c,r]).sort()).toEqual([[15,15],[30,45],[40,20]]);
    expect(tops.find(t=>t[0]===15)[2]).toBeCloseTo(22,0);
  });

  test("ignores shrubs below the minimum height",()=>{
    // given
    const chm=canopy(30,[[10,10,2,2],[20,20,6,2]]);
    // when
    const tops=treetops(chm,30,{minHeight:3});
    // then
    expect(tops).toHaveLength(1);
  });
});

describe("bakeVhmTrees",()=>{
  test("fails instead of reporting no coverage when the height model cannot be read",async({proj})=>{
    // given
    const readCog=async()=>{throw new Error("offline");};
    // when
    const attempt=bakeVhmTrees({proj,line:[[0,0],[200,0]]},{readCog});
    // then
    await expect(attempt).rejects.toThrow("offline");
  });

  test("places LiDAR trees along the route, off the road, typed by the forest mixture",async({proj,cogs})=>{
    // given
    const line=[[0,0],[200,0]];
    // when
    const r=await bakeVhmTrees({proj,line},{readCog:cogs.readCog},{block:200,corridor:40,roadClear:4.5});
    // then
    expect(r.meta.trees).toBeGreaterThan(50);
    const f=new Float32Array(r.files["trees-vhm.f32"]),types=new Set();
    for(let i=0;i<f.length;i+=4){
      const x=f[i],z=f[i+1],d=x<0?Math.hypot(x,z):x>200?Math.hypot(x-200,z):Math.abs(z);
      expect(d).toBeGreaterThanOrEqual(4.4);
      expect(d).toBeLessThanOrEqual(40.1);
      expect(f[i+2]).toBeGreaterThanOrEqual(3);
      types.add(f[i+3]);
    }
    expect(types).toEqual(new Set([TREE.CONIFER,TREE.BROADLEAF]));
  });
});

describe("readVhm",()=>{
  test("stitches the flight years: each pixel takes the year that has vegetation there",async()=>{
    // given
    const readCog=async url=>({width:2,height:1,data:Float32Array.from(url===VHM_URLS[3]?[0,25]:url===VHM_URLS[0]?[12,0]:[0,0])});
    // when
    const r=await readVhm({readCog},[0,0,2,1],1);
    // then
    expect(Array.from(r.data)).toEqual([12,25]);
  });

  test("still reads when some years fail",async()=>{
    // given
    const readCog=async url=>{if(url!==VHM_URLS[5])throw new Error("offline");return{width:1,height:1,data:Float32Array.from([9])};};
    // when
    const r=await readVhm({readCog},[0,0,1,1],1);
    // then
    expect(Array.from(r.data)).toEqual([9]);
  });
});
