import {clamp} from "../state.js";

export const OP={REQUEST_CONTROL:0x00,RESET:0x01,SET_TARGET_POWER:0x05,START:0x07,STOP:0x08,SET_SIM:0x11,RESPONSE:0x80};
export const RESULT={SUCCESS:0x01,NOT_SUPPORTED:0x02,INVALID:0x03,FAILED:0x04,NOT_PERMITTED:0x05};

const s16=v=>clamp(Math.round(v),-32768,32767);
const u8=v=>clamp(Math.round(v),0,255);

export const requestControl=()=>new Uint8Array([OP.REQUEST_CONTROL]);
export const reset=()=>new Uint8Array([OP.RESET]);
export const start=()=>new Uint8Array([OP.START]);
export const stop=()=>new Uint8Array([OP.STOP,0x01]);
export const pause=()=>new Uint8Array([OP.STOP,0x02]);

export function setTargetPower(watts){
  const b=new Uint8Array(3),dv=new DataView(b.buffer);
  b[0]=OP.SET_TARGET_POWER;dv.setInt16(1,s16(watts),true);
  return b;
}

export function setSim({windMps=0,gradePct=0,crr=0.004,cw=0.51}={}){
  const b=new Uint8Array(7),dv=new DataView(b.buffer);
  b[0]=OP.SET_SIM;
  dv.setInt16(1,s16(windMps*1000),true);
  dv.setInt16(3,s16(gradePct*100),true);
  b[5]=u8(crr*10000);b[6]=u8(cw*100);
  return b;
}
