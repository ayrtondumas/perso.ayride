import {createSensor} from "../ble/sensor.js";

export const CP_SERVICE=0x1818,CP_MEASUREMENT=0x2a63;
export const CADENCE_STALE_MS=2500;

// Cycling Power Measurement (0x2A63): flags, instantaneous power, then optional fields in flag order up to the crank
// revolution data (cumulative revolutions, last crank event time in 1/1024 s, both 16 bit and wrapping).
export function parsePowerMeasurement(dv){
  const f=dv.getUint16(0,true),out={power:dv.getInt16(2,true)};let o=4;
  if(f&0x01)o+=1;
  if(f&0x04)o+=2;
  if(f&0x10)o+=6;
  if(f&0x20){out.crankRevs=dv.getUint16(o,true);out.crankTime=dv.getUint16(o+2,true);}
  return out;
}

// Cadence from successive crank events: revolutions over event time. No new revolution for CADENCE_STALE_MS = 0 rpm;
// a gap longer than that (pedals asleep, reconnect) starts over instead of averaging across it.
export function createCadence({staleMs=CADENCE_STALE_MS}={}){
  let last=null,lastAt=-Infinity,rpm=0;
  return{
    step({crankRevs,crankTime},nowMs){
      if(crankRevs==null)return undefined;
      const revs=last?(crankRevs-last.crankRevs)&0xffff:0,sec=last?((crankTime-last.crankTime)&0xffff)/1024:0;
      if(!last||nowMs-lastAt>staleMs&&revs>0){rpm=0;last={crankRevs,crankTime};lastAt=nowMs;return rpm;}
      if(revs>0&&sec>0){rpm=revs/sec*60;last={crankRevs,crankTime};lastAt=nowMs;}
      else if(nowMs-lastAt>staleMs)rpm=0;
      return rpm;
    }
  };
}

export function createPedals({now=()=>performance.now(),...opts}){
  const cadence=createCadence();
  return createSensor({...opts,service:CP_SERVICE,characteristic:CP_MEASUREMENT,
    parse:dv=>{const m=parsePowerMeasurement(dv);return{power:m.power,cadence:cadence.step(m,now())};},
    unavailable:"Web Bluetooth isn’t available in this browser or frame. Open the page directly in Chrome or Edge to pair power pedals."});
}
