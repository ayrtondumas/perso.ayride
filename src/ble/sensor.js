export const SENSOR_BACKOFF_MS=[1000,2000,4000,8000,15000];

// A Bluetooth sensor that notifies one characteristic (heart rate strap, power pedals): paired by its service,
// readings parsed and forwarded, reconnected with backoff when it drops out.
export function createSensor({bluetooth,service,characteristic,parse,unavailable,onData=()=>{},onState=()=>{},timers=globalThis,backoff=SENSOR_BACKOFF_MS}){
  let device=null,char=null,manual=false,attempt=0,retryTimer=null,connecting=false;
  const onValue=e=>onData(parse(e.target.value));
  const S={get device(){return device;},get connected(){return !!char;}};

  function teardown(){
    if(char)char.removeEventListener("characteristicvaluechanged",onValue);
    char=null;
  }

  async function setup(){
    connecting=true;
    try{
      teardown();
      const server=await device.gatt.connect();
      const c=await(await server.getPrimaryService(service)).getCharacteristic(characteristic);
      c.addEventListener("characteristicvaluechanged",onValue);
      await c.startNotifications();
      char=c;attempt=0;
      onState({state:"connected",name:device.name});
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

  S.connect=async()=>{
    if(!bluetooth)throw new Error(unavailable);
    const dev=await bluetooth.requestDevice({filters:[{services:[service]}]});
    if(device)device.removeEventListener("gattserverdisconnected",onDisconnected);
    device=dev;manual=false;attempt=0;
    device.addEventListener("gattserverdisconnected",onDisconnected);
    await setup();
  };

  S.disconnect=()=>{
    manual=true;
    timers.clearTimeout(retryTimer);retryTimer=null;
    teardown();
    if(device&&device.gatt.connected)device.gatt.disconnect();
    onState({state:"disconnected"});
  };

  return S;
}
