import {describe,test as base,expect} from "vitest";
import {Window} from "happy-dom";
import {createLibrary} from "../../src/workout/library.js";

const zwo=(name,power)=>`<workout_file><name>${name}</name><description>${name} desc</description><workout><SteadyState Duration="600" Power="${power}"/></workout></workout_file>`;

const test=base.extend({
  parser:async({},use)=>{
    const w=new Window();
    await use(new w.DOMParser());
    await w.happyDOM.close();
  },
  store:async({},use)=>{
    const m=new Map();
    await use({map:m,get:(k,d=null)=>m.get(k)??d,set:(k,v)=>m.set(k,v)});
  },
  library:async({store,parser},use)=>use(createLibrary({store,parser,now:()=>1234567}))
});

describe("workout library",()=>{
  test("lists the built-in workouts with free ride last",({library})=>{
    // given
    const lib=library;
    // when
    const ids=lib.list().map(w=>w.id);
    // then
    expect(ids).toEqual(["z2","z2long","w90","ou","t2040","threshold","sweetspot","vo2","torque","free"]);
  });

  test("keeps imported workouts between sessions, before free ride",({library,store,parser})=>{
    // given
    const added=library.add(zwo("Tempo",0.85));
    // when
    const again=createLibrary({store,parser}).list();
    // then
    expect(added).toMatchObject({name:"Tempo",about:"Tempo desc",imported:true});
    expect(again.map(w=>w.name)).toEqual(["Zone 2","Long Zone 2 + tempo","Steady 90 W","Over-under","20/40s","Threshold 2×20","Sweet spot 3×15","VO₂ max 5×4","Low-cadence torque 5×6","Tempo","Free ride"]);
    expect(again.find(w=>w.name==="Tempo").blocks).toHaveLength(1);
  });

  test("does not store the same file twice",({library,store})=>{
    // given
    library.add(zwo("Tempo",0.85));
    // when
    library.add(zwo("Tempo",0.85));
    // then
    expect(JSON.parse(store.map.get("windward.zwos"))).toHaveLength(1);
  });

  test("brings in the single workout saved by older versions and can remove it",({library,store})=>{
    // given
    store.set("windward.zwo",zwo("Old",0.7));
    const old=library.list().find(w=>w.name==="Old");
    // when
    library.remove(old.id);
    // then
    expect(library.list().map(w=>w.name)).toEqual(["Zone 2","Long Zone 2 + tempo","Steady 90 W","Over-under","20/40s","Threshold 2×20","Sweet spot 3×15","VO₂ max 5×4","Low-cadence torque 5×6","Free ride"]);
  });

  test("rejects a file that is not a workout",({library})=>{
    // given
    const text="<gpx/>";
    // when
    const attempt=()=>library.add(text);
    // then
    expect(attempt).toThrow(/ZWO/);
  });

  test("keeps built workouts between sessions, after the built-ins",({library,store,parser})=>{
    // given
    const blocks=[{type:"warmup",sec:600,from:45,to:75},{type:"constant",sec:1200,power:90,rpm:85},{type:"cooldown",sec:300,from:70,to:40}];
    // when
    const saved=library.saveCustom({name:"  Hills ",blocks});
    const again=createLibrary({store,parser}).list();
    // then
    expect(saved).toMatchObject({id:"custom:qglj",name:"Hills",custom:true,about:"10′ 45%→75% · 20′ 90% · 5′ 70%→40%"});
    expect(again.map(w=>w.name).slice(-2)).toEqual(["Hills","Free ride"]);
    expect(again.at(-2).blocks[1]).toMatchObject({sec:1200,lo:87,hi:93,rpm:85});
  });

  test("replaces a built workout saved again under its id",({library})=>{
    // given
    const first=library.saveCustom({name:"A",blocks:[{type:"constant",sec:600,power:70}]});
    // when
    library.saveCustom({id:first.id,name:"B",blocks:[{type:"constant",sec:900,power:80}]});
    // then
    expect(library.list().filter(w=>w.custom).map(w=>w.name)).toEqual(["B"]);
  });

  test("removes a built workout",({library})=>{
    // given
    const w=library.saveCustom({name:"A",blocks:[{type:"constant",sec:600,power:70}]});
    // when
    library.remove(w.id);
    // then
    expect(library.list().some(x=>x.custom)).toBe(false);
  });
});
