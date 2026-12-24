import {parseControlResponse} from "../src/ftms/parse.js";

export const dv=bytes=>new DataView(new Uint8Array(bytes).buffer);
export const flush=()=>new Promise(r=>setImmediate(r));

export function fakeTimers(){
  let now=0,id=0;const pending=new Map();
  return{
    setTimeout(fn,ms){pending.set(++id,{fn,at:now+ms});return id;},
    clearTimeout(i){pending.delete(i);},
    get pendingDelays(){return [...pending.values()].map(p=>p.at-now);},
    async advance(ms){
      const target=now+ms;
      for(;;){
        const next=[...pending.entries()].filter(([,p])=>p.at<=target).sort((a,b)=>a[1].at-b[1].at)[0];
        if(!next)break;
        pending.delete(next[0]);now=next[1].at;next[1].fn();await flush();
      }
      now=target;
    }
  };
}

export class FakeCharacteristic{
  constructor({value=null,auto=null}={}){
    this.value=value;this.auto=auto;this.writes=[];this.log=[];this.listeners=new Set();this.notifying=false;
  }
  addEventListener(t,fn){this.listeners.add(fn);}
  removeEventListener(t,fn){this.listeners.delete(fn);}
  async startNotifications(){this.notifying=true;this.log.push("notify");}
  async readValue(){return this.value;}
  async writeValueWithResponse(bytes){
    this.writes.push([...bytes]);this.log.push("write:"+bytes[0]);
    if(this.auto){const r=this.auto(bytes);if(r!=null)queueMicrotask(()=>this.emit([0x80,bytes[0],r]));}
  }
  emit(bytes){const value=dv(bytes);this.listeners.forEach(fn=>fn({target:{value}}));}
  respond(result=1){
    const last=this.writes[this.writes.length-1];
    this.emit([0x80,last[0],result]);
  }
  static parse(bytes){return parseControlResponse(dv(bytes));}
}

export function fakeDevice({chars,failConnects=0,name="KICKR"}){
  const listeners=new Set();
  const svc={async getCharacteristic(uuid){if(!chars[uuid])throw new Error("NotFound");return chars[uuid];}};
  const device={
    name,connectCalls:0,
    gatt:{
      connected:false,
      async connect(){
        device.connectCalls++;
        if(failConnects>0){failConnects--;throw new Error("NetworkError");}
        device.gatt.connected=true;
        return{getPrimaryService:async()=>svc};
      },
      disconnect(){device.gatt.connected=false;listeners.forEach(fn=>fn());}
    },
    addEventListener(t,fn){listeners.add(fn);},
    removeEventListener(t,fn){listeners.delete(fn);},
    drop(){device.gatt.connected=false;listeners.forEach(fn=>fn());},
    failNext(n){failConnects=n;}
  };
  return device;
}
