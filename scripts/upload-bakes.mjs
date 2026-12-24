import {spawnSync} from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {COURSE_BAKE_VERSION,missingStages} from "../src/bake/course.js";

// usage: aws-vault exec perso -- node scripts/upload-bakes.mjs <bucket>
// Sends the built-in courses' bakes from .cache/courses to the site's bucket. Courses bake in the browser, so the
// automatic deploy can't make them: run this after a course or COURSE_BAKE_VERSION changes, before merging.
const ROOT=fileURLToPath(new URL("..",import.meta.url));

// Built-in courses whose bake is complete and current, and the others with what they lack.
export function publishable(courses,metaOf){
  const ready=[],stale=[];
  for(const c of courses){
    const meta=metaOf(c.id);
    const lacks=!meta?["never baked"]:meta.bakeVersion!==COURSE_BAKE_VERSION?["bake version "+meta.bakeVersion]:missingStages(meta);
    (lacks.length?stale:ready).push(lacks.length?{id:c.id,lacks}:c.id);
  }
  return{ready,stale};
}

async function readJson(file){
  try{return JSON.parse(await fs.readFile(file,"utf8"));}catch{return null;}
}

function aws(...args){
  if(spawnSync("aws",["--region","eu-north-1",...args],{stdio:"inherit"}).status!==0)throw new Error("aws "+args.slice(0,2).join(" ")+" failed");
}

async function upload(bucket){
  const courses=JSON.parse(await fs.readFile(path.join(ROOT,"public/courses/index.json"),"utf8")),cache=path.join(ROOT,".cache/courses");
  const metas=Object.fromEntries(await Promise.all(courses.map(async c=>[c.id,await readJson(path.join(cache,"course-"+c.id,"meta.json"))])));
  const {ready,stale}=publishable(courses,id=>metas[id]);
  if(stale.length){
    stale.forEach(s=>console.error(`  ${s.id}: ${s.lacks.join(", ")}`));
    throw new Error("Some built-in courses aren't fully baked: open them in the app (npm run dev) first.");
  }
  const only=ready.flatMap(id=>["--include",`course-${id}/*`]);
  aws("s3","sync",cache,`s3://${bucket}/baked`,"--exclude","*",...only,"--exclude","*.tmp","--exclude","*/source.gpx","--cache-control","public, max-age=600","--only-show-errors");
  const index=path.join(ROOT,".cache/baked-index.json");
  await fs.writeFile(index,JSON.stringify(ready.map(id=>"course:"+id)));
  aws("s3","cp",index,`s3://${bucket}/baked/index.json`,"--cache-control","no-cache","--only-show-errors");
  console.log(`Uploaded ${ready.length} courses`);
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const bucket=process.argv[2];
  if(!bucket){console.error("usage: node scripts/upload-bakes.mjs <bucket>");process.exit(1);}
  upload(bucket).catch(err=>{console.error(err.message);process.exit(1);});
}
