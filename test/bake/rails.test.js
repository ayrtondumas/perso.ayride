import {describe,test as base,expect} from "vitest";
import {bakeRails,decodeRails,encodeRails,gaugeOf,flagsOf,snapToTracks,RAIL} from "../../src/bake/rails.js";
import {projector} from "../../src/bake/terrain.js";

const test=base.extend({
  proj:async({},use)=>use(projector({south:46.40,west:7.00,north:46.45,east:7.06})),
  way:async({proj},use)=>use((id,tags,pts)=>({type:"way",id,tags,geometry:pts.map(([x,z])=>{const [lat,lon]=proj.toLatLon(x,z);return{lat,lon};})}))
});

describe("rail tags",()=>{
  test("gauge from the tag in mm, else metre gauge on narrow gauge, else standard",()=>{
    // given
    const tags=[{railway:"rail",gauge:"1000"},{railway:"narrow_gauge"},{railway:"rail"},{railway:"rail",gauge:"1435;1000"},{railway:"rail",gauge:"broad"}];
    // when
    const gauges=tags.map(gaugeOf);
    // then
    expect(gauges).toEqual([1,1,1.435,1.435,1.435]);
  });

  test("flags electrified lines, bridges, service tracks and trams",()=>{
    // given
    const tags=[{railway:"rail",electrified:"contact_line"},{railway:"rail",electrified:"no",bridge:"yes"},{railway:"rail",service:"yard"},{railway:"tram"},{railway:"rail",electrified:"rail"}];
    // when
    const flags=tags.map(flagsOf);
    // then
    expect(flags).toEqual([RAIL.ELECTRIC,RAIL.BRIDGE,RAIL.SERVICE,RAIL.TRAM,0]);
  });
});

describe("bakeRails",()=>{
  test("keeps each track once, skips tunnels, splits platforms into areas and lines",async({proj,way})=>{
    // given
    const line=[[-500,0],[500,0]];
    const elements=[
      way(1,{railway:"narrow_gauge",electrified:"contact_line"},[[0,40],[100,40]]),
      way(1,{railway:"narrow_gauge",electrified:"contact_line"},[[0,40],[100,40]]),
      way(2,{railway:"rail",tunnel:"yes"},[[0,60],[100,60]]),
      way(3,{railway:"platform"},[[0,45],[50,45],[50,48],[0,48],[0,45]]),
      way(4,{railway:"platform"},[[0,35],[50,35]])
    ];
    // when
    const r=await bakeRails({proj,line},{overpass:async()=>elements});
    // then
    const {tracks,platforms}=decodeRails(new Float32Array(r.files["rails.f32"]));
    expect(r.meta).toEqual({tracks:1,platforms:2});
    expect(tracks[0]).toMatchObject({gauge:1,flags:RAIL.ELECTRIC});
    expect(tracks[0].points.length).toBe(51);
    expect(platforms[0].ring.length).toBe(4);
    expect(platforms[1].line.length).toBe(2);
  });

  test("round-trips through the encoding",()=>{
    // given
    const rails={tracks:[{gauge:1.435,flags:RAIL.BRIDGE,points:[[1.2,3.4],[5.6,7.8]]}],platforms:[{ring:[[0,0],[1,0],[1,1]]},{line:[[2,2],[3,3]]}]};
    // when
    const back=decodeRails(encodeRails(rails));
    // then
    const round=v=>Math.round(v*1000)/1000;
    expect(back.tracks[0].gauge).toBeCloseTo(1.435,5);
    expect(back.tracks[0].points.map(p=>p.map(v=>Math.round(v*10)/10))).toEqual([[1.2,3.4],[5.6,7.8]]);
    expect(back.platforms.map(p=>(p.ring||p.line).map(q=>q.map(round)))).toEqual([[[0,0],[1,0],[1,1]],[[2,2],[3,3]]]);
  });
});

describe("snapToTracks",()=>{
  // A line along x every 10 m, 2 m off a straight track; a tunnel (no track) from 300 to 500 m.
  const line=Array.from({length:101},(_,i)=>[i*10,2]);
  const tracks=[{gauge:1,flags:0,points:[[0,0],[300,0]]},{gauge:1,flags:0,points:[[500,0],[1000,0]]}];

  test("moves the ridden points onto the track",()=>{
    // given
    const mask=line.map(()=>true);
    // when
    const snapped=snapToTracks(line,tracks,mask);
    // then
    expect(snapped[10]).toEqual([100,0]);
    expect(snapped[80]).toEqual([800,0]);
  });

  test("carries the offset through a tunnel with no track",()=>{
    // given
    const mask=line.map(()=>true);
    // when
    const snapped=snapToTracks(line,tracks,mask);
    // then
    expect(snapped[40][1]).toBeCloseTo(0);
  });

  test("leaves the stretches off the railway and trams alone",()=>{
    // given
    const mask=line.map((_,i)=>i>=50);
    const trams=[{gauge:1.435,flags:RAIL.TRAM,points:[[0,0],[1000,0]]}];
    // when
    const [mixed,tram]=[snapToTracks(line,tracks,mask),snapToTracks(line,trams,line.map(()=>true))];
    // then
    expect(mixed[10]).toEqual([100,2]);
    expect(tram[10]).toEqual([100,2]);
  });
});
