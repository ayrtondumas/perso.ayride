import * as cmd from "./commands.js";
import {OP,RESULT} from "./commands.js";
import {parseControlResponse,parseStatus,STATUS} from "./parse.js";
import {controlFor} from "../workout/blocks.js";
import {clamp} from "../state.js";

const MAX_CONTROL_RETRIES=3;

// One command in flight at a time, each settled by its control-point indication or a timeout.
// Target writes (ERG/SIM) are coalesced: only the latest one waits in `pendingTarget`.
export function createController({timers=globalThis,timeoutMs=3000,onEvent=()=>{}}={}){
  let cp=null,queue=[],pendingTarget=null,inFlight=null,desired=null,controlFailures=0;

  const job=(bytes,isTarget=false,retries=0)=>{
    let resolve;const done=new Promise(r=>{resolve=r;});
    return{bytes,opcode:bytes[0],isTarget,retries,resolve,done};
  };
  const write=bytes=>cp.writeValueWithResponse?cp.writeValueWithResponse(bytes):cp.writeValue(bytes);
  const onValue=e=>{
    const r=parseControlResponse(e.target.value);
    if(r&&inFlight&&r.opcode===inFlight.opcode)settle(r.result);
  };

  function reacquire(){
    if(queue.some(j=>j.opcode===OP.REQUEST_CONTROL))return;
    queue.push(job(cmd.requestControl()),job(cmd.start()));
    if(desired&&!pendingTarget)pendingTarget=job(desired,true);
  }

  function settle(result){
    const j=inFlight;inFlight=null;timers.clearTimeout(j.timer);
    if(result===RESULT.SUCCESS){if(j.opcode===OP.REQUEST_CONTROL)controlFailures=0;}
    else if(j.opcode===OP.REQUEST_CONTROL){
      queue=queue.filter(q=>q.opcode!==OP.START||(q.resolve(null),false));
      if(++controlFailures<MAX_CONTROL_RETRIES)reacquire();
      else onEvent({type:"control-denied"});
    }
    else if(result===RESULT.NOT_PERMITTED)reacquire();
    else{
      onEvent({type:result==null?"timeout":"rejected",opcode:j.opcode,result});
      if(result==null&&j.isTarget&&!pendingTarget&&j.retries<1)pendingTarget=job(j.bytes,true,j.retries+1);
    }
    j.resolve(result);
    pump();
  }

  function pump(){
    if(inFlight||!cp)return;
    let j=queue.shift();
    if(!j&&pendingTarget){j=pendingTarget;pendingTarget=null;}
    if(!j)return;
    inFlight=j;
    j.timer=timers.setTimeout(()=>{if(inFlight===j)settle(null);},timeoutMs);
    Promise.resolve().then(()=>write(j.bytes)).catch(()=>{if(inFlight===j)settle(RESULT.FAILED);});
  }

  function target(bytes){
    desired=bytes;
    if(pendingTarget)pendingTarget.resolve(null);
    pendingTarget=job(bytes,true);
    const p=pendingTarget.done;
    pump();
    return p;
  }

  const C={
    async attach(characteristic){
      C.detach();
      cp=characteristic;
      cp.addEventListener("characteristicvaluechanged",onValue);
      await cp.startNotifications();
      controlFailures=0;
      const ctl=job(cmd.requestControl()),go=job(cmd.start());
      queue.push(ctl,go);
      if(desired)pendingTarget=job(desired,true);
      pump();
      return Promise.all([ctl.done,go.done]);
    },
    detach(){
      if(cp)cp.removeEventListener("characteristicvaluechanged",onValue);
      cp=null;
      if(inFlight){timers.clearTimeout(inFlight.timer);inFlight.resolve(null);inFlight=null;}
      queue.forEach(j=>j.resolve(null));queue=[];
      if(pendingTarget){pendingTarget.resolve(null);pendingTarget=null;}
    },
    setTargetPower:w=>target(cmd.setTargetPower(w)),
    setSim:gradePct=>target(cmd.setSim({gradePct})),
    stop(){const j=job(cmd.stop());queue.push(j);desired=null;pump();return j.done;},
    onStatus(dv){
      const s=parseStatus(dv);
      if(s.code===STATUS.CONTROL_LOST||s.code===STATUS.RESET){reacquire();pump();}
      onEvent({type:"status",...s});
      return s;
    },
    get attached(){return !!cp;},
    get desired(){return desired;}
  };
  return C;
}

export const SWELL_GRADE_GAIN=30;
export const swellGrade=slope=>clamp(slope*SWELL_GRADE_GAIN,-2,2);

const ERG_RESEND_MS=5000,SIM_RESEND_MS=1000;
export const ERG_RAMP={from:0.5,ms:15000,resendMs:1000};

// ERG holds the middle of the band; in "mixed" mode Zone 2 rides the swell in SIM instead. SIM sends `difficulty` × the
// grade (trainer difficulty): the trainer's light flywheel stalls in each stroke's dead spot on a full-strength climb.
// After `rampUp` (pedalling again after a stop) the ERG target climbs from half the band to all of it over ERG_RAMP.ms.
export function createPolicy({controller,features=()=>({power:true,sim:true}),preference=()=>"erg",difficulty=()=>1,now=()=>performance.now(),onEvent=()=>{}}){
  let mode=null,lastSent=null,lastAt=-Infinity,blockKey=null,rampAt=null;
  const warned=new Set();
  const warn=k=>{if(!warned.has(k)){warned.add(k);onEvent({type:"unsupported",mode:k});}};
  return{
    update({block,blockIndex,lo,hi,gradePct,gradeLimit=2}){
      if(!controller.attached)return null;
      const f=features();
      let want=controlFor(block,preference());
      if(want==="erg"&&!f.power){warn("erg");want=f.sim?"sim":null;}
      if(want==="sim"&&!f.sim){warn("sim");want=null;}
      const t=now(),fresh=want!==mode||blockIndex!==blockKey;
      mode=want;blockKey=blockIndex;
      if(want==="erg"){
        const ramp=rampAt==null?1:Math.min(1,(t-rampAt)/ERG_RAMP.ms);
        const w=Math.round((lo+hi)/2*(ERG_RAMP.from+(1-ERG_RAMP.from)*ramp));
        const every=rampAt==null?ERG_RESEND_MS:ERG_RAMP.resendMs;
        if(fresh||(t-lastAt>=every&&Math.abs(w-lastSent)>=2)){controller.setTargetPower(w);lastSent=w;lastAt=t;}
        if(ramp>=1&&Math.abs(w-lastSent)<2)rampAt=null;
      }else if(want==="sim"){
        const g=Math.round(clamp(gradePct,-gradeLimit,gradeLimit)*difficulty()*100)/100;
        if(fresh||(t-lastAt>=SIM_RESEND_MS&&Math.abs(g-lastSent)>=0.1)){controller.setSim(g);lastSent=g;lastAt=t;}
      }
      return mode;
    },
    reset(){mode=null;lastSent=null;lastAt=-Infinity;blockKey=null;},
    rampUp(){this.reset();rampAt=now();},
    get mode(){return mode;},
    get target(){return mode==="erg"?lastSent:null;}
  };
}
