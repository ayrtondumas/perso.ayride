import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

const ID=/^course:[a-z0-9-]+$/,FILE=/^[a-z0-9][a-z0-9._-]*$/i;
// An Overpass answer cut short (timeout, out of memory) still comes back as HTTP 200, with a runtime remark at the end.
export const overpassFailed=buf=>/"remark"\s*:\s*"runtime (error|remark)/.test(buf.subarray(Math.max(0,buf.length-2048)).toString("utf8"));
export const PROXY_HOSTS=["s3.amazonaws.com","wmts.geo.admin.ch","data.geo.admin.ch","3d.geo.admin.ch","tiles.maps.eox.at","data.geopf.fr","overpass-api.de","overpass.openstreetmap.fr","overpass.kumi.systems","overpass.osm.ch"];
const TYPES={".json":"application/json",".jpg":"image/jpeg",".png":"image/png",".gpx":"application/gpx+xml"};

async function readBody(req){
  const chunks=[];
  for await(const c of req)chunks.push(c);
  return Buffer.concat(chunks);
}

function send(res,status,body,type="application/json",headers={}){
  res.statusCode=status;
  res.setHeader("content-type",type);
  for(const [k,v] of Object.entries(headers))res.setHeader(k,v);
  res.end(Buffer.isBuffer(body)?body:typeof body==="string"?body:JSON.stringify(body));
}

async function readOrNull(file){
  try{return await fs.readFile(file);}catch{return null;}
}

async function writeAtomic(file,buf){
  await fs.mkdir(path.dirname(file),{recursive:true});
  const tmp=file+"."+process.pid+"."+crypto.randomBytes(4).toString("hex")+".tmp";
  await fs.writeFile(tmp,buf);
  await fs.rename(tmp,file);
}

// Disk store for baked courses plus a caching proxy for tiles and Overpass, shared by every browser.
// How long an upstream may take (ms): an Overpass cell is small, but a mirror can accept the connection and never
// answer, which would hang the bake.
export const UPSTREAM_TIMEOUT={overpass:150000,other:60000};

export function createCourseStore({dir,cacheDir,fetchImpl=fetch,userAgent="Ayride-bake/0.1 (personal cycling trainer)",timeouts=UPSTREAM_TIMEOUT}){
  const courseDir=id=>path.join(dir,id.replace(":","-"));

  async function list(){
    let names=[];
    try{names=await fs.readdir(dir);}catch{}
    const out=[];
    for(const n of names){
      const info=await readOrNull(path.join(dir,n,"course.json"));
      if(info)out.push(JSON.parse(info.toString("utf8")));
    }
    return out;
  }

  async function proxy(req,res,url){
    const target=new URL(url.searchParams.get("url")||"");
    if(target.protocol!=="https:"||!PROXY_HOSTS.includes(target.hostname))return send(res,403,{error:"Host not allowed: "+target.hostname});
    const body=req.method==="POST"?await readBody(req):null,range=req.headers.range||"";
    const key=crypto.createHash("sha1").update(req.method+" "+target.href+(range?" "+range:"")).update(body||"").digest("hex");
    const file=path.join(cacheDir,target.hostname,key);
    if(await readOrNull(file+".missing"))return send(res,404,{error:"Not found upstream"});
    const hit=await readOrNull(file);
    if(hit){
      const part=range?JSON.parse((await readOrNull(file+".range"))?.toString()||"null"):null;
      return send(res,part?206:200,hit,(await readOrNull(file+".type"))?.toString()||"application/octet-stream",part?{"content-range":part}:{});
    }
    const overpass=/^overpass/.test(target.hostname),signal=AbortSignal.timeout(overpass?timeouts.overpass:timeouts.other);
    let up,buf;
    try{
      up=await fetchImpl(target.href,{method:req.method,body,signal,headers:{"user-agent":userAgent,...(req.headers.accept?{accept:req.headers.accept}:{}),...(range?{range}:{}),...(body?{"content-type":req.headers["content-type"]||"application/x-www-form-urlencoded"}:{})}});
      if(up.ok)buf=Buffer.from(await up.arrayBuffer());
    }catch(err){
      if(signal.aborted)return send(res,504,{error:target.hostname+": no answer in "+Math.round((overpass?timeouts.overpass:timeouts.other)/1000)+" s"});
      return send(res,502,{error:target.hostname+": "+(err.cause?.code||err.message)});
    }
    if(up.status===404||up.status===400){await writeAtomic(file+".missing",Buffer.from(String(up.status)));return send(res,404,{error:"Not found upstream"});}
    if(!up.ok)return send(res,502,{error:"Upstream HTTP "+up.status});
    const type=up.headers.get("content-type")||"application/octet-stream";
    const part=up.status===206?up.headers.get("content-range"):null;
    if(overpass&&overpassFailed(buf))return send(res,200,buf,type);
    await writeAtomic(file,buf);
    await writeAtomic(file+".type",Buffer.from(type));
    if(part)await writeAtomic(file+".range",Buffer.from(JSON.stringify(part)));
    send(res,part?206:200,buf,type,part?{"content-range":part}:{});
  }

  return async function handle(req,res,next){
    const url=new URL(req.url,"http://localhost");
    if(!url.pathname.startsWith("/api/"))return next();
    try{
      if(url.pathname==="/api/health")return send(res,200,{ok:true});
      if(url.pathname==="/api/fetch")return await proxy(req,res,url);
      if(url.pathname==="/api/courses"&&req.method==="GET")return send(res,200,await list());
      const m=url.pathname.match(/^\/api\/courses\/([^/]+)\/([^/]+)$/);
      if(!m)return send(res,404,{error:"Unknown endpoint"});
      const id=decodeURIComponent(m[1]),name=decodeURIComponent(m[2]);
      if(!ID.test(id)||!FILE.test(name))return send(res,400,{error:"Bad course id or file name"});
      const file=path.join(courseDir(id),name);
      if(req.method==="PUT"){await writeAtomic(file,await readBody(req));return send(res,204,"");}
      if(req.method==="GET"){
        const buf=await readOrNull(file);
        return buf?send(res,200,buf,TYPES[path.extname(name)]||"application/octet-stream"):send(res,404,{error:"No such file"});
      }
      send(res,405,{error:"Method not allowed"});
    }catch(err){send(res,500,{error:err.message});}
  };
}

export function courseServer({root}){
  const handle=createCourseStore({dir:path.join(root,".cache","courses"),cacheDir:path.join(root,".cache","proxy")});
  return{
    name:"windward-course-store",
    configureServer(server){server.middlewares.use(handle);},
    configurePreviewServer(server){server.middlewares.use(handle);}
  };
}
