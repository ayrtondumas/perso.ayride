import {describe,test as base,expect} from "vitest";
import {createPolicy,swellGrade} from "../../src/ftms/controller.js";

const test=base.extend({
  clock:async({},use)=>use({t:0}),
  features:async({},use)=>use({power:true,sim:true}),
  pref:async({},use)=>use({value:"mixed"}),
  difficulty:async({},use)=>use({value:1}),
  events:async({},use)=>use([]),
  controller:async({},use)=>{
    const calls=[];
    use({attached:true,calls,setTargetPower:w=>calls.push(["erg",w]),setSim:g=>calls.push(["sim",g])});
  },
  policy:async({controller,clock,features,pref,difficulty,events},use)=>use(createPolicy({controller,features:()=>features,preference:()=>pref.value,difficulty:()=>difficulty.value,now:()=>clock.t,onEvent:e=>events.push(e)}))
});

const over={kind:"over",sec:120,lo:102,hi:108};
const z2={kind:"z2",sec:3600,lo:56,hi:75};

describe("trainer policy",()=>{
  test("holds the middle of the band in ERG for over blocks",({policy,controller})=>{
    // given
    const tick={block:over,blockIndex:2,lo:255,hi:270,gradePct:0};
    // when
    const mode=policy.update(tick);
    // then
    expect(mode).toBe("erg");
    expect(controller.calls).toEqual([["erg",263]]);
  });

  test("sends clamped swell grade in SIM for Zone 2",({policy,controller})=>{
    // given
    const tick={block:z2,blockIndex:0,lo:140,hi:188,gradePct:3.4};
    // when
    const mode=policy.update(tick);
    // then
    expect(mode).toBe("sim");
    expect(controller.calls).toEqual([["sim",2]]);
  });

  test("passes real road grades up to the given limit",({policy,controller})=>{
    // given
    const tick={block:z2,blockIndex:0,lo:140,hi:188,gradePct:7.5,gradeLimit:20};
    // when
    policy.update(tick);
    // then
    expect(controller.calls).toEqual([["sim",7.5]]);
  });

  test("scales the road grade by the trainer difficulty",({policy,controller,difficulty})=>{
    // given
    difficulty.value=0.5;
    // when
    policy.update({block:z2,blockIndex:0,lo:140,hi:188,gradePct:6.3,gradeLimit:20});
    // then
    expect(controller.calls).toEqual([["sim",3.15]]);
  });

  test("rate-limits grade updates to once a second and ignores tiny changes",({policy,controller,clock})=>{
    // given
    policy.update({block:z2,blockIndex:0,lo:140,hi:188,gradePct:1});
    // when
    clock.t=500;policy.update({block:z2,blockIndex:0,lo:140,hi:188,gradePct:1.5});
    clock.t=1200;policy.update({block:z2,blockIndex:0,lo:140,hi:188,gradePct:1.05});
    clock.t=2400;policy.update({block:z2,blockIndex:0,lo:140,hi:188,gradePct:-0.5});
    // then
    expect(controller.calls).toEqual([["sim",1],["sim",-0.5]]);
  });

  test("follows an ERG ramp every five seconds",({policy,controller,clock})=>{
    // given
    policy.update({block:over,blockIndex:1,lo:200,hi:210,gradePct:0});
    // when
    clock.t=3000;policy.update({block:over,blockIndex:1,lo:204,hi:214,gradePct:0});
    clock.t=5000;policy.update({block:over,blockIndex:1,lo:206,hi:216,gradePct:0});
    // then
    expect(controller.calls).toEqual([["erg",205],["erg",211]]);
  });

  test("eases the ERG target back in from half the band after pedalling resumes",({policy,controller,clock})=>{
    // given
    const tick={block:over,blockIndex:1,lo:200,hi:200,gradePct:0};
    clock.t=10000;policy.rampUp();
    // when
    policy.update(tick);
    clock.t=17500;policy.update(tick);
    clock.t=25000;policy.update(tick);
    clock.t=26000;policy.update(tick);
    // then
    expect(controller.calls).toEqual([["erg",100],["erg",150],["erg",200]]);
    expect(policy.target).toBe(200);
  });

  test("resends the easing ERG target every second",({policy,controller,clock})=>{
    // given
    const tick={block:over,blockIndex:1,lo:200,hi:200,gradePct:0};
    policy.rampUp();
    // when
    policy.update(tick);
    clock.t=600;policy.update(tick);
    clock.t=1000;policy.update(tick);
    clock.t=2000;policy.update(tick);
    // then
    expect(controller.calls).toEqual([["erg",100],["erg",107],["erg",113]]);
  });

  test("keeps the five second ERG resend once the ramp is over",({policy,controller,clock})=>{
    // given
    policy.rampUp();
    policy.update({block:over,blockIndex:1,lo:200,hi:200,gradePct:0});
    clock.t=15000;policy.update({block:over,blockIndex:1,lo:200,hi:200,gradePct:0});
    // when
    clock.t=16000;policy.update({block:over,blockIndex:1,lo:210,hi:210,gradePct:0});
    clock.t=20000;policy.update({block:over,blockIndex:1,lo:210,hi:210,gradePct:0});
    // then
    expect(controller.calls).toEqual([["erg",100],["erg",200],["erg",210]]);
  });

  test("switches mode immediately on a block change",({policy,controller})=>{
    // given
    policy.update({block:z2,blockIndex:0,lo:125,hi:170,gradePct:0.4});
    // when
    policy.update({block:over,blockIndex:1,lo:255,hi:270,gradePct:0.4});
    // then
    expect(controller.calls).toEqual([["sim",0.4],["erg",263]]);
  });

  test("falls back to SIM when the trainer has no power target",({policy,controller,features,events})=>{
    // given
    features.power=false;
    // when
    const mode=policy.update({block:over,blockIndex:1,lo:255,hi:270,gradePct:1});
    // then
    expect(mode).toBe("sim");
    expect(controller.calls).toEqual([["sim",1]]);
    expect(events).toEqual([{type:"unsupported",mode:"erg"}]);
  });

  test("holds Zone 2 in ERG when ERG everywhere is chosen",({policy,controller,pref})=>{
    // given
    pref.value="erg";
    // when
    const mode=policy.update({block:z2,blockIndex:0,lo:140,hi:188,gradePct:1.5});
    // then
    expect(mode).toBe("erg");
    expect(controller.calls).toEqual([["erg",164]]);
  });

  test("keeps blocks with an explicit SIM control in SIM even in ERG everywhere",({policy,controller,pref})=>{
    // given
    pref.value="erg";
    const free={kind:"z2",sec:600,lo:50,hi:80,control:"sim"};
    // when
    const mode=policy.update({block:free,blockIndex:3,lo:125,hi:200,gradePct:-0.7});
    // then
    expect(mode).toBe("sim");
    expect(controller.calls).toEqual([["sim",-0.7]]);
  });

  test("does nothing while no trainer is attached",({policy,controller})=>{
    // given
    controller.attached=false;
    // when
    const mode=policy.update({block:over,blockIndex:1,lo:255,hi:270,gradePct:0});
    // then
    expect(mode).toBeNull();
    expect(controller.calls).toEqual([]);
  });
});

describe("swellGrade",()=>{
  test("maps wave slope to at most ±2%",()=>{
    // given
    const slopes=[0.02,-0.04,0.5,-0.5];
    // when
    const out=slopes.map(swellGrade);
    // then
    expect(out).toEqual([0.6,-1.2,2,-2]);
  });
});
