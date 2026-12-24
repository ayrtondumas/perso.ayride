import {describe,test as base,expect} from "vitest";
import {bakeStreets,decodeStreets,encodeStreets,routeSurfaces,surfaceOf,widthOf,SURFACE,RAIL_SURFACE,SIDEWALK,BRIDGE,TUNNEL} from "../../src/bake/streets.js";
import {RAIL} from "../../src/bake/rails.js";
import {projector} from "../../src/bake/terrain.js";

const test=base.extend({
  proj:async({},use)=>use(projector({south:46.40,west:7.00,north:46.45,east:7.06})),
  line:async({},use)=>use([[-500,0],[500,0]]),
  way:async({proj},use)=>use((id,tags,pts)=>({type:"way",id,tags,geometry:pts.map(([x,z])=>{const [lat,lon]=proj.toLatLon(x,z);return{lat,lon};})}))
});

describe("street tags",()=>{
  test("surface from the tag, else from the kind of way",()=>{
    // given
    const tags=[{highway:"residential",surface:"sett"},{highway:"track"},{highway:"track",tracktype:"grade1"},{highway:"footway"},{highway:"path"},{highway:"service",surface:"compacted"}];
    // when
    const surfaces=tags.map(surfaceOf);
    // then
    expect(surfaces).toEqual([SURFACE.SETT,SURFACE.GRAVEL,SURFACE.ASPHALT,SURFACE.ASPHALT,SURFACE.GRAVEL,SURFACE.GRAVEL]);
  });

  test("width from the tag, then lanes on roads, then the class default",()=>{
    // given
    const tags=[{highway:"residential",width:"4.2"},{highway:"secondary",lanes:"3"},{highway:"footway",lanes:"3"},{highway:"service",width:"wide"}];
    // when
    const widths=tags.map(t=>Math.round(widthOf(t)*10)/10);
    // then
    expect(widths).toEqual([4.2,9.6,1.8,3.5]);
  });
});

describe("bakeStreets",()=>{
  test("drops streets of the fetched cells that stay out of the corridor",async({proj,line,way})=>{
    // given
    const elements=[way(1,{highway:"residential"},[[0,100],[0,200]]),way(2,{highway:"residential"},[[0,900],[0,1200]])];
    // when
    const r=await bakeStreets({proj,line},{overpass:async()=>elements});
    // then
    expect(r.meta.count).toBe(1);
  });

  test("keeps each OSM street once, flags tunnels, bridges and sidewalks",async({proj,line,way})=>{
    // given
    const elements=[
      way(1,{highway:"residential",sidewalk:"both"},[[0,40],[0,120]]),
      way(1,{highway:"residential",sidewalk:"both"},[[0,40],[0,120]]),
      way(2,{highway:"service",tunnel:"yes"},[[50,40],[50,120]]),
      way(3,{highway:"footway",bridge:"yes"},[[80,40],[80,120]]),
      way(4,{building:"yes"},[[90,40],[90,120]]),
      {type:"node",id:5,lat:46.42,lon:7.03}
    ];
    // when
    const r=await bakeStreets({proj,line},{overpass:async()=>elements});
    // then
    const streets=decodeStreets(new Float32Array(r.files["streets.f32"]));
    expect(r.meta.count).toBe(3);
    expect(streets[0]).toMatchObject({cls:4,surface:SURFACE.ASPHALT,flags:SIDEWALK.LEFT|SIDEWALK.RIGHT});
    expect(streets[1].flags&TUNNEL).toBe(TUNNEL);
    expect(streets[2].flags&BRIDGE).toBe(BRIDGE);
    expect(streets[0].points[0][0]).toBeCloseTo(0,0);
    expect(streets[0].points[0][1]).toBeCloseTo(40,0);
  });

  test("round-trips through the encoding",()=>{
    // given
    const list=[{width:5.5,cls:4,surface:SURFACE.SETT,flags:SIDEWALK.LEFT,points:[[1.2,3.4],[5.6,7.8]]}];
    // when
    const back=decodeStreets(encodeStreets(list)).map(s=>({...s,points:s.points.map(p=>p.map(v=>Math.round(v*10)/10))}));
    // then
    expect(back).toEqual(list);
  });
});

describe("routeSurfaces",()=>{
  // A 1 km line along x, every 10 m; ways resampled every 2 m.
  const ride=Array.from({length:101},(_,i)=>[i*10,0]);
  const way=(x0,z0,x1,z1,surface,width)=>{
    const n=Math.max(1,Math.round(Math.hypot(x1-x0,z1-z0)/2));
    return{width,cls:1,surface,flags:0,points:Array.from({length:n+1},(_,k)=>[x0+(x1-x0)*k/n,z0+(z1-z0)*k/n])};
  };
  const surfaceAtKm=(r,m)=>r[Math.round(m/10)].surface;

  test("follows the way the line rides along, a gravel track between two roads",()=>{
    // given
    const streets=[way(0,1,400,1,SURFACE.ASPHALT,6),way(400,-1,700,-1,SURFACE.GRAVEL,3),way(700,1,1000,1,SURFACE.ASPHALT,6)];
    // when
    const r=routeSurfaces(ride,streets);
    // then
    expect([200,550,850].map(m=>surfaceAtKm(r,m))).toEqual([SURFACE.ASPHALT,SURFACE.GRAVEL,SURFACE.ASPHALT]);
    expect(r[55].width).toBe(3);
  });

  test("ignores a path crossing the road and a footpath beside it",()=>{
    // given
    const streets=[way(0,1,1000,1,SURFACE.ASPHALT,6),way(500,-200,500,200,SURFACE.GRAVEL,2),way(0,-5.5,1000,-5.5,SURFACE.GRAVEL,1.6)];
    // when
    const r=routeSurfaces(ride,streets);
    // then
    expect(r.every(p=>p.surface===SURFACE.ASPHALT)).toBe(true);
  });

  test("keeps a short cobbled crossing out, a long cobbled street in",()=>{
    // given
    const streets=[way(0,0,1000,0,SURFACE.ASPHALT,6),way(300,0,320,0,SURFACE.SETT,6),way(600,0,800,0,SURFACE.SETT,6)];
    // when
    const r=routeSurfaces(ride,streets.map((s,i)=>i?s:{...s,points:s.points.filter(([x])=>x<300||x>320&&x<600||x>800)}));
    // then
    expect([310,700].map(m=>surfaceAtKm(r,m))).toEqual([SURFACE.ASPHALT,SURFACE.SETT]);
  });

  test("rides a railway traced on its track, past the road beside it",()=>{
    // given
    const streets=[way(0,3,1000,3,SURFACE.ASPHALT,6)];
    const rails=[{gauge:1,flags:RAIL.ELECTRIC,points:way(0,0,1000,0,0,0).points}];
    // when
    const r=routeSurfaces(ride,streets,{rails});
    // then
    expect(r.every(p=>p.surface===RAIL_SURFACE)).toBe(true);
  });

  test("keeps a GPS trace drifting off the road towards the railway beside it on the road",()=>{
    // given
    const streets=[way(0,6,1000,6,SURFACE.ASPHALT,7.5)];
    const rails=[{gauge:1.435,flags:RAIL.ELECTRIC,points:way(0,2.6,1000,2.6,0,0).points}];
    // when
    const r=routeSurfaces(ride,streets,{rails});
    // then
    expect(r.every(p=>p.surface===SURFACE.ASPHALT)).toBe(true);
  });

  test("never rides a tram track laid in the street",()=>{
    // given
    const streets=[way(0,1,1000,1,SURFACE.ASPHALT,7)];
    const rails=[{gauge:1.435,flags:RAIL.TRAM,points:way(0,0,1000,0,0,0).points}];
    // when
    const r=routeSurfaces(ride,streets,{rails});
    // then
    expect(r.every(p=>p.surface===SURFACE.ASPHALT)).toBe(true);
  });

  test("keeps a railway tunnel on the rails, under a track over the hill",()=>{
    // given
    const rails=[{gauge:1,flags:0,points:way(0,0,300,0,0,0).points},{gauge:1,flags:0,points:way(700,0,1000,0,0,0).points}];
    const streets=[way(300,2,700,2,SURFACE.GRAVEL,3)];
    // when
    const r=routeSurfaces(ride,streets,{rails,tunnels:[{kind:"tunnel",from:29,to:71}]});
    // then
    expect(r.every(p=>p.surface===RAIL_SURFACE)).toBe(true);
  });

  test("keeps a tunnel asphalt under a track over the hill",()=>{
    // given
    const streets=[way(0,1,300,1,SURFACE.ASPHALT,6),way(300,2,700,2,SURFACE.GRAVEL,3),way(700,1,1000,1,SURFACE.ASPHALT,6)];
    // when
    const r=routeSurfaces(ride,streets,{tunnels:[{kind:"tunnel",from:29,to:71}]});
    // then
    expect(r.every(p=>p.surface===SURFACE.ASPHALT)).toBe(true);
  });

  test("leaves every point unknown without streets",()=>{
    // given
    const streets=[];
    // when
    const r=routeSurfaces(ride,streets);
    // then
    expect(r.every(p=>p===null)).toBe(true);
  });
});
