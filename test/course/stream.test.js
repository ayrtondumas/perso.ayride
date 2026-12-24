import {describe,test as base,expect} from "vitest";
import {createStream,pendingJobs,sectionOrder,prepareSections,mergeSection,stageLayout} from "../../src/course/stream.js";
import {STAGES,SECTIONED,SECTION_GROUPS,GLOBAL_GROUPS} from "../../src/bake/course.js";

const SWISS=[46.6,7.05],ABROAD=[43.7,7.25];
const tick=()=>new Promise(r=>setTimeout(r,0));
const until=async test=>{for(let i=0;i<200&&!test();i++)await tick();};

const test=base.extend({
  // A base bake of a straight 8 km Swiss route: four 2 km sections.
  meta:async({},use)=>use({stages:{base:STAGES.base},route:Array.from({length:801},(_,i)=>[i*10,0]),center:SWISS,closed:false,credits:{}}),
  store:async({},use)=>{
    const saved={files:[],metas:[]};
    await use({saved,proxy:null,baked:async()=>({resolve:f=>f}),saveFiles:async(id,files)=>{saved.files.push(...Object.keys(files));},saveMeta:async(id,meta)=>{saved.metas.push(meta);}});
  },
  // Bakes by hand: each job waits until `finish` is called for it.
  baker:async({},use)=>{
    const running=[];
    const finish=(pred=()=>true)=>{
      const i=running.findIndex(r=>pred(r.job));
      if(i<0)return false;
      const [{job,resolve}]=running.splice(i,1),parts={},files={};
      const meta={...job.meta,stages:{...job.meta.stages},credits:{...job.meta.credits}};
      for(const s of job.stages){
        if(job.section!=null){parts[s]={from:s};files[`${s}.s${job.section}.bin`]=s;}
        else{meta.stages[s]=STAGES[s];meta[s]={from:s};files[s+".bin"]=s;}
      }
      resolve({meta,files,parts,failed:[]});
      return true;
    };
    await use({running,finish,closed:0,close(){this.closed++;},run:job=>new Promise(resolve=>running.push({job,resolve}))});
  },
  stream:async({meta,store,baker},use)=>{
    const parts=[];
    const s=createStream({id:"course:x",job:{id:"course:x"},meta,store,baker,loadSection:async(m,resolve,k,{mode})=>({k,mode}),loadGlobal:async(m,resolve,stages)=>({stages})});
    s.listen({part:p=>parts.push(p),global:()=>{}});
    s.parts=parts;
    await use(s);
    s.stop();
  }
});

// Finishes every job, again and again, until the stream has nothing left.
async function drain(baker,stream){
  for(let i=0;i<500&&stream.status().baking;i++){baker.finish();await tick();}
}

describe("prepareSections",()=>{
  test("marks the Swiss stages done with nothing outside Switzerland",({meta})=>{
    // given
    const abroad={...meta,center:ABROAD};
    // when
    prepareSections(abroad);
    // then
    expect(abroad.stages.detail).toBe(STAGES.detail);
    expect(abroad.detail).toEqual({available:false});
    expect(abroad.parts.detail).toBeUndefined();
    expect(abroad.parts.streets).toEqual({v:STAGES.streets,done:{}});
  });

  test("drops the whole-course bake of a stage baked again by sections, and redoes land cover with new tiles",({meta})=>{
    // given
    const old={...meta,stages:{...STAGES,detail:STAGES.detail-1},detail:{available:true,tiles:[]},landcover:{available:true}};
    // when
    prepareSections(old);
    // then
    expect(old.detail).toBeUndefined();
    expect(old.landcover).toBeUndefined();
    expect(stageLayout(old,"detail")).toBe("sections");
    expect(stageLayout(old,"streets")).toBe("whole");
  });
});

describe("pendingJobs",()=>{
  test("asks every section for each section group, and each whole-course group once",({meta})=>{
    // given
    prepareSections(meta);
    // when
    const jobs=pendingJobs(meta,4);
    // then
    expect(jobs.filter(j=>j.kind==="global").map(j=>j.stages)).toEqual(GLOBAL_GROUPS.map(g=>g.stages));
    expect(jobs.filter(j=>j.kind==="section")).toHaveLength(SECTION_GROUPS.length*4);
  });

  test("leaves out the sections a stage already has, keeping land cover with the detail tiles",({meta})=>{
    // given
    const m=prepareSections({...meta,stages:{...STAGES,detail:0,landcover:0}});
    m.parts.detail.done[1]={tiles:[]};m.parts.landcover.done[0]={};m.parts.landcover.done[1]={};
    // when
    const jobs=pendingJobs(m,2);
    // then
    expect(jobs.map(j=>[j.k,j.stages])).toEqual([[0,["detail","landcover"]]]);
  });
});

describe("sectionOrder",()=>{
  test("goes on from the rider, each section after the earlier ones it stands on (not theirs)",()=>{
    // given
    const deps=[[],[0],[1],[0,2]];
    // when
    const order=sectionOrder(2,4,deps,false);
    // then
    expect(order).toEqual([1,2,0,3]);
  });

  test("goes back from the rider on an open course and wraps round on a loop",()=>{
    // given
    const deps=[[],[],[],[]];
    // when
    const open=sectionOrder(2,4,deps,false),loop=sectionOrder(2,4,deps,true);
    // then
    expect(open).toEqual([2,3,1,0]);
    expect(loop).toEqual([2,3,0,1]);
  });
});

describe("mergeSection",()=>{
  test("completes a stage once every section has its part",({meta})=>{
    // given
    const m=prepareSections({...meta,stages:{...STAGES,rails:0}});
    // when
    mergeSection(m,{k:0,stages:["rails"]},{parts:{rails:{tracks:1}},meta:{credits:{rails:["© OSM"]}}},2);
    const half=m.stages.rails;
    mergeSection(m,{k:1,stages:["rails"]},{parts:{rails:{tracks:0}},meta:{credits:{}}},2);
    // then
    expect(half).toBe(0);
    expect(m.stages.rails).toBe(STAGES.rails);
    expect(m.credits.rails).toEqual(["© OSM"]);
  });
});

describe("createStream",()=>{
  test("is ready once the whole-course stages for the start and the start's section are baked",async({stream,baker})=>{
    // given
    let ready=null;
    stream.ready(0).then(r=>{ready=r;});
    await tick();
    // when
    baker.finish(j=>j.section==null&&j.stages.includes("imagery"));
    while(baker.finish(j=>j.section===0))await tick();
    await until(()=>ready);
    // then
    expect(ready).toEqual([{k:0,mode:"all"}]);
  });

  test("hands each section's ground to the world, then its things once all its stages are in, in route order",async({stream,baker})=>{
    // given
    stream.focus(0);
    // when
    await drain(baker,stream);
    await until(()=>stream.parts.length===8);
    // then
    expect(stream.parts.filter(p=>p.mode==="things").map(p=>p.k)).toEqual([0,1,2,3]);
    stream.parts.filter(p=>p.mode==="things").forEach(t=>expect(stream.parts.indexOf(stream.parts.find(p=>p.k===t.k&&p.mode==="ground"))).toBeLessThan(stream.parts.indexOf(t)));
    expect(stream.status()).toMatchObject({done:4,total:4,baking:false});
  });

  test("saves every section's files and the meta after each",async({stream,baker,store})=>{
    // given
    stream.focus(0);
    // when
    await drain(baker,stream);
    await until(()=>store.saved.metas.at(-1)?.stages.streets);
    // then
    expect(store.saved.files).toEqual(expect.arrayContaining(["streets.s0.bin","streets.s3.bin","dams.bin"]));
    const last=store.saved.metas.at(-1);
    SECTIONED.forEach(s=>expect(last.stages[s]).toBe(STAGES[s]));
  });

  test("bakes the section the rider teleports to first, with the ground of the ones it can stand on",async({stream,baker})=>{
    // given
    const started=()=>baker.running.filter(r=>r.job.section!=null).map(r=>[r.job.section,r.job.stages[0]]);
    // when
    stream.focus(6500);
    // then
    expect(started()).toEqual(expect.arrayContaining([[1,"detail"],[3,"trees"]]));
    expect(started().every(([k])=>k>=1)).toBe(true);
  });

  test("keeps Overpass slots for the job that waits for them rather than a later one",async({meta,store,baker})=>{
    // given: the land cover of two sections holds two of the three Swiss slots; streets (two slots) waits
    const s=createStream({id:"course:x",job:{},meta,store,baker,loadSection:async()=>({}),loadGlobal:async()=>({}),workers:8});
    s.focus(0);
    // when
    const overpass=baker.running.filter(r=>r.job.options?.overpassSlots).map(r=>r.job.stages[0]+r.job.section);
    s.stop();
    // then
    expect(overpass).not.toContain("dams"+null);
  });
});
