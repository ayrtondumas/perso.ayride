import {describe,test as base,expect,vi} from "vitest";
import {createStrava,STRAVA,AUTH_KEY} from "../../src/strava/strava.js";

const reply=(body,status=200)=>({ok:status>=200&&status<300,status,json:async()=>body});
const tokens=(over={})=>({access_token:"A1",refresh_token:"R1",expires_at:7200,athlete:{firstname:"Ayrton",lastname:"Dumas",id:1},...over});

const test=base.extend({
  clock:async({},use)=>use({t:0}),
  data:async({},use)=>use(new Map()),
  store:async({data},use)=>use({get:k=>data.get(k)??null,set:(k,v)=>data.set(k,v)}),
  replies:async({},use)=>use([]),
  fetchImpl:async({replies},use)=>use(vi.fn(async()=>replies.shift()??reply({}))),
  strava:async({store,fetchImpl,clock},use)=>use(createStrava({store,fetchImpl,now:()=>clock.t,sleep:async()=>{}})),
  loggedIn:async({strava,replies},use)=>{replies.push(reply(tokens()));await strava.finishLogin({code:"C",scope:"read,activity:write"});await use(strava);}
});

const sent=call=>JSON.parse(call[1].body);

describe("strava login",()=>{
  test("logs in through Ayride's own API",({strava})=>{
    // given
    const state="x&y";
    // when
    const url=strava.loginUrl(state);
    // then
    expect(url).toBe("/api/strava/login?state=x%26y");
  });

  test("trades the code for tokens and keeps the athlete",async({strava,replies,fetchImpl,data})=>{
    // given
    replies.push(reply(tokens()));
    // when
    const athlete=await strava.finishLogin({code:"C",scope:"read,activity:write"});
    // then
    expect(fetchImpl.mock.calls[0][0]).toBe(STRAVA.token);
    expect(sent(fetchImpl.mock.calls[0])).toEqual({code:"C"});
    expect(athlete).toEqual({firstname:"Ayrton",lastname:"Dumas"});
    expect(JSON.parse(data.get(AUTH_KEY))).toMatchObject({accessToken:"A1",refreshToken:"R1",expiresAt:7200000});
    expect(strava.connected).toBe(true);
  });

  test("refuses a login without the upload permission",async({strava,fetchImpl})=>{
    // given
    const callback={code:"C",scope:"read"};
    // when
    const attempt=strava.finishLogin(callback);
    // then
    await expect(attempt).rejects.toThrow(/permission to upload/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("strava upload",()=>{
  test("uploads the FIT file as an indoor ride with the access token",async({loggedIn,replies,fetchImpl,clock})=>{
    // given
    clock.t=1000;
    replies.push(reply({id:77,id_str:"77",status:"Your activity is still being processed."},201));
    // when
    const up=await loggedIn.upload({file:new Blob([new Uint8Array([1,2,3])]),name:"Free ride · Lavaux",description:"Ayride",externalId:"ride.fit"});
    // then
    const [url,init]=fetchImpl.mock.calls.at(-1);
    expect(url).toBe(STRAVA.uploads);
    expect(init.headers).toEqual({authorization:"Bearer A1"});
    expect(init.body.get("data_type")).toBe("fit");
    expect(init.body.get("trainer")).toBe("1");
    expect(init.body.get("name")).toBe("Free ride · Lavaux");
    expect(init.body.get("file").name).toBe("ride.fit");
    expect(up.id).toBe(77);
  });

  test("renews an expired access token first and keeps the new refresh token",async({loggedIn,replies,fetchImpl,clock,data})=>{
    // given
    clock.t=7200000;
    replies.push(reply(tokens({access_token:"A2",refresh_token:"R2",expires_at:30000,athlete:undefined})),reply({id:78},201));
    // when
    await loggedIn.upload({file:new Blob([]),name:"n",description:"d",externalId:"x.fit"});
    // then
    expect(sent(fetchImpl.mock.calls[1])).toEqual({refresh_token:"R1"});
    expect(fetchImpl.mock.calls[2][1].headers).toEqual({authorization:"Bearer A2"});
    expect(JSON.parse(data.get(AUTH_KEY))).toMatchObject({refreshToken:"R2",athlete:{firstname:"Ayrton",lastname:"Dumas"}});
  });

  test("follows the upload until Strava has made the activity",async({loggedIn,replies})=>{
    // given
    replies.push(reply({id:77,activity_id:null}),reply({id:77,activity_id:9001}));
    // when
    const done=await loggedIn.waitForActivity("77");
    // then
    expect(done).toEqual({activityId:9001,url:"https://www.strava.com/activities/9001"});
  });

  test("reports Strava's processing error, such as a duplicate",async({loggedIn,replies})=>{
    // given
    replies.push(reply({id:77,error:"ride.fit duplicate of activity 9000"}));
    // when
    const attempt=loggedIn.waitForActivity("77");
    // then
    await expect(attempt).rejects.toThrow(/duplicate of activity 9000/);
  });

  test("forgets a login Strava no longer accepts",async({loggedIn,replies})=>{
    // given
    replies.push(reply({message:"Authorization Error"},401));
    // when
    const attempt=loggedIn.upload({file:new Blob([]),name:"n",description:"d",externalId:"x.fit"});
    // then
    await expect(attempt).rejects.toThrow(/Connect to Strava again/);
    expect(loggedIn.connected).toBe(false);
  });

  test("disconnects by revoking the token and forgetting it",async({loggedIn,fetchImpl})=>{
    // given
    const before=fetchImpl.mock.calls.length;
    // when
    await loggedIn.disconnect();
    // then
    expect(fetchImpl.mock.calls[before][0]).toBe(STRAVA.deauthorize);
    expect(loggedIn.connected).toBe(false);
  });
});
