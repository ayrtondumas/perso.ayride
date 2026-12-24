import {describe,test as base,expect} from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {Readable} from "node:stream";
import {createCourseStore} from "../../scripts/course-server.mjs";

const request=(method,url,body=null,headers={})=>Object.assign(Readable.from(body?[Buffer.from(body)]:[]),{method,url,headers});
const response=()=>{
  const r={statusCode:0,headers:{},body:null};
  r.setHeader=(k,v)=>{r.headers[k]=v;};
  r.end=b=>{r.body=Buffer.from(b??"");};
  r.json=()=>JSON.parse(r.body.toString());
  return r;
};

const test=base.extend({
  dirs:async({},use)=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),"windward-store-"));
    await use({dir:path.join(root,"courses"),cacheDir:path.join(root,"proxy")});
    await fs.rm(root,{recursive:true,force:true});
  },
  upstream:async({},use)=>{
    const calls=[];
    const fetchImpl=async(url,init)=>{
      calls.push([url,init.method,init.body?.toString(),init.headers.range]);
      if(url.includes("missing"))return new Response("no",{status:404});
      if(url.includes("down"))throw Object.assign(new Error("fetch failed"),{cause:{code:"ECONNRESET"}});
      if(url.includes("hang"))return new Promise((_,reject)=>init.signal.addEventListener("abort",()=>reject(init.signal.reason)));
      if(url.includes("cut"))return new Response('{"elements":[],"remark":"runtime error: Query timed out"}',{status:200,headers:{"content-type":"application/json"}});
      if(init.headers.range)return new Response("part:"+init.headers.range,{status:206,headers:{"content-type":"image/tiff","content-range":init.headers.range.replace("bytes=","bytes ")+"/1000"}});
      return new Response("tile:"+url,{status:200,headers:{"content-type":"image/png"}});
    };
    await use({calls,fetchImpl});
  },
  handle:async({dirs,upstream},use)=>use(createCourseStore({...dirs,fetchImpl:upstream.fetchImpl,timeouts:{overpass:50,other:50}})),
  call:async({handle},use)=>use(async(...args)=>{const res=response();let passed=false;await handle(request(...args),res,()=>{passed=true;});return passed?"next":res;})
});

describe("course store",()=>{
  test("stores a course file and serves it back",async({call})=>{
    // given
    await call("PUT","/api/courses/course%3Aride-1/meta.json",'{"bakeVersion":3}');
    // when
    const res=await call("GET","/api/courses/course%3Aride-1/meta.json");
    // then
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/json");
    expect(res.json()).toEqual({bakeVersion:3});
  });

  test("lists courses that have a course.json",async({call})=>{
    // given
    await call("PUT","/api/courses/course%3Aride-1/course.json",'{"id":"course:ride-1","name":"Ride"}');
    await call("PUT","/api/courses/course%3Aride-2/meta.json","{}");
    // when
    const res=await call("GET","/api/courses");
    // then
    expect(res.json()).toEqual([{id:"course:ride-1",name:"Ride"}]);
  });

  test("refuses ids and file names that could escape the store",async({call})=>{
    // given
    const urls=["/api/courses/..%2F..%2Fetc/passwd","/api/courses/course%3Aok/..%2Fx"];
    // when
    const out=await Promise.all(urls.map(u=>call("GET",u)));
    // then
    expect(out.map(r=>r.statusCode)).toEqual([400,400]);
  });

  test("leaves non-API requests to the next middleware",async({call})=>{
    // given
    const url="/src/main.js";
    // when
    const out=await call("GET",url);
    // then
    expect(out).toBe("next");
  });
});

describe("download proxy",()=>{
  test("fetches an allowed tile once and serves the disk copy afterwards",async({call,upstream})=>{
    // given
    const url="/api/fetch?url="+encodeURIComponent("https://s3.amazonaws.com/elevation-tiles-prod/terrarium/13/1/2.png");
    // when
    const first=await call("GET",url),second=await call("GET",url);
    // then
    expect(upstream.calls).toHaveLength(1);
    expect(second.statusCode).toBe(200);
    expect(second.headers["content-type"]).toBe("image/png");
    expect(second.body.toString()).toBe(first.body.toString());
  });

  test("keys POST answers by their body",async({call,upstream})=>{
    // given
    const url="/api/fetch?url="+encodeURIComponent("https://overpass-api.de/api/interpreter");
    // when
    await call("POST",url,"data=a");await call("POST",url,"data=b");await call("POST",url,"data=a");
    // then
    expect(upstream.calls.map(c=>c[2])).toEqual(["data=a","data=b"]);
  });

  test("gives up on an upstream that never answers, without caching it",async({call,upstream})=>{
    // given
    const url="/api/fetch?url="+encodeURIComponent("https://overpass.kumi.systems/hang");
    // when
    const out=[await call("POST",url,"data=a"),await call("POST",url,"data=a")];
    // then
    expect(out.map(r=>r.statusCode)).toEqual([504,504]);
    expect(out[0].json().error).toMatch(/no answer/);
    expect(upstream.calls).toHaveLength(2);
  });

  test("never caches an Overpass answer cut short",async({call,upstream})=>{
    // given
    const url="/api/fetch?url="+encodeURIComponent("https://overpass-api.de/cut");
    // when
    const out=[await call("POST",url,"data=a"),await call("POST",url,"data=a")];
    // then
    expect(out.map(r=>r.statusCode)).toEqual([200,200]);
    expect(upstream.calls).toHaveLength(2);
  });

  test("remembers tiles missing upstream",async({call,upstream})=>{
    // given
    const url="/api/fetch?url="+encodeURIComponent("https://wmts.geo.admin.ch/missing.jpeg");
    // when
    const out=[await call("GET",url),await call("GET",url)];
    // then
    expect(out.map(r=>r.statusCode)).toEqual([404,404]);
    expect(upstream.calls).toHaveLength(1);
  });

  test("reports an unreachable upstream as a bad gateway without caching it",async({call,upstream})=>{
    // given
    const url="/api/fetch?url="+encodeURIComponent("https://overpass-api.de/down");
    // when
    const out=[await call("GET",url),await call("GET",url)];
    // then
    expect(out.map(r=>r.statusCode)).toEqual([502,502]);
    expect(out[0].json().error).toBe("overpass-api.de: ECONNRESET");
    expect(upstream.calls).toHaveLength(2);
  });

  test("forwards range requests and caches each range on its own",async({call,upstream})=>{
    // given
    const url="/api/fetch?url="+encodeURIComponent("https://data.geo.admin.ch/big.tif");
    // when
    const a=await call("GET",url,null,{range:"bytes=0-99"}),b=await call("GET",url,null,{range:"bytes=100-199"}),again=await call("GET",url,null,{range:"bytes=0-99"});
    // then
    expect(upstream.calls.map(c=>c[3])).toEqual(["bytes=0-99","bytes=100-199"]);
    expect([a.statusCode,b.statusCode,again.statusCode]).toEqual([206,206,206]);
    expect(again.headers["content-range"]).toBe("bytes 0-99/1000");
    expect(again.body.toString()).toBe("part:bytes=0-99");
  });

  test("refuses hosts outside the allow list",async({call,upstream})=>{
    // given
    const url="/api/fetch?url="+encodeURIComponent("https://example.com/x");
    // when
    const res=await call("GET",url);
    // then
    expect(res.statusCode).toBe(403);
    expect(upstream.calls).toEqual([]);
  });
});
