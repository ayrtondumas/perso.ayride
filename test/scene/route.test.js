import {describe,test as base,expect} from "vitest";
import {createRoute,createOpenRoute,planVoyage,powerFactor,meanFactor,speedLimits,routePosition,attitudeAt,CRUISE_MPS} from "../../src/scene/route.js";

const test=base.extend({
  route:async({},use)=>use(createRoute([[0,0],[1000,0],[2000,-500]]))
});

describe("route",()=>{
  test("passes through its endpoints",({route})=>{
    // given
    const ends=[0,route.length];
    // when
    const [a,b]=ends.map(route.at);
    // then
    expect([a.x,a.z]).toEqual([0,0]);
    expect(b.x).toBeCloseTo(2000);
    expect(b.z).toBeCloseTo(-500);
  });

  test("moves monotonically forward along distance",({route})=>{
    // given
    const ds=Array.from({length:50},(_,i)=>i*route.length/49);
    // when
    const xs=ds.map(d=>route.at(d).x);
    // then
    xs.slice(1).forEach((x,i)=>expect(x).toBeGreaterThanOrEqual(xs[i]));
    expect(route.length).toBeGreaterThan(2000);
  });

  test("heads east along the first leg",({route})=>{
    // given
    const d=100;
    // when
    const {heading}=route.at(d);
    // then
    expect(heading).toBeCloseTo(-Math.PI/2,0);
  });

  test("clamps beyond the ends",({route})=>{
    // given
    const far=route.length*2;
    // when
    const p=route.at(far);
    // then
    expect(p.x).toBeCloseTo(2000);
  });

  test("open sea heads north forever",()=>{
    // given
    const r=createOpenRoute();
    // when
    const p=r.at(500);
    // then
    expect(p).toEqual({x:0,z:-500,heading:0});
  });
});

describe("planVoyage",()=>{
  test("starts part-way so a full workout ends at the destination",()=>{
    // given
    const length=20000,total=3600;
    // when
    const v=planVoyage(length,total);
    // then
    expect(v.speed).toBe(CRUISE_MPS);
    expect(v.start+v.speed*total).toBeCloseTo(length);
  });

  test("slows down when the route is shorter than the workout",()=>{
    // given
    const length=5000,total=3600;
    // when
    const v=planVoyage(length,total);
    // then
    expect(v.start).toBe(0);
    expect(v.speed*total).toBeCloseTo(length);
  });
});

describe("power to boat speed",()=>{
  test("is 1 at the reference power and grows with the cube root",()=>{
    // given
    const ftp=200;
    // when
    const out=[powerFactor(130,ftp),powerFactor(130*8,ftp),powerFactor(0,ftp)];
    // then
    expect(out[0]).toBeCloseTo(1);
    expect(out[1]).toBeCloseTo(1.7);
    expect(out[2]).toBe(0);
  });

  test("averages the workout targets for the voyage plan",()=>{
    // given
    const blocks=[{sec:100,lo:60,hi:70},{sec:100,lo:60,hi:70,end:{lo:60,hi:70}}];
    // when
    const f=meanFactor(blocks);
    // then
    expect(f).toBeCloseTo(1);
  });

  test("plans a watts workout from the rider's FTP",()=>{
    // given
    const watts=[{sec:100,lo:120,hi:140,watts:true}],pct=[{sec:100,lo:60,hi:70}];
    // when
    const f=meanFactor(watts,200);
    // then
    expect(f).toBeCloseTo(meanFactor(pct,200));
  });

  test("starts earlier on the route for harder workouts so you still finish at the end",()=>{
    // given
    const length=20000,total=3600;
    // when
    const easy=planVoyage(length,total,1),hard=planVoyage(length,total,1.2);
    // then
    expect(hard.start).toBeLessThan(easy.start);
    expect(hard.start+hard.speed*1.2*total).toBeCloseTo(length);
  });
});

describe("road route",()=>{
  const ramp=()=>createRoute([[0,0,0],[500,0,25],[1000,0,25]],1);
  const hairpin=()=>createRoute([[0,0],[400,0],[420,-10],[400,-20],[0,-20]],8);

  test("interpolates elevation and measures the grade",()=>{
    // given
    const route=ramp();
    // when
    const out=[route.at(250).y,route.gradeAt(250),route.gradeAt(800)];
    // then
    expect(out[0]).toBeCloseTo(12.5);
    expect(out[1]).toBeCloseTo(0.05);
    expect(out[2]).toBeCloseTo(0);
  });

  test("slows down for a hairpin and brakes ahead of it",()=>{
    // given
    const route=hairpin();
    // when
    const lim=speedLimits(route,{vmax:22});
    // then
    expect(lim.forward(5)).toBeCloseTo(22,0);
    expect(lim.forward(420)).toBeLessThan(10);
    expect(lim.forward(380)).toBeLessThan(20);
    expect(lim.forward(380)).toBeGreaterThan(lim.forward(420));
  });

  test("stops at the end, rides back after a U-turn, laps a loop",()=>{
    // given
    const length=1000;
    // when
    const finish=routePosition(length,1200,"finish"),back=routePosition(length,1200,"uturn"),loop=routePosition(length,1200,"loop");
    // then
    expect(finish).toMatchObject({d:1000,arrived:true});
    expect(back).toMatchObject({d:800,reversed:true});
    expect(loop).toMatchObject({d:200,reversed:false,lap:1});
  });
});

describe("attitudeAt",()=>{
  test("pitches up a climb and down it when riding back",()=>{
    // given
    const climb=createRoute([[0,0,0],[0,-100,10]],1);
    // when
    const up=attitudeAt(climb,50),down=attitudeAt(climb,50,{dir:-1});
    // then
    expect(up.pitch).toBeCloseTo(Math.atan(0.1),3);
    expect(down.pitch).toBeCloseTo(-Math.atan(0.1),3);
  });

  test("leans into a turn with speed, up to the cap",()=>{
    // given
    const points=Array.from({length:37},(_,i)=>{const a=i/36*Math.PI;return[50*Math.sin(a),-50+50*Math.cos(a),0];});
    const bend=createRoute(points,1);
    // when
    const slow=attitudeAt(bend,bend.length/2,{speed:5}),fast=attitudeAt(bend,bend.length/2,{speed:30,maxLean:0.2});
    // then
    expect(Math.abs(slow.lean)).toBeCloseTo(Math.atan(25/50/9.81),2);
    expect(Math.abs(fast.lean)).toBeCloseTo(0.2,5);
    expect(Math.sign(slow.lean)).toBe(Math.sign(fast.lean));
  });
});
