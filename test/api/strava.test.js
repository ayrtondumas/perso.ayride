import {describe,test as base,expect,vi} from "vitest";
import {createApi} from "../../api/strava.js";
import {cached} from "../../api/parameters.js";

const SITE="https://ayride.example";
const reply=(body,status=200)=>({ok:status<300,status,json:async()=>body});

const test=base.extend({
  replies:async({},use)=>use([]),
  fetchImpl:async({replies},use)=>use(vi.fn(async()=>{const r=replies.shift();if(r instanceof Error)throw r;return r;})),
  parameter:async({},use)=>use(async name=>({client_id:"42",secret:"s3cret"})[name]),
  api:async({fetchImpl,parameter},use)=>use(createApi({baseUrl:SITE,parameter,fetchImpl})),
  silent:[async({},use)=>{const spy=vi.spyOn(console,"error").mockImplementation(()=>{});await use(spy);spy.mockRestore();},{auto:true}]
});

const event=(method,path,{body,query,headers={origin:SITE}}={})=>({requestContext:{http:{method,path}},headers,queryStringParameters:query,body:body&&JSON.stringify(body)});

describe("strava login",()=>{
  test("sends the rider to Strava and back to the site they came from",async({api})=>{
    // given
    const visits=[{},{referer:"http://localhost:5173/"},{referer:"https://evil.example/"}];
    // when
    const answers=await Promise.all(visits.map(headers=>api(event("GET","/api/strava/login",{query:{state:"xyz"},headers}))));
    // then
    const urls=answers.map(a=>new URL(a.headers.location).searchParams);
    expect(urls.map(q=>q.get("redirect_uri"))).toEqual([SITE+"/strava-callback.html","http://localhost:5173/strava-callback.html",SITE+"/strava-callback.html"]);
    expect(Object.fromEntries(urls[0])).toMatchObject({client_id:"42",scope:"activity:write",state:"xyz",response_type:"code"});
    expect(answers[0].headers.location).not.toContain("s3cret");
  });
});

describe("strava tokens",()=>{
  test("trades a code with the secret and returns only what the browser needs",async({api,replies,fetchImpl})=>{
    // given
    replies.push(reply({access_token:"A",refresh_token:"R",expires_at:9,athlete:{id:1,firstname:"Sam",lastname:"Rider",weight:70}}));
    // when
    const answer=await api(event("POST","/api/strava/token",{body:{code:"C"}}));
    // then
    expect(Object.fromEntries(fetchImpl.mock.calls[0][1].body)).toEqual({client_id:"42",client_secret:"s3cret",grant_type:"authorization_code",code:"C"});
    expect(JSON.parse(answer.body)).toEqual({access_token:"A",refresh_token:"R",expires_at:9,athlete:{firstname:"Sam",lastname:"Rider"}});
  });

  test("renews a token",async({api,replies,fetchImpl})=>{
    // given
    replies.push(reply({access_token:"A2",refresh_token:"R2",expires_at:10}));
    // when
    const answer=await api(event("POST","/api/strava/token",{body:{refresh_token:"R"}}));
    // then
    expect(Object.fromEntries(fetchImpl.mock.calls[0][1].body)).toMatchObject({grant_type:"refresh_token",refresh_token:"R"});
    expect(answer.statusCode).toBe(200);
  });

  test.for([
    ["another site",{headers:{origin:"https://evil.example"},body:{code:"C"}},403],
    ["no origin",{headers:{},body:{code:"C"}},403],
    ["nothing to trade",{body:{}},400],
    ["a code that isn't text",{body:{code:{a:1}}},400],
    ["a broken body",{},400]
  ])("refuses %s",async([,options,status],{api,fetchImpl})=>{
    // given
    const request=event("POST","/api/strava/token",options);
    // when
    const answer=await api(request);
    // then
    expect(answer.statusCode).toBe(status);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test("passes on Strava's refusal, and hides its outages",async({api,replies})=>{
    // given
    replies.push(reply({message:"Bad Request",errors:[{field:"code",code:"invalid"}]},400),reply({},503),new Error("timeout"));
    // when
    const answers=[];
    for(let i=0;i<3;i++)answers.push(await api(event("POST","/api/strava/token",{body:{code:"C"}})));
    // then
    expect(answers.map(a=>a.statusCode)).toEqual([400,502,502]);
    expect(JSON.parse(answers[0].body).errors).toEqual([{field:"code",code:"invalid"}]);
  });

  test("answers 404 elsewhere",async({api})=>{
    // given
    const request=event("GET","/api/strava/token");
    // when
    const answer=await api(request);
    // then
    expect(answer.statusCode).toBe(404);
  });
});

describe("cached parameters",()=>{
  test("reads each one again only once it is old",async()=>{
    // given
    const clock={t:0},read=vi.fn(async name=>name+clock.t),parameter=cached(read,{ttl:10,now:()=>clock.t});
    // when
    const first=[await parameter("a"),await parameter("a")];
    clock.t=10;
    const later=await parameter("a");
    // then
    expect(first).toEqual(["a0","a0"]);
    expect(later).toBe("a10");
  });
});
