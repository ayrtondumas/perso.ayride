import {describe,test as base,expect} from "vitest";
import {Window} from "happy-dom";
import {encodeTcx} from "../../src/record/tcx.js";

const test=base.extend({
  parser:async({},use)=>{
    const w=new Window();
    await use(new w.DOMParser());
    await w.happyDOM.close();
  },
  ride:async({},use)=>{
    const t0=Date.UTC(2026,9,30,7,0,0);
    const records=Array.from({length:120},(_,i)=>({
      timestamp:new Date(t0+i*1000),power:i<60?150:260,cadence:90,heartRate:i<60?120:140,speed:8,distance:(i+1)*8,
      lat:46.5+i*1e-5,lon:6.6,altitude:400+i*0.1
    }));
    await use({records,laps:[{startIndex:0,label:"easy"},{startIndex:60,label:"over"}]});
  }
});

const text=(el,tag)=>el.getElementsByTagName(tag)[0]?.textContent;

describe("encodeTcx",()=>{
  test("writes a biking activity with one lap per block",({ride,parser})=>{
    // given
    const input=ride;
    // when
    const doc=parser.parseFromString(encodeTcx(input),"application/xml");
    // then
    expect(doc.getElementsByTagName("parsererror")).toHaveLength(0);
    expect(doc.getElementsByTagName("Activity")[0].getAttribute("Sport")).toBe("Biking");
    expect(text(doc,"Id")).toBe("2026-10-30T07:00:00Z");
    const laps=[...doc.getElementsByTagName("Lap")];
    expect(laps.map(l=>[text(l,"TotalTimeSeconds"),text(l,"DistanceMeters"),text(l,"ns3:AvgWatts")])).toEqual([["60","480.0","150"],["60","480.0","260"]]);
    expect(laps[1].getAttribute("StartTime")).toBe("2026-10-30T07:01:00Z");
  });

  test("gives every trackpoint its position, altitude, heart rate, cadence and power",({ride,parser})=>{
    // given
    const input=ride;
    // when
    const doc=parser.parseFromString(encodeTcx(input),"application/xml");
    // then
    const pts=[...doc.getElementsByTagName("Trackpoint")];
    expect(pts).toHaveLength(120);
    expect({
      time:text(pts[60],"Time"),lat:text(pts[60],"LatitudeDegrees"),lon:text(pts[60],"LongitudeDegrees"),alt:text(pts[60],"AltitudeMeters"),
      hr:text(pts[60],"Value"),cad:text(pts[60],"Cadence"),watts:text(pts[60],"ns3:Watts"),speed:text(pts[60],"ns3:Speed")
    }).toEqual({time:"2026-10-30T07:01:00Z",lat:"46.5006000",lon:"6.6000000",alt:"406.0",hr:"140",cad:"90",watts:"260",speed:"8.00"});
  });

  test("leaves out what was not measured",({ride,parser})=>{
    // given
    const records=ride.records.map(({lat,lon,altitude,heartRate,...r})=>r);
    // when
    const doc=parser.parseFromString(encodeTcx({records}),"application/xml");
    // then
    expect(doc.getElementsByTagName("Position")).toHaveLength(0);
    expect(doc.getElementsByTagName("HeartRateBpm")).toHaveLength(0);
    expect(doc.getElementsByTagName("AverageHeartRateBpm")).toHaveLength(0);
    expect(doc.getElementsByTagName("Lap")).toHaveLength(1);
  });

  test("escapes the notes",({ride,parser})=>{
    // given
    const notes="Over-under <4×> on L'hongrain & co";
    // when
    const doc=parser.parseFromString(encodeTcx(ride,{notes}),"application/xml");
    // then
    expect(text(doc,"Notes")).toBe(notes);
  });

  test("refuses an empty recording",()=>{
    // given
    const empty={records:[]};
    // when
    const attempt=()=>encodeTcx(empty);
    // then
    expect(attempt).toThrow(/Nothing recorded/);
  });
});
