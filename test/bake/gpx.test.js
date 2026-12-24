import {describe,test as base,expect} from "vitest";
import {Window} from "happy-dom";
import {parseGpx,bboxOf,resample,smooth,isClosed,polylineLength,segmentIndex,carveRoad,firstLap,trackSummary} from "../../src/bake/gpx.js";

const test=base.extend({
  parser:async({},use)=>{
    const w=new Window();
    await use(new w.DOMParser());
    await w.happyDOM.close();
  }
});

const gpx=body=>`<?xml version="1.0"?><gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><metadata><name>Col ride</name></metadata>${body}</gpx>`;

describe("parseGpx",()=>{
  test("reads track points with elevation and the course name",({parser})=>{
    // given
    const xml=gpx(`<trk><trkseg><trkpt lat="46.6" lon="7.05"><ele>770.5</ele></trkpt><trkpt lat="46.61" lon="7.06"/></trkseg></trk>`);
    // when
    const out=parseGpx(xml,parser);
    // then
    expect(out.name).toBe("Col ride");
    expect(out.points).toEqual([[46.6,7.05,770.5],[46.61,7.06,null]]);
  });

  test("reads a water track with its start and end",({parser})=>{
    // given
    const xml=`<?xml version="1.0"?><gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><metadata><name>Léman</name><desc>Vidy to Villeneuve</desc></metadata><trk><type>water</type><trkseg><trkpt lat="46.5" lon="6.6"/><trkpt lat="46.4" lon="6.9"/></trkseg></trk></gpx>`;
    // when
    const out=parseGpx(xml,parser);
    // then
    expect(out).toMatchObject({name:"Léman",water:true,start:"Vidy",end:"Villeneuve"});
  });

  test("rides a track without a type on the road",({parser})=>{
    // given
    const xml=gpx(`<trk><trkseg><trkpt lat="1" lon="2"/><trkpt lat="1.1" lon="2.1"/></trkseg></trk>`);
    // when
    const out=parseGpx(xml,parser);
    // then
    expect(out.water).toBe(false);
    expect(out.start).toBeUndefined();
  });

  test("falls back to route points",({parser})=>{
    // given
    const xml=gpx(`<rte><rtept lat="1" lon="2"/><rtept lat="1.1" lon="2.1"/></rte>`);
    // when
    const out=parseGpx(xml,parser);
    // then
    expect(out.points).toHaveLength(2);
  });

  test("refuses a file without a usable track",({parser})=>{
    // given
    const xml=gpx(`<trk><trkseg><trkpt lat="1" lon="2"/></trkseg></trk>`);
    // when
    const attempt=()=>parseGpx(xml,parser);
    // then
    expect(attempt).toThrow(/at least two points/);
  });
});

describe("track geometry",()=>{
  test("pads the bounding box by a margin in meters",()=>{
    // given
    const points=[[46,7],[46.1,7.1]];
    // when
    const b=bboxOf(points,1105.4);
    // then
    expect(b.south).toBeCloseTo(45.99,5);
    expect(b.north).toBeCloseTo(46.11,5);
    expect(b.west).toBeLessThan(7);
  });

  test("resamples a polyline at an even step and keeps the end",()=>{
    // given
    const line=[[0,0],[25,0],[25,10]];
    // when
    const out=resample(line,10);
    // then
    expect(out).toEqual([[0,0],[10,0],[20,0],[25,5],[25,10]]);
    expect(polylineLength(out)).toBeLessThan(35);
  });

  test("smooths interior values and keeps the endpoints",()=>{
    // given
    const values=[0,0,10,0,0];
    // when
    const out=smooth(values,1,1);
    // then
    expect(out[0]).toBe(0);
    expect(out[2]).toBeCloseTo(10/3);
    expect(out[4]).toBe(0);
  });

  test("detects loops",()=>{
    // given
    const loop=[[0,0],[500,0],[500,500],[20,10]],open=[[0,0],[500,0]];
    // when
    const out=[isClosed(loop),isClosed(open)];
    // then
    expect(out).toEqual([true,false]);
  });

  test("finds the nearest route segment within a radius",()=>{
    // given
    const index=segmentIndex([[0,0],[1000,0],[1000,1000]],100);
    // when
    const near=index.nearest([500,30],50),far=index.distance([500,400],50);
    // then
    expect(near).toMatchObject({seg:0});
    expect(near.d).toBeCloseTo(30);
    expect(near.t).toBeCloseTo(0.5);
    expect(far).toBe(Infinity);
  });
});

describe("carveRoad",()=>{
  test("flattens the road to its profile and eases back to the terrain",()=>{
    // given
    const w=11,h=11,cell=10,extent=[100,100];
    const heights=new Float32Array(w*h).fill(50);
    const line=[[-50,0],[50,0]],profile=[20,20];
    // when
    carveRoad(heights,{w,h,cell,extent},line,profile,{half:5,blend:20});
    // then
    const at=(i,j)=>heights[j*w+i];
    expect(at(5,5)).toBeCloseTo(20);
    expect(at(5,6)).toBeGreaterThan(20);
    expect(at(5,6)).toBeLessThan(50);
    expect(at(5,9)).toBeCloseTo(50);
  });
});

describe("firstLap",()=>{
  // A 10 km square loop (lat/lon) around a start point, as GPX points every 50 m.
  const loop=(laps,{wobble=0,detour=false}={})=>{
    const side=2500,dLat=1/110540,dLon=1/(111320*Math.cos(46.7*Math.PI/180)),pts=[];
    for(let l=0;l<laps;l++)for(let d=0;d<4*side;d+=50){
      const e=d%side,s=Math.floor(d/side),out=detour&&l===1?300:0;
      const [x,z]=[[e,0],[side+out,e],[side-e,side],[0,side-e]][s];
      pts.push([46.7+(z+wobble*Math.sin(d))*dLat,7.6+(x+wobble*Math.cos(d))*dLon,560]);
    }
    pts.push(pts[0].slice());
    return pts;
  };

  test("keeps one lap of a track that retraces itself",()=>{
    // given
    const track=loop(2,{wobble:3});
    // when
    const {points,laps}=firstLap(track);
    // then
    expect(laps).toBe(2);
    expect(points.length).toBeLessThan(track.length/2+3);
  });

  test("leaves a single loop and a second lap that goes elsewhere alone",()=>{
    // given
    const single=loop(1),different=loop(2,{detour:true});
    // when
    const a=firstLap(single),b=firstLap(different);
    // then
    expect(a).toEqual({points:single,laps:1});
    expect(b).toEqual({points:different,laps:1});
  });
});

describe("trackSummary",()=>{
  test("measures the length and the climbing of a track",()=>{
    // given
    const points=Array.from({length:101},(_,i)=>[46.5+i*0.0009046,6.6,400+(i<=50?i*2:200-i*2)]);
    // when
    const s=trackSummary(points,{n:11});
    // then
    expect(s.distance).toBeCloseTo(10000,-1);
    expect(s.gain).toBeGreaterThan(90);
    expect(s.gain).toBeLessThan(101);
    expect(s.laps).toBe(1);
    expect(s.outline).toHaveLength(11);
    expect(s.outline[10][1]).toBeCloseTo(-10000,-1);
    expect(s.profile[5]).toBeCloseTo(500,-1);
  });

  test("has no climbing or profile without elevations",()=>{
    // given
    const points=[[46.5,6.6,null],[46.51,6.6,null]];
    // when
    const s=trackSummary(points);
    // then
    expect(s.gain).toBeNull();
    expect(s.profile).toBeNull();
  });
});
