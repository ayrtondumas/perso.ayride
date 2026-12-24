import {FTMS_SERVICE,CH} from "./uuids.js";
import {parseBikeData,parseFeatures,parsePowerRange} from "./parse.js";

export const BACKOFF_MS=[1000,2000,4000,8000,15000];
const NO_CONTROL={power:false,sim:false,target:0};

export function createConnection({bluetooth,controller,onData=()=>{},onState=()=>{},timers=globalThis,backoff=BACKOFF_MS}){
  let device=null,subs=[],manual=false,attempt=0,retryTimer=null,connecting=false;
  const C={features:NO_CONTROL,range:null,get device(){return device;}};

  function teardown(){
    subs.forEach(([c,fn])=>c.removeEventListener("characteristicvaluechanged",fn));
    subs=[];controller.detach();
  }
  async function listen(c,fn){
    c.addEventListener("characteristicvaluechanged",fn);subs.push([c,fn]);
    await c.startNotifications();
  }
  async function optional(svc,uuid){
    try{return await svc.getCharacteristic(uuid);}catch{return null;}
  }

  async function setup(){
    connecting=true;
    try{
      teardown();
      const server=await device.gatt.connect();
      const svc=await server.getPrimaryService(FTMS_SERVICE);
      await listen(await svc.getCharacteristic(CH.indoorBikeData),e=>onData(parseBikeData(e.target.value)));
      const feat=await optional(svc,CH.feature);
      C.features=feat?parseFeatures(await feat.readValue()):NO_CONTROL;
      const range=await optional(svc,CH.powerRange);
      C.range=range?parsePowerRange(await range.readValue()):null;
      const status=await optional(svc,CH.status);
      if(status)await listen(status,e=>controller.onStatus(e.target.value));
      const cp=await optional(svc,CH.controlPoint);
      if(cp)await controller.attach(cp);else C.features=NO_CONTROL;
      attempt=0;
      onState({state:"connected",name:device.name,features:C.features});
    }finally{connecting=false;}
  }

  function scheduleRetry(){
    const delay=backoff[Math.min(attempt,backoff.length-1)];
    attempt++;
    onState({state:"reconnecting",attempt,delay});
    retryTimer=timers.setTimeout(async()=>{
      retryTimer=null;
      try{await setup();}
      catch{if(!manual)scheduleRetry();}
    },delay);
  }

  function onDisconnected(){
    if(manual||connecting||retryTimer)return;
    teardown();
    scheduleRetry();
  }

  C.connect=async()=>{
    if(!bluetooth)throw new Error("Web Bluetooth isn’t available in this browser or frame. Open the page directly in Chrome or Edge to connect a trainer.");
    const request=bluetooth.requestDevice({filters:[{services:[FTMS_SERVICE]}]});
    if(bluetooth.getAvailability&&!(await bluetooth.getAvailability())){
      request.catch(()=>{});
      throw new Error("This browser can’t reach a Bluetooth adapter. Check that Bluetooth is on and that the browser is allowed under System Settings → Privacy & Security → Bluetooth.");
    }
    const dev=await request;
    if(device)device.removeEventListener("gattserverdisconnected",onDisconnected);
    device=dev;manual=false;attempt=0;
    device.addEventListener("gattserverdisconnected",onDisconnected);
    await setup();
  };

  C.disconnect=()=>{
    manual=true;
    timers.clearTimeout(retryTimer);retryTimer=null;
    teardown();
    if(device&&device.gatt.connected)device.gatt.disconnect();
    onState({state:"disconnected"});
  };

  return C;
}
