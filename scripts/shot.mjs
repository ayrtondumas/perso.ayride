import {spawn} from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
const [url,out,timeoutSec="600",w="1280",h="800"]=process.argv.slice(2);
// usage: node scripts/shot.mjs <url> <out.png> [timeoutSec] [width] [height]
// env: PROFILE (Chrome profile dir), DPR (device pixel ratio), EVAL (JS run in the page before the shot), CLICK_EVAL (returns [x,y] to click), SETTLE (ms)
const profile=process.env.PROFILE||path.join(os.tmpdir(),"windward-chrome");
const chrome=spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",["--headless=new","--use-angle=metal","--enable-gpu","--remote-debugging-port=9333",`--user-data-dir=${profile}`,`--window-size=${w},${h}`,"about:blank"],{stdio:"ignore"});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let target;
for(let i=0;i<50&&!target;i++){try{target=(await (await fetch("http://127.0.0.1:9333/json")).json()).find(t=>t.type==="page");}catch{}if(!target)await sleep(200);}
const ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);
let id=0;const pending=new Map();
ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id);}else if(m.method==="Runtime.consoleAPICalled")console.log("console:",m.params.args.map(a=>a.value??a.description).join(" "));else if(m.method==="Runtime.exceptionThrown")console.log("EXC:",m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text);};
const send=(method,params={})=>new Promise(r=>{const i=++id;pending.set(i,r);ws.send(JSON.stringify({id:i,method,params}));});
await send("Runtime.enable");await send("Page.enable");
if(process.env.DPR)await send("Emulation.setDeviceMetricsOverride",{width:+w,height:+h,deviceScaleFactor:+process.env.DPR,mobile:false});
await send("Page.navigate",{url});
const t0=Date.now();let last="";
while(Date.now()-t0<timeoutSec*1000){
  await sleep(1000);
  const r=await send("Runtime.evaluate",{expression:`(()=>{const l=document.getElementById("loading");return JSON.stringify({hidden:l?.hidden,text:l?.textContent,msg:document.getElementById("msg")?.style.display==="flex"?document.getElementById("msgBox").textContent:""})})()`,returnByValue:true});
  const v=JSON.parse(r.result.result.value||"{}");
  const s=v.text+"|"+v.msg;if(s!==last){console.log(((Date.now()-t0)/1000).toFixed(0)+"s",v.hidden?"ready":"loading",v.text,v.msg);last=s;}
  if(v.hidden){await sleep(+(process.env.SETTLE||4000));break;}
}
if(process.env.CLICK_EVAL){
  const r=await send("Runtime.evaluate",{expression:process.env.CLICK_EVAL,returnByValue:true,awaitPromise:true});
  const xy=r.result.result.value;console.log("click at",JSON.stringify(xy));
  if(xy){for(const type of ["mouseMoved","mousePressed","mouseReleased"])await send("Input.dispatchMouseEvent",{type,x:xy[0],y:xy[1],button:"left",clickCount:1});}
  await sleep(+(process.env.AFTER||2500));
}
if(process.env.EVAL){const r=await send("Runtime.evaluate",{expression:process.env.EVAL,returnByValue:true,awaitPromise:true});console.log("eval:",JSON.stringify(r.result.result.value??r.result));}
const shot=await send("Page.captureScreenshot",{format:"png"});
await fs.writeFile(out,Buffer.from(shot.result.data,"base64"));
console.log("saved",out);
ws.close();chrome.kill();
