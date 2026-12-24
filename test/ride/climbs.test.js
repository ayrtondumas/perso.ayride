import {describe,test as base,expect} from "vitest";
import {findClimbs,climbStatus,gradeColor,sampleProfile,reverseProfile} from "../../src/ride/climbs.js";
import {createRoute} from "../../src/scene/route.js";

const profileOf=(pieces,step=25)=>{
  const elev=[0];
  for(const [len,grade] of pieces)for(let d=step;d<=len;d+=step)elev.push(elev[elev.length-1]+grade*step);
  return{elev:Float32Array.from(elev),step};
};

const test=base.extend({
  hilly:async({},use)=>use(profileOf([[1000,0],[2000,0.06],[500,-0.04],[1000,0],[400,0.05],[1000,0]]))
});

describe("findClimbs",()=>{
  test("keeps climbs long and steep enough to count, like ClimbPro",({hilly})=>{
    // given
    const profile=hilly;
    // when
    const climbs=findClimbs(profile);
    // then
    expect(climbs).toHaveLength(1);
    expect(climbs[0].start).toBeCloseTo(1000,-2);
    expect(climbs[0].length).toBeCloseTo(2000,-2);
    expect(climbs[0].gain).toBeCloseTo(120,0);
    expect(climbs[0].grade).toBeCloseTo(0.06,2);
  });

  test("rides through a short dip inside a long climb",()=>{
    // given
    const profile=profileOf([[2000,0.07],[100,-0.05],[2000,0.07]]);
    // when
    const climbs=findClimbs(profile);
    // then
    expect(climbs).toHaveLength(1);
    expect(climbs[0].length).toBeGreaterThan(4000);
  });

  test("splits the climb into gradient segments",({hilly})=>{
    // given
    const [climb]=findClimbs(hilly);
    // when
    const grades=climb.segments.map(s=>s.grade);
    // then
    expect(climb.segments[0].from).toBe(0);
    expect(climb.segments[climb.segments.length-1].to).toBeCloseTo(climb.length);
    grades.forEach(g=>expect(g).toBeCloseTo(0.06,2));
  });
});

describe("climbStatus",()=>{
  test("announces the next climb, then tracks what is left to the top",({hilly})=>{
    // given
    const climbs=findClimbs(hilly);
    // when
    const far=climbStatus(climbs,0,{lookahead:500}),next=climbStatus(climbs,600,{lookahead:500}),on=climbStatus(climbs,2000),after=climbStatus(climbs,3500);
    // then
    expect(far.phase).toBe("far");
    expect(next).toMatchObject({phase:"next",index:0,count:1});
    expect(next.distTo).toBeCloseTo(400,-2);
    expect(on.phase).toBe("on");
    expect(on.toGo).toBeCloseTo(1000,-2);
    expect(on.gainLeft).toBeCloseTo(60,-1);
    expect(on.segment.grade).toBeCloseTo(0.06,2);
    expect(after).toBeNull();
  });
});

describe("profiles",()=>{
  test("samples a route's elevation and reverses it for the ride back",()=>{
    // given
    const route=createRoute([[0,0,0],[1000,0,50]],1);
    // when
    const p=sampleProfile(route,100),back=reverseProfile(p);
    // then
    expect(p.elev.length).toBe(11);
    expect(p.elev[10]).toBeCloseTo(50);
    expect(back.elev[0]).toBeCloseTo(50);
  });

  test("colours gradients the Garmin way",()=>{
    // given
    const grades=[0.01,0.04,0.07,0.10,0.15];
    // when
    const colors=grades.map(gradeColor);
    // then
    expect(new Set(colors).size).toBe(5);
    expect(colors[0]).toBe("#3fbf4f");
  });
});
