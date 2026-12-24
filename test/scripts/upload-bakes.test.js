import {describe,test,expect} from "vitest";
import {publishable} from "../../scripts/upload-bakes.mjs";
import {COURSE_BAKE_VERSION,STAGES} from "../../src/bake/course.js";

describe("publishable",()=>{
  test("publishes complete bakes and names what the others lack",()=>{
    // given
    const metas={col:{bakeVersion:COURSE_BAKE_VERSION,stages:{...STAGES}},lake:{bakeVersion:COURSE_BAKE_VERSION,stages:{...STAGES,osm:0}},old:{bakeVersion:COURSE_BAKE_VERSION-1,stages:{...STAGES}}};
    const courses=["col","lake","old","new"].map(id=>({id}));
    // when
    const {ready,stale}=publishable(courses,id=>metas[id]);
    // then
    expect(ready).toEqual(["col"]);
    expect(stale).toEqual([{id:"lake",lacks:["osm"]},{id:"old",lacks:["bake version "+(COURSE_BAKE_VERSION-1)]},{id:"new",lacks:["never baked"]}]);
  });
});
