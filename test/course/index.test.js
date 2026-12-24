import {describe,test as base,expect} from "vitest";
import {Window} from "happy-dom";
import {loadCourse,importGpx,availableCourses,courseSummary} from "../../src/course/index.js";
import {remoteStore} from "../../src/course/remote-store.js";
import {staticStore} from "../../src/course/static-store.js";
import {COURSE_BAKE_VERSION,UPGRADABLE_FROM,COURSE_DEFAULTS,STAGES,mergeBakes,trackLine} from "../../src/bake/course.js";
import {parseGpx,bboxOf} from "../../src/bake/gpx.js";
import {projector} from "../../src/bake/terrain.js";

const GPX=`<?xml version="1.0"?><gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><metadata><name>Col ride</name></metadata><trk><trkseg><trkpt lat="46.6" lon="7.05"/><trkpt lat="46.61" lon="7.06"/></trkseg></trk></gpx>`;

const COMPLETE={bakeVersion:COURSE_BAKE_VERSION,stages:{...STAGES}};
const BASE_META={bakeVersion:COURSE_BAKE_VERSION,stages:{base:STAGES.base},route:[[0,0],[1500,0],[3000,0]],center:[46.6,7.05],closed:false,credits:{}};
const until=async test=>{for(let i=0;i<100&&!test();i++)await new Promise(r=>setTimeout(r,0));};

function fakeStore(name,{available=true,courses={},readonly=false}={}){
  const saved={sources:[],baked:[]};
  return{
    name,saved,readonly,proxy:name==="app"?"/api/fetch":null,
    available:async()=>available,
    list:async()=>Object.entries(courses).map(([id,c])=>({id,name:c.name})),
    source:async id=>courses[id]?.gpx?{name:courses[id].name,gpx:courses[id].gpx}:null,
    saveSource:async(id,n,gpx)=>{saved.sources.push(id);courses[id]={...courses[id],name:n,gpx};},
    baked:async id=>courses[id]?.meta?{meta:courses[id].meta,files:courses[id].files,resolve:f=>`${name}/${id}/${f}`}:null,
    saveBaked:async(id,meta,files)=>{saved.baked.push([id,Object.keys(files)]);courses[id]={...courses[id],meta};},
    saveFiles:async(id,files)=>{saved.files=[...(saved.files||[]),...Object.keys(files)];},
    saveMeta:async(id,meta)=>{saved.metas=[...(saved.metas||[]),meta];courses[id]={...courses[id],meta};}
  };
}

const test=base.extend({
  parser:async({},use)=>{
    const w=new Window();
    await use(new w.DOMParser());
    await w.happyDOM.close();
  },
  // A fake bake: the base gives a 3 km Swiss route (two sections); each other stage its meta key, credit and file,
  // per section for the sectioned ones.
  baker:async({},use)=>{
    const jobs=[];
    await use({jobs,close(){},run:async job=>{
      jobs.push(job);
      if(job.stages.includes("base"))return{meta:{...BASE_META,id:job.id},files:{"height.u16":new Blob(["h"])},parts:{},failed:[]};
      const meta={...job.meta,stages:{...job.meta.stages},credits:{...job.meta.credits}},files={},parts={};
      for(const s of job.stages){
        meta.credits[s]=["© "+s];
        if(job.section!=null){parts[s]={from:s};files[`${s}.s${job.section}.bin`]=new Blob([s]);}
        else{meta.stages[s]=STAGES[s];meta[s]={from:s};files[s+".bin"]=new Blob([s]);}
      }
      return{meta,files,parts,failed:[]};
    }});
  },
  loads:async({},use)=>{
    const calls=[];
    await use({calls,load:async(id,{resolve,sections})=>{calls.push([id,resolve("meta.json"),sections]);return{id};},
      loadSection:async(meta,resolve,k)=>({k}),loadStages:async()=>({})});
  },
  site:async({},use)=>use(async url=>url==="/courses/index.json"
    ?new Response(JSON.stringify([{id:"col",name:"Col ride",file:"col.gpx"}]))
    :url==="/courses/col.gpx"?new Response(GPX):new Response("",{status:404}))
});

describe("loadCourse",()=>{
  test("loads an up-to-date bake from the app without baking",async({parser,baker,loads,site})=>{
    // given
    const app=fakeStore("app",{courses:{"course:col":{name:"Col ride",meta:COMPLETE}}});
    // when
    const region=await loadCourse("course:col",{parser,stores:[app],baker,...loads,fetchImpl:site});
    // then
    expect(baker.jobs).toEqual([]);
    expect(loads.calls).toEqual([["course:col","app/course:col/meta.json",undefined]]);
    expect(region.stream).toBeUndefined();
  });

  test("bakes the base of a built-in course first, then the rest by sections, and rides once the start is in",async({parser,baker,loads,site})=>{
    // given
    const app=fakeStore("app"),browser=fakeStore("browser");
    // when
    const region=await loadCourse("course:col",{parser,stores:[app,browser],baker,...loads,fetchImpl:site});
    region.stream.stop();
    // then
    expect(baker.jobs[0]).toMatchObject({id:"course:col",name:"Col ride",stages:["base"],meta:null,proxy:"/api/fetch"});
    expect(baker.jobs[0].points).toHaveLength(2);
    expect(app.saved.baked).toEqual([["course:col",["height.u16","meta.json"]]]);
    expect(app.saved.sources).toEqual([]);
    expect(browser.saved.baked).toEqual([]);
    const sections=baker.jobs.filter(j=>j.section!=null);
    expect(sections.length).toBeGreaterThan(0);
    sections.forEach(j=>{expect(j.meta.stages.base).toBe(STAGES.base);expect(j.exact).toBe(true);});
    expect(loads.calls[0][1]).toBe("app/course:col/meta.json");
    expect(loads.calls[0][2]).toContainEqual({k:0,mode:"all"});
  });

  test("rebakes a stale bake and moves an uploaded GPX from this browser to the app",async({parser,baker,loads,site})=>{
    // given
    const app=fakeStore("app");
    const browser=fakeStore("browser",{courses:{"course:mine":{name:"Mine",gpx:GPX,meta:{bakeVersion:COURSE_BAKE_VERSION-1}}}});
    // when
    const region=await loadCourse("course:mine",{parser,stores:[app,browser],baker,...loads,fetchImpl:site});
    region.stream.stop();
    // then
    expect(baker.jobs[0].stages).toEqual(["base"]);
    expect(app.saved.sources).toEqual(["course:mine"]);
    expect(app.saved.baked).toHaveLength(1);
  });

  test("copies a bake that only this browser has into the app",async({parser,baker,loads,site})=>{
    // given
    const app=fakeStore("app");
    const browser=fakeStore("browser",{courses:{"course:mine":{name:"Mine",gpx:GPX,meta:COMPLETE,files:{"height.u16":new Blob(["h"])}}}});
    // when
    await loadCourse("course:mine",{parser,stores:[app,browser],baker,...loads,fetchImpl:site});
    // then
    expect(baker.jobs).toEqual([]);
    expect(app.saved.sources).toEqual(["course:mine"]);
    expect(app.saved.baked).toEqual([["course:mine",["height.u16"]]]);
    expect(loads.calls[0][1]).toBe("app/course:mine/meta.json");
  });

  test("upgrades an older bake in place instead of rebaking its base",async({parser,baker,loads,site})=>{
    // given
    const {points}=parseGpx(GPX,parser);
    const {line}=trackLine(points,projector(bboxOf(points,COURSE_DEFAULTS.margin)),COURSE_DEFAULTS.step);
    const app=fakeStore("app",{courses:{"course:col":{name:"Col ride",meta:{bakeVersion:UPGRADABLE_FROM,route:line,waterLevel:0,center:[46.6,7.05]}}}});
    // when
    const region=await loadCourse("course:col",{parser,stores:[app],baker,...loads,fetchImpl:site});
    region.stream.stop();
    // then
    expect(baker.jobs.some(j=>j.stages.includes("base"))).toBe(false);
    expect(app.saved.metas[0].bakeVersion).toBe(COURSE_BAKE_VERSION);
    expect(app.saved.metas[0].profileSource).toBe("terrain");
    expect(loads.calls).toHaveLength(1);
  });

  test("bakes only the stages an existing course is missing, e.g. after a new data layer",async({parser,baker,loads,site})=>{
    // given
    const meta={...BASE_META,stages:{...STAGES,streets:STAGES.streets-1,horizon:0}};
    const app=fakeStore("app",{courses:{"course:col":{name:"Col ride",meta}}});
    // when
    const region=await loadCourse("course:col",{parser,stores:[app],baker,...loads,fetchImpl:site});
    await until(()=>!region.stream.status().baking);
    // then
    expect(new Set(baker.jobs.map(j=>j.stages.join()))).toEqual(new Set(["horizon","streets"]));
    expect(baker.jobs.filter(j=>j.stages[0]==="streets").map(j=>j.section)).toEqual([0,1]);
    expect(baker.jobs.find(j=>j.stages[0]==="horizon").section).toBeNull();
    const last=app.saved.metas.at(-1);
    expect(last.stages).toEqual(STAGES);
    expect(Object.keys(last.parts.streets.done)).toEqual(["0","1"]);
    expect(app.saved.files).toEqual(expect.arrayContaining(["streets.s0.bin","streets.s1.bin","horizon.bin"]));
    expect(app.saved.baked).toEqual([]);
  });

  test("bakes the base for a GPX it has never seen",async({parser,baker,loads,site})=>{
    // given
    const app=fakeStore("app");
    // when
    const id=await importGpx(GPX,parser,{stores:[app]});
    const region=await loadCourse(id,{parser,stores:[app],baker,...loads,fetchImpl:site});
    region.stream.stop();
    // then
    expect(baker.jobs[0].stages).toEqual(["base"]);
    expect(app.saved.baked).toHaveLength(1);
  });

  test("falls back to this browser when the app server is not running",async({parser,baker,loads,site})=>{
    // given
    const app=fakeStore("app",{available:false}),browser=fakeStore("browser");
    // when
    const region=await loadCourse("course:col",{parser,stores:[app,browser],baker,...loads,fetchImpl:site});
    region.stream.stop();
    // then
    expect(baker.jobs[0].proxy).toBeNull();
    expect(browser.saved.baked).toHaveLength(1);
  });

  test("rides a complete bake published with the site, without baking or copying it",async({parser,baker,loads,site})=>{
    // given
    const published=fakeStore("site",{readonly:true,courses:{"course:col":{name:"Col ride",meta:COMPLETE}}}),browser=fakeStore("browser");
    // when
    await loadCourse("course:col",{parser,stores:[published,browser],baker,...loads,fetchImpl:site});
    // then
    expect(baker.jobs).toEqual([]);
    expect(browser.saved.baked).toEqual([]);
    expect(loads.calls).toEqual([["course:col","site/course:col/meta.json",undefined]]);
  });

  test("bakes a course again in this browser when its published bake lacks a stage",async({parser,baker,loads,site})=>{
    // given
    const published=fakeStore("site",{readonly:true,courses:{"course:col":{name:"Col ride",meta:{...BASE_META,stages:{...STAGES,osm:0}}}}});
    const browser=fakeStore("browser");
    // when
    const region=await loadCourse("course:col",{parser,stores:[published,browser],baker,...loads,fetchImpl:site});
    region.stream.stop();
    // then
    expect(baker.jobs[0]).toMatchObject({stages:["base"],meta:null});
    expect(browser.saved.baked).toHaveLength(1);
    expect(loads.calls[0][1]).toBe("browser/course:col/meta.json");
  });
});

describe("importGpx and availableCourses",()=>{
  test("stores an uploaded GPX in this browser, never in the site's read-only store",async({parser})=>{
    // given
    const published=fakeStore("site",{readonly:true}),browser=fakeStore("browser");
    // when
    const id=await importGpx(GPX,parser,{stores:[published,browser]});
    // then
    expect(published.saved.sources).toEqual([]);
    expect(browser.saved.sources).toEqual([id]);
  });

  test("stores an uploaded GPX in the app and lists it next to built-ins",async({parser,site})=>{
    // given
    const app=fakeStore("app");
    // when
    const id=await importGpx(GPX,parser,{stores:[app]});
    const list=await availableCourses({stores:[app],fetchImpl:site});
    // then
    expect(id).toMatch(/^course:col-ride-[a-z0-9]+$/);
    expect(list.map(c=>c.id)).toEqual(["course:col",id]);
  });

  test("asks the server for the built-in list again rather than a copy cached before a deploy",async({site})=>{
    // given
    const inits=[];
    const fetchImpl=async(url,init)=>{inits.push(init);return site(url);};
    // when
    await availableCourses({stores:[],fetchImpl});
    // then
    expect(inits).toEqual([{cache:"no-cache"}]);
  });
});

describe("courseSummary",()=>{
  test("summarises a built-in course from its GPX",async({parser,site})=>{
    // given
    const app=fakeStore("app");
    // when
    const s=await courseSummary("course:col",{parser,stores:[app],fetchImpl:site});
    // then
    expect(s.distance).toBeGreaterThan(1300);
    expect(s.distance).toBeLessThan(1400);
    expect(s.outline.length).toBeGreaterThan(1);
  });

  test("summarises an uploaded course from the store",async({parser,site})=>{
    // given
    const app=fakeStore("app",{courses:{"course:mine":{name:"Mine",gpx:GPX}}});
    // when
    const s=await courseSummary("course:mine",{parser,stores:[app],fetchImpl:site});
    // then
    expect(s.laps).toBe(1);
  });
});

describe("remoteStore",()=>{
  test("writes meta.json last so a partial save never looks complete",async()=>{
    // given
    const calls=[];
    const store=remoteStore({fetchImpl:async(url,init)=>{calls.push([init?.method||"GET",url]);return new Response(null,{status:204});}});
    // when
    await store.saveBaked("course:col",{bakeVersion:3},{"meta.json":new Blob(["{}"]),"height.u16":new Blob(["h"])});
    // then
    expect(calls.map(c=>c[1])).toEqual(["/api/courses/course%3Acol/height.u16","/api/courses/course%3Acol/meta.json"]);
  });
});

describe("staticStore",()=>{
  const published=(index,metas={})=>async url=>url==="/baked/index.json"?(index===null?new Response("<!doctype html>"):new Response(JSON.stringify(index)))
    :metas[url]?new Response(JSON.stringify(metas[url])):new Response("",{status:404});

  test("serves a published course's files next to its meta",async()=>{
    // given
    const store=staticStore({base:"/baked/",fetchImpl:published(["course:col"],{"/baked/course-col/meta.json":COMPLETE})});
    // when
    const b=await store.baked("course:col");
    // then
    expect(await store.available()).toBe(true);
    expect(b.meta).toEqual(COMPLETE);
    expect(b.resolve("height.u16")).toBe("/baked/course-col/height.u16");
    expect(store.readonly).toBe(true);
  });

  test("has nothing for a course that wasn't published",async()=>{
    // given
    const store=staticStore({base:"/baked/",fetchImpl:published(["course:col"])});
    // when
    const b=await store.baked("course:other");
    // then
    expect(b).toBeNull();
  });

  test("is unavailable where no bakes are published, e.g. the dev server answering with the app page",async()=>{
    // given
    const store=staticStore({base:"/baked/",fetchImpl:published(null)});
    // when
    const ok=await store.available();
    // then
    expect(ok).toBe(false);
  });

  test("asks the server for its list and metas again rather than copies cached before a deploy",async()=>{
    // given
    const inits=[],serve=published(["course:col"],{"/baked/course-col/meta.json":COMPLETE});
    const store=staticStore({base:"/baked/",fetchImpl:async(url,init)=>{inits.push(init);return serve(url);}});
    // when
    await store.baked("course:col");
    // then
    expect(inits).toEqual([{cache:"no-cache"},{cache:"no-cache"}]);
  });
});

describe("mergeBakes",()=>{
  test("credits stay in stage order whatever finishes first",()=>{
    // given
    const base={stages:{base:1},credits:{base:["A"]}};
    const parts=[{stages:["rails"],meta:{stages:{rails:1},credits:{rails:["C"]},rails:{}}},{stages:["imagery"],meta:{stages:{imagery:1},credits:{imagery:["B"]},imagery:{}}}];
    // when
    const meta=mergeBakes(base,parts);
    // then
    expect(meta.attribution).toBe("A · B · C");
  });
});
