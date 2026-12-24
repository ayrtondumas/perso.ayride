export const STRAVA={
  login:"/api/strava/login",
  token:"/api/strava/token",
  deauthorize:"https://www.strava.com/oauth/deauthorize",
  uploads:"https://www.strava.com/api/v3/uploads",
  activity:id=>"https://www.strava.com/activities/"+id
};
export const STRAVA_SCOPE="activity:write";
export const STRAVA_CHANNEL="ayride-strava";
export const AUTH_KEY="windward.strava.auth";
const REFRESH_EARLY_MS=60000;

const errorText=(status,data)=>{
  const detail=(data?.errors||[]).map(e=>[e.resource,e.field,e.code].filter(Boolean).join(" ")).join(", ");
  return"Strava answered "+status+(data?.message?": "+data.message:"")+(detail?" ("+detail+")":"");
};

// Strava from the browser: the login runs in a popup that comes back through STRAVA_CHANNEL, and Ayride's own API
// (api/strava.js) trades codes and renews tokens, as it alone knows the app's secret. The tokens stay in this browser,
// and a ride is uploaded as a FIT file and followed until Strava has made it an activity.
export function createStrava({store,fetchImpl=(...a)=>fetch(...a),now=()=>Date.now(),sleep=ms=>new Promise(r=>setTimeout(r,ms))}){
  const read=k=>{try{return JSON.parse(store.get(k)||"null");}catch{return null;}};
  const write=(k,v)=>store.set(k,v==null?"":JSON.stringify(v));

  async function call(url,{method="GET",body,token}={}){
    const r=await fetchImpl(url,{method,body,headers:token?{authorization:"Bearer "+token}:{}});
    const data=await r.json().catch(()=>({}));
    if(r.status===401&&token)write(AUTH_KEY,null);
    if(!r.ok)throw new Error(r.status===401&&token?"Strava no longer accepts this login. Connect to Strava again in Settings.":errorText(r.status,data));
    return data;
  }

  function keep(d){
    const old=read(AUTH_KEY);
    const athlete=d.athlete?{firstname:d.athlete.firstname,lastname:d.athlete.lastname}:old?.athlete??null;
    write(AUTH_KEY,{accessToken:d.access_token,refreshToken:d.refresh_token,expiresAt:d.expires_at*1000,athlete});
  }

  async function accessToken(){
    const auth=read(AUTH_KEY);
    if(!auth?.refreshToken)throw new Error("Connect to Strava in Settings first.");
    if(auth.expiresAt-REFRESH_EARLY_MS>now())return auth.accessToken;
    try{keep(await call(STRAVA.token,{method:"POST",body:JSON.stringify({refresh_token:auth.refreshToken})}));}
    catch(err){if(/answered 40[013]/.test(err.message))write(AUTH_KEY,null);throw err;}
    return read(AUTH_KEY).accessToken;
  }

  const S={
    get connected(){return !!read(AUTH_KEY)?.refreshToken;},
    get athlete(){return read(AUTH_KEY)?.athlete??null;},
    loginUrl:state=>STRAVA.login+"?"+new URLSearchParams({state}),
    async finishLogin({code,scope,error}){
      if(error)throw new Error(error==="access_denied"?"Strava login cancelled.":"Strava login failed: "+error);
      if(!String(scope||"").split(",").includes(STRAVA_SCOPE))throw new Error("Ayride needs Strava’s permission to upload activities: leave that box ticked on Strava’s page.");
      keep(await call(STRAVA.token,{method:"POST",body:JSON.stringify({code})}));
      return S.athlete;
    },
    async upload({file,name,description,externalId}){
      const token=await accessToken(),form=new FormData();
      form.append("file",file,externalId);
      form.append("data_type","fit");
      form.append("name",name);
      form.append("description",description);
      form.append("trainer","1");
      form.append("external_id",externalId);
      return call(STRAVA.uploads,{method:"POST",body:form,token});
    },
    async waitForActivity(uploadId,{tries=40,every=2000}={}){
      for(let i=0;i<tries;i++){
        const u=await call(STRAVA.uploads+"/"+uploadId,{token:await accessToken()});
        if(u.error)throw new Error("Strava couldn’t take the ride: "+u.error);
        if(u.activity_id)return{activityId:u.activity_id,url:STRAVA.activity(u.activity_id)};
        await sleep(every);
      }
      throw new Error("Strava is still processing the ride. It will show up on Strava shortly.");
    },
    async disconnect(){
      const auth=read(AUTH_KEY);
      write(AUTH_KEY,null);
      if(auth?.accessToken)await fetchImpl(STRAVA.deauthorize,{method:"POST",body:new URLSearchParams({access_token:auth.accessToken})}).catch(()=>{});
    }
  };
  return S;
}
