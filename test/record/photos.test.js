import {describe,test as base,expect} from "vitest";
import {createAlbum} from "../../src/record/photos.js";

const test=base.extend({
  album:async({},use)=>use(createAlbum({first:60,every:100,max:5}))
});

describe("ride photos",()=>{
  test("takes the first photo after the lead-in, then one per interval",({album})=>{
    // given
    const due=[];
    // when
    for(let t=0;t<=300;t+=10){if(album.due(t)){due.push(t);album.add({t});}}
    // then
    expect(due).toEqual([60,160,260]);
  });

  test("keeps at most the limit, dropping automatic photos and never the first or a hand-taken one",({album})=>{
    // given
    album.add({t:0,manual:true});
    // when
    const dropped=[10,20,30,40,50].map(t=>album.add({t}));
    // then
    expect(album.shots).toHaveLength(5);
    expect(dropped.filter(Boolean)).toHaveLength(1);
    expect(album.shots.map(s=>s.t)).toContain(0);
    expect(album.shots.map(s=>s.t)).toContain(10);
  });

  test("suggests two photos spread across the ride",({album})=>{
    // given
    [0,100,200,300,400].forEach(t=>album.add({t}));
    // when
    const picks=album.picks(2);
    // then
    expect(picks.map(s=>s.t)).toEqual([100,300]);
  });

  test("prefers the photos taken by hand",({album})=>{
    // given
    [0,100,200].forEach(t=>album.add({t}));
    album.add({t:150,manual:true});
    // when
    const picks=album.picks(2);
    // then
    expect(picks.map(s=>s.t)).toEqual([100,150]);
  });
});
