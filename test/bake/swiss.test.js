import {describe,test as base,expect} from "vitest";
import {toLv95,fromLv95,ecefToGeodetic,inSwitzerland} from "../../src/bake/lv95.js";
import {altiTiles,altiSampler,parseB3dm,buildingsFromB3dm,tilesetContents,buildingKind} from "../../src/bake/swiss.js";
import {corridorTiles,bakeDetailTerrain,bakeSwissBuildings} from "../../src/bake/swiss-stages.js";
import {encodeBuildings3d,decodeBuildings3d,weldBuilding,KIND} from "../../src/scene/buildings3d-format.js";
import {projector,HEIGHT_ENCODING} from "../../src/bake/terrain.js";

const A=6378137,E2=0.00669437999014;
const toEcef=(lat,lon,h)=>{
  const p=lat*Math.PI/180,l=lon*Math.PI/180,N=A/Math.sqrt(1-E2*Math.sin(p)**2);
  return[(N+h)*Math.cos(p)*Math.cos(l),(N+h)*Math.cos(p)*Math.sin(l),(N*(1-E2)+h)*Math.sin(p)];
};

// A b3dm with one glTF node holding a Draco primitive; `decodeDraco` returns whatever `geometry` says.
function b3dm({rtc,batch,nodes}){
  const json={asset:{version:"2.0"},scene:0,scenes:[{nodes:nodes.map((_,i)=>i)}],nodes,meshes:[{primitives:[{attributes:{},extensions:{KHR_draco_mesh_compression:{bufferView:0,attributes:{POSITION:0,_BATCHID:1}}}}]}],bufferViews:[{buffer:0,byteOffset:0,byteLength:4}],buffers:[{byteLength:4}]};
  const pad=(s,c=" ")=>s+c.repeat((4-s.length%4)%4);
  const enc=s=>new TextEncoder().encode(s);
  const js=enc(pad(JSON.stringify(json))),bin=new Uint8Array(4);
  const glb=new Uint8Array(12+8+js.length+8+bin.length),dv=new DataView(glb.buffer);
  dv.setUint32(0,0x46546c67,true);dv.setUint32(4,2,true);dv.setUint32(8,glb.length,true);
  dv.setUint32(12,js.length,true);dv.setUint32(16,0x4e4f534a,true);glb.set(js,20);
  dv.setUint32(20+js.length,bin.length,true);dv.setUint32(24+js.length,0x004e4942,true);
  const ft=enc(pad(JSON.stringify({BATCH_LENGTH:batch.OBJEKTART.length,RTC_CENTER:rtc}))),bt=enc(pad(JSON.stringify(batch)));
  const out=new Uint8Array(28+ft.length+bt.length+glb.length),hv=new DataView(out.buffer);
  out.set(enc("b3dm"),0);hv.setUint32(4,1,true);hv.setUint32(8,out.length,true);
  hv.setUint32(12,ft.length,true);hv.setUint32(16,0,true);hv.setUint32(20,bt.length,true);hv.setUint32(24,0,true);
  out.set(ft,28);out.set(bt,28+ft.length);out.set(glb,28+ft.length+bt.length);
  return out.buffer;
}

const test=base.extend({
  proj:async({},use)=>use(projector({south:46.60,west:7.04,north:46.63,east:7.07})),
  // Two 5×5 m boxes (12 triangles each) 50 m apart, in glTF y-up coordinates around an ECEF centre.
  tile:async({proj},use)=>{
    const lat=proj.lat0,lon=proj.lon0,rtc=toEcef(lat,lon,800);
    const enu=(e,n,u)=>{
      const p=lat*Math.PI/180,l=lon*Math.PI/180;
      const x=-Math.sin(l)*e-Math.sin(p)*Math.cos(l)*n+Math.cos(p)*Math.cos(l)*u;
      const y=Math.cos(l)*e-Math.sin(p)*Math.sin(l)*n+Math.cos(p)*Math.sin(l)*u;
      const z=Math.cos(p)*n+Math.sin(p)*u;
      return[x,z,-y];
    };
    const box=(e,n)=>{const c=[];for(const u of [0,6])for(const [de,dn] of [[0,0],[5,0],[5,5],[0,5]])c.push(enu(e+de,n+dn,u));return c;};
    const faces=[[0,1,2],[0,2,3],[4,6,5],[4,7,6],[0,4,5],[0,5,1],[1,5,6],[1,6,2],[2,6,7],[2,7,3],[3,7,4],[3,4,0]];
    const position=new Float32Array([...box(0,0),...box(50,0)].flat()),batchId=new Float32Array(16).map((_,i)=>i<8?0:1);
    const index=new Uint32Array([...faces.flat(),...faces.flat().map(v=>v+8)]);
    const buf=b3dm({rtc,nodes:[{mesh:0}],batch:{OBJEKTART:["Gebaeude Einzelhaus","Offenes Gebaeude"],Latitude:[lat,lat],Longitude:[lon,lon+0.0006]}});
    await use({buf,decodeDraco:async()=>({position,batchId,index})});
  }
});

describe("LV95",()=>{
  test("round-trips Bern's reference point to the metre",()=>{
    // given
    const [lat,lon]=[46.951082877,7.438632495];
    // when
    const [e,n]=toLv95(lat,lon),back=fromLv95(e,n);
    // then
    expect(e).toBeCloseTo(2600000,-1);
    expect(n).toBeCloseTo(1200000,-1);
    expect(back[0]).toBeCloseTo(lat,4);
    expect(back[1]).toBeCloseTo(lon,4);
    expect(inSwitzerland([e,n])).toBe(true);
    expect(inSwitzerland(toLv95(48.85,2.35))).toBe(false);
  });

  test("converts ECEF back to latitude, longitude and height",()=>{
    // given
    const p=toEcef(46.6,7.05,1234);
    // when
    const [lat,lon,h]=ecefToGeodetic(...p);
    // then
    expect(lat).toBeCloseTo(46.6,8);
    expect(lon).toBeCloseTo(7.05,8);
    expect(h).toBeCloseTo(1234,3);
  });
});

describe("swissALTI3D",()=>{
  test("keeps the latest survey of each 1 km tile across STAC pages",async()=>{
    // given
    const item=(year,key)=>({id:`swissalti3d_${year}_${key}`,assets:{a:{"eo:gsd":0.5,type:"image/tiff",href:"half"},b:{"eo:gsd":2,type:"image/tiff; application=geotiff",href:`${year}-${key}.tif`}}});
    const pages={first:{features:[item(2019,"2570-1162"),item(2021,"2570-1162")],links:[{rel:"next",href:"second"}]},second:{features:[item(2019,"2571-1162")],links:[]}};
    const fetchJson=async url=>url.includes("bbox")?pages.first:pages[url];
    // when
    const tiles=await altiTiles({west:7,south:46,east:7.1,north:46.1},fetchJson);
    // then
    expect([...tiles.keys()]).toEqual(["2570-1162","2571-1162"]);
    expect(tiles.get("2570-1162")).toMatchObject({year:2021,e:2570000,n:1162000,href:"2021-2570-1162.tif"});
  });

  test("samples heights across tile edges and reports gaps",()=>{
    // given
    const tile=(e,n,v)=>({e,n,width:500,data:new Float32Array(500*500).fill(v)});
    const tiles=new Map([["2570-1162",tile(2570000,1162000,100)],["2571-1162",tile(2571000,1162000,110)]]);
    // when
    const sample=altiSampler(tiles);
    // then
    expect(sample(2570500,1162500)).toBe(100);
    expect(sample(2571000,1162500)).toBeCloseTo(105);
    expect(sample(2572500,1162500)).toBeNaN();
  });
});

describe("swissBUILDINGS3D",()=>{
  test("reads the b3dm feature and batch tables",({tile})=>{
    // given
    const buf=tile.buf;
    // when
    const {feature,batch}=parseB3dm(buf);
    // then
    expect(feature.BATCH_LENGTH).toBe(2);
    expect(batch.OBJEKTART).toEqual(["Gebaeude Einzelhaus","Offenes Gebaeude"]);
  });

  test("places each building in course coordinates from its y-up glTF and ECEF centre",async({tile,proj})=>{
    // given
    const opts={toLocal:proj.toLocal,decodeDraco:tile.decodeDraco};
    // when
    const out=await buildingsFromB3dm(tile.buf,opts);
    // then
    expect(out.map(b=>b.kind)).toEqual([KIND.HOUSE,KIND.OPEN]);
    const xs=[],hs=[];
    for(let i=0;i<out[0].tris.length;i+=3){xs.push(out[0].tris[i]);hs.push(out[0].tris[i+1]);}
    expect(Math.min(...xs)).toBeCloseTo(0,0);
    expect(Math.max(...xs)).toBeCloseTo(5,0);
    expect(Math.min(...hs)).toBeCloseTo(800,0);
    expect(Math.max(...hs)).toBeCloseTo(806,0);
    expect(out[0].tris.length).toBe(12*3*3);
  });

  test("skips buildings the batch table places outside the corridor",async({tile,proj})=>{
    // given
    const keep=(lat,lon)=>lon<proj.lon0+0.0003;
    // when
    const out=await buildingsFromB3dm(tile.buf,{toLocal:proj.toLocal,decodeDraco:tile.decodeDraco,keep});
    // then
    expect(out).toHaveLength(1);
  });

  test("names building kinds from OBJEKTART",()=>{
    // given
    const names=["Gebaeude Einzelhaus","Hochhaus","Offenes Gebaeude","Sakrales Gebaeude","Gebaeude"];
    // when
    const kinds=names.map(buildingKind);
    // then
    expect(kinds).toEqual([KIND.HOUSE,KIND.TALL,KIND.OPEN,KIND.SACRED,KIND.OTHER]);
  });

  test("follows nested tilesets but only into regions near the route",async()=>{
    // given
    const json={
      "https://x/tileset.json":{root:{boundingVolume:{region:[0,0,1,1]},children:[{boundingVolume:{region:[0,0,1,1]},content:{uri:"v1/tileset.json"}}]}},
      "https://x/v1/tileset.json":{root:{children:[{boundingVolume:{region:[0,0,0.5,0.5]},content:{uri:"11/1/1.b3dm"}},{boundingVolume:{region:[0.6,0.6,1,1]},content:{uri:"11/2/2.b3dm"}}]}}
    };
    // when
    const urls=await tilesetContents("https://x/tileset.json",{fetchJson:async u=>json[u],near:r=>r[0]<0.55});
    // then
    expect(urls).toEqual(["https://x/v1/11/1/1.b3dm"]);
  });
});

describe("buildings3d format",()=>{
  test("welds a triangle soup and round-trips it in centimetres",()=>{
    // given
    const soup=[10,500,20, 15,500,20, 15,506,20, 10,500,20, 15,506,20, 10,506,20];
    // when
    const w=weldBuilding(soup,{kind:KIND.HOUSE,seed:0.25}),[back]=decodeBuildings3d(encodeBuildings3d([w]));
    // then
    expect(w.positions.length/3).toBe(4);
    expect(w.indices.length).toBe(6);
    expect(back.origin).toEqual([12.5,20]);
    expect(back.kind).toBe(KIND.HOUSE);
    expect(back.seed).toBeCloseTo(0.25);
    expect(Math.max(...back.positions.filter((_,i)=>i%3===1))).toBeCloseTo(6,2);
    expect([...back.indices]).toEqual([...w.indices]);
  });
});

describe("swiss stages",()=>{
  test("lists detail tiles along the route only",()=>{
    // given
    const line=[[0,0],[2000,0]];
    // when
    const tiles=corridorTiles(line,{size:400,corridor:100});
    // then
    expect(tiles.length).toBeGreaterThan(5);
    tiles.forEach(([,j])=>expect(Math.abs(j+0.5)).toBeLessThanOrEqual(1.5));
  });

  test("bakes swissALTI3D tiles with the road carved flat",async({proj})=>{
    // given
    const line=[[-300,0],[300,0]],flat=new Float32Array(500*500).fill(900);
    const deps={
      fetchJson:async url=>({features:[2569,2570,2571].flatMap(e=>[1162,1163].map(n=>({id:`swissalti3d_2021_${e}-${n}`,assets:{t:{"eo:gsd":2,type:"image/tiff",href:`${e}-${n}`}}}))),links:[]}),
      fetchBinary:async()=>new ArrayBuffer(8),decodeTiff:async()=>({width:500,height:500,data:flat})
    };
    // when
    const r=await bakeDetailTerrain({proj,line,datum:800},deps,{size:200,cell:4,corridor:20,imagery:null});
    // then
    expect(r.meta.tiles.length).toBeGreaterThan(2);
    const n=51,h=new Uint16Array(r.files["detail-heights.u16"]);
    expect(h.length).toBe(r.meta.tiles.length*n*n);
    expect(h[0]*HEIGHT_ENCODING.scale+HEIGHT_ENCODING.offset).toBeCloseTo(100,1);
  });

  test("drops buildings the ridden line runs through",async({tile,proj})=>{
    // given
    const deps={fetchJson:async u=>/v1\/tileset/.test(u)?{root:{content:{uri:"20260520/tileset.json"}}}:{root:{content:{uri:"1.b3dm"}}},fetchBinary:async()=>tile.buf,decodeDraco:tile.decodeDraco};
    const line=[[2.5,-100],[2.5,100]];
    // when
    const r=await bakeSwissBuildings({proj,line},deps,{corridor:200});
    // then
    expect(r.meta).toMatchObject({buildings:1,removedNearRoad:1});
    expect(decodeBuildings3d(r.files["buildings3d.bin"])[0].kind).toBe(KIND.OPEN);
  });
});
