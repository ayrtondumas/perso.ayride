// Indoor Bike Data (0x2AD2). Bit 0 is "More Data": when clear, instantaneous speed is present.
export function parseBikeData(dv){
  const f=dv.getUint16(0,true);let o=2;const out={};
  if(!(f&0x0001)){out.speed=dv.getUint16(o,true)*0.01;o+=2;}
  if(f&0x0002)o+=2;
  if(f&0x0004){out.cadence=dv.getUint16(o,true)*0.5;o+=2;}
  if(f&0x0008)o+=2;
  if(f&0x0010){out.distance=dv.getUint16(o,true)|(dv.getUint8(o+2)<<16);o+=3;}
  if(f&0x0020)o+=2;
  if(f&0x0040){out.power=dv.getInt16(o,true);o+=2;}
  if(f&0x0080)o+=2;
  if(f&0x0100)o+=5;
  if(f&0x0200){out.heartRate=dv.getUint8(o);o+=1;}
  return out;
}

export function parseControlResponse(dv){
  if(dv.byteLength<3||dv.getUint8(0)!==0x80)return null;
  return{opcode:dv.getUint8(1),result:dv.getUint8(2)};
}

export const STATUS={RESET:0x01,STOPPED:0x02,SAFETY_STOP:0x03,STARTED:0x04,TARGET_POWER:0x08,SIM_PARAMS:0x12,CONTROL_LOST:0xff};

export function parseStatus(dv){
  const code=dv.getUint8(0),out={code};
  if(code===STATUS.STOPPED&&dv.byteLength>1)out.paused=dv.getUint8(1)===0x02;
  if(code===STATUS.TARGET_POWER&&dv.byteLength>=3)out.power=dv.getInt16(1,true);
  if(code===STATUS.SIM_PARAMS&&dv.byteLength>=7)out.gradePct=dv.getInt16(3,true)/100;
  return out;
}

export function parseFeatures(dv){
  const target=dv.byteLength>=8?dv.getUint32(4,true):0;
  return{power:!!(target&(1<<3)),sim:!!(target&(1<<13)),target};
}

export function parsePowerRange(dv){
  return{min:dv.getInt16(0,true),max:dv.getInt16(2,true),step:dv.getUint16(4,true)};
}
