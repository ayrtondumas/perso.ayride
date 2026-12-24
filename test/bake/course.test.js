import {describe,test as base,expect} from "vitest";
import {bakeCourse,routeChunks,scatterAlongRoute,upgradeCourseMeta,COURSE_BAKE_VERSION,UPGRADABLE_FROM} from "../../src/bake/course.js";
import {HEIGHT_ENCODING} from "../../src/bake/terrain.js";
import {decodeBuildings,TREE} from "../../src/scene/osm-format.js";
import {rng} from "../../src/bake/osm.js";

const encode=h=>{const v=h+32768;return[Math.floor(v/256),Math.floor(v)%256,Math.round((v%1)*256)];};

const test=base.extend({
  points:async({},use)=>use([[46.500,7.000,800],[46.505,7.000,820],[46.510,7.002,840]]),
  dem:async({},use)=>{
    const requested=[];
    const tile=x=>{
      const data=new Uint8Array(256*256*4);
      for(let j=0;j<256;j++)for(let i=0;i<256;i++){const [r,g,b]=encode(800+i*0.5+x);const k=(j*256+i)*4;data.set([r,g,b,255],k);}
      return{width:256,height:256,data};
    };
    await use({requested,fetchDem:async(z,x,y)=>{requested.push([z,x,y]);return x;},decodePng:x=>tile(x%2)});
  },
  osm:async({},use)=>{
    const queries=[];
    const ring=(lat,lon,d)=>[[lat,lon],[lat,lon+d],[lat+d,lon+d],[lat+d,lon],[lat,lon]].map(([la,lo])=>({lat:la,lon:lo}));
    const elements=[
      {type:"way",id:1,tags:{building:"house"},geometry:ring(46.5050,7.0005,0.0001)},
      {type:"way",id:2,tags:{landuse:"forest"},geometry:ring(46.503,6.995,0.01)}
    ];
    await use({queries,overpass:async q=>{queries.push(q);return elements;}});
  },
  deps:async({dem,osm},use)=>use({...dem,...osm,onProgress:()=>{}})
});

describe("routeChunks",()=>{
  test("splits a long line into overlapping chunks",()=>{
    // given
    const line=Array.from({length:11},(_,i)=>[i*1000,0]);
    // when
    const chunks=routeChunks(line,4000);
    // then
    expect(chunks.map(c=>c.length)).toEqual([5,5,3]);
    expect(chunks[1][0]).toEqual(chunks[0][4]);
  });
});

describe("scatterAlongRoute",()=>{
  test("keeps trees inside forests and off the road",()=>{
    // given
    const line=[[0,0],[1000,0]];
    const forests=[[[0,-300],[1000,-300],[1000,300],[0,300]]];
    // when
    const f=scatterAlongRoute(line,{forests,parks:[],trees:[]},{rnd:rng(1),radius:200,perMeter:2,clear:7,cap:500,inBounds:()=>true,conifer:()=>1});
    // then
    expect(f.length/4).toBe(500);
    for(let i=0;i<f.length;i+=4){
      expect(Math.abs(f[i+1])).toBeGreaterThanOrEqual(7);
      expect(f[i+3]).toBe(TREE.CONIFER);
    }
  });
});

describe("bakeCourse",()=>{
  test("bakes a water course flat on the lake, with no road carved and the lake's swell",async({points,deps})=>{
    // given
    const job={id:"course:lake",name:"Lake",points:points.map(([la,lo])=>[la,lo,null]),water:true,start:"Vidy",end:"Villeneuve"};
    // when
    const {meta,files}=await bakeCourse(job,deps,{imagery:null,osm:null,margin:500});
    const ground=await bakeCourse({...job,water:false},deps,{imagery:null,osm:null,margin:500});
    // then
    expect(meta).toMatchObject({water:true,ground:true,swellScale:0.7,start:"Vidy",end:"Villeneuve",profileSource:"water"});
    expect(new Set(meta.profile).size).toBe(1);
    expect(new Uint16Array(files["height.u16"])).not.toEqual(new Uint16Array(ground.files["height.u16"]));
    expect(ground.meta.water).toBeUndefined();
  });

  test("bakes a ground course with the road carved into the terrain",async({points,deps})=>{
    // given
    const job={id:"course:test",name:"Test ride",points};
    // when
    const {meta,files}=await bakeCourse(job,deps,{imagery:null,osm:null,margin:500});
    // then
    expect(meta).toMatchObject({id:"course:test",name:"Test ride",ground:true,closed:false,bakeVersion:COURSE_BAKE_VERSION});
    expect(meta.route.length).toBeGreaterThan(100);
    expect(meta.length).toBeGreaterThan(1000);
    const height=new Uint16Array(files["height.u16"]);
    const rel=Math.min(...height)*HEIGHT_ENCODING.scale+HEIGHT_ENCODING.offset;
    expect(rel).toBeGreaterThanOrEqual(20);
    expect(rel).toBeLessThan(21);
  });

  test("queries OSM along the route and keeps nearby buildings and forest trees",async({points,deps,osm})=>{
    // given
    const job={id:"course:test",name:"Test ride",points};
    // when
    const {meta,files}=await bakeCourse(job,deps,{imagery:null,margin:500});
    // then
    const onGrid=(v,d)=>Math.abs(v/d-Math.round(v/d))<1e-6;
    const boxes=osm.queries.filter(q=>q.includes('way["building"]')).map(q=>q.match(/way\["building"\]\(([-\d.]+),([-\d.]+),([-\d.]+),([-\d.]+)\)/).slice(1).map(Number));
    expect(boxes.length).toBeGreaterThan(0);
    boxes.forEach(([s,w,n,e])=>{expect(onGrid(s,0.02)&&onGrid(n,0.02)&&onGrid(w,0.03)&&onGrid(e,0.03)).toBe(true);});
    expect(meta.osm.buildings).toBe(1);
    expect(meta.osm.trees).toBeGreaterThan(100);
    expect(decodeBuildings(new Float32Array(files["buildings.f32"]))).toHaveLength(1);
    expect(meta.attribution).toMatch(/OpenStreetMap/);
  });

  test("bakes one section of a stage into its part and files named for it, leaving the course's keys alone",async({points,deps})=>{
    // given
    const job={id:"course:test",name:"Test ride",points};
    const {meta:baseMeta}=await bakeCourse({...job,stages:["base"],exact:true},deps,{imagery:null,margin:500});
    // when
    const {meta,files,parts,failed}=await bakeCourse({...job,meta:{...baseMeta,sectionLength:2000},stages:["osm"],exact:true,section:0},deps,{imagery:null,margin:500});
    // then
    expect(failed).toEqual([]);
    expect(parts.osm.buildings).toBe(1);
    expect(meta.osm).toBeUndefined();
    expect(meta.stages.osm).toBeUndefined();
    expect(Object.keys(files).sort()).toEqual(["buildings.s0.f32","trees.s0.f32"]);
  });

  test("takes the road profile from the GPX elevation",async({points,deps})=>{
    // given
    const job={id:"course:test",name:"Test ride",points};
    // when
    const {meta}=await bakeCourse(job,deps,{imagery:null,osm:null,margin:500});
    // then
    expect(meta.profileSource).toBe("gpx");
    expect(meta.profile).toHaveLength(meta.route.length);
    expect(meta.profile[0]+meta.waterLevel).toBeCloseTo(800,0);
    expect(meta.profile[meta.profile.length-1]+meta.waterLevel).toBeCloseTo(840,0);
  });

  test("falls back to the terrain when the GPX has no elevation",async({points,deps})=>{
    // given
    const job={id:"course:test",name:"Test ride",points:points.map(([la,lo])=>[la,lo,null])};
    // when
    const {meta}=await bakeCourse(job,deps,{imagery:null,osm:null,margin:500});
    // then
    expect(meta.profileSource).toBe("terrain");
    expect(meta.profile).toHaveLength(meta.route.length);
  });
});

describe("upgradeCourseMeta",()=>{
  test("adds the GPX profile to an older bake without rebaking",async({points,deps})=>{
    // given
    const {meta}=await bakeCourse({id:"course:test",name:"Test ride",points},deps,{imagery:null,osm:null});
    const {profile,profileSource,...old}={...meta,bakeVersion:UPGRADABLE_FROM};
    // when
    const up=upgradeCourseMeta(old,points);
    // then
    expect(up.bakeVersion).toBe(COURSE_BAKE_VERSION);
    expect(up.profile).toEqual(profile);
  });

  test("refuses a GPX that no longer matches the baked route",async({points,deps})=>{
    // given
    const {meta}=await bakeCourse({id:"course:test",name:"Test ride",points},deps,{imagery:null,osm:null});
    // when
    const up=upgradeCourseMeta(meta,[...points,[46.52,7.01,860]]);
    // then
    expect(up).toBeNull();
  });
});
