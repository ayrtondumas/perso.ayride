const AUTHORIZE="https://www.strava.com/oauth/authorize",TOKEN="https://www.strava.com/oauth/token";
const SCOPE="activity:write",DEV_ORIGIN="http://localhost:5173";

const json=(statusCode,body)=>({statusCode,headers:{"content-type":"application/json","cache-control":"no-store"},body:JSON.stringify(body)});
const text=v=>typeof v==="string"&&v.length>0&&v.length<=500?v:null;

function parse(event){
  try{return JSON.parse(event.isBase64Encoded?Buffer.from(event.body,"base64").toString():event.body)??{};}catch{return{};}
}

// Lets riders log in to Strava without the browser ever seeing the app's secret. Keeps nothing: the tokens go
// straight back to the rider's browser.
export function createApi({baseUrl,parameter,fetchImpl=(...a)=>fetch(...a)}){
  const origins=[baseUrl,DEV_ORIGIN];

  async function login(event){
    const state=text(event.queryStringParameters?.state);
    if(!state)return json(400,{message:"Missing state"});
    const from=(event.headers.referer??"").startsWith(DEV_ORIGIN+"/")?DEV_ORIGIN:baseUrl;
    const query=new URLSearchParams({client_id:await parameter("client_id"),redirect_uri:from+"/strava-callback.html",response_type:"code",approval_prompt:"auto",scope:SCOPE,state});
    return{statusCode:302,headers:{location:AUTHORIZE+"?"+query,"cache-control":"no-store"},body:""};
  }

  async function token(event){
    if(!origins.includes(event.headers.origin))return json(403,{message:"Not allowed from this site"});
    const body=parse(event),code=text(body.code),refresh=text(body.refresh_token);
    if(!code&&!refresh)return json(400,{message:"Missing code or refresh_token"});
    const grant=code?{grant_type:"authorization_code",code}:{grant_type:"refresh_token",refresh_token:refresh};
    const [client_id,client_secret]=await Promise.all([parameter("client_id"),parameter("secret")]);
    const r=await fetchImpl(TOKEN,{method:"POST",body:new URLSearchParams({client_id,client_secret,...grant}),signal:AbortSignal.timeout(8000)});
    const d=await r.json().catch(()=>({}));
    if(!r.ok)return json(r.status<500?r.status:502,{message:d.message??"Strava did not answer",errors:d.errors});
    const {access_token,refresh_token,expires_at,athlete}=d;
    return json(200,{access_token,refresh_token,expires_at,athlete:athlete&&{firstname:athlete.firstname,lastname:athlete.lastname}});
  }

  const routes={"GET /api/strava/login":login,"POST /api/strava/token":token};
  return async event=>{
    const {method,path}=event.requestContext.http;
    try{return await(routes[method+" "+path]?.(event)??json(404,{message:"Not found"}));}
    catch(err){console.error(err);return json(502,{message:"Strava did not answer"});}
  };
}
