import {createSensor,SENSOR_BACKOFF_MS} from "../ble/sensor.js";

export const HR_SERVICE=0x180d,HR_MEASUREMENT=0x2a37;
export const HRM_BACKOFF_MS=SENSOR_BACKOFF_MS;

// Heart Rate Measurement (0x2A37): flags, then the rate (8 or 16 bit), energy expended, RR intervals in 1/1024 s.
export function parseHeartRate(dv){
  const f=dv.getUint8(0);let o=1;
  const heartRate=f&0x01?dv.getUint16(o,true):dv.getUint8(o);o+=f&0x01?2:1;
  const out={heartRate};
  if(f&0x04)out.contact=!!(f&0x02);
  if(f&0x08)o+=2;
  if(f&0x10){out.rr=[];for(;o+1<dv.byteLength;o+=2)out.rr.push(dv.getUint16(o,true)/1024);}
  return out;
}

export const createHrm=opts=>createSensor({...opts,service:HR_SERVICE,characteristic:HR_MEASUREMENT,parse:parseHeartRate,
  unavailable:"Web Bluetooth isn’t available in this browser or frame. Open the page directly in Chrome or Edge to pair a heart rate monitor."});
