import * as THREE from "three";
import "./style.css";
import {clamp,lerp,damp,fmtTime} from "./state.js";
import {CONTROL_PREFS} from "./workout/blocks.js";
import {createEngine} from "./workout/engine.js";
import {createLibrary} from "./workout/library.js";
import {createController,createPolicy,swellGrade} from "./ftms/controller.js";
import {createConnection} from "./ftms/connection.js";
import {createHrm} from "./hrm/hrm.js";
import {createPedals} from "./pedals/pedals.js";
import {createStrava,STRAVA_CHANNEL} from "./strava/strava.js";
import {createRecorder} from "./record/recorder.js";
import {speedFromPower,acceleration} from "./ride/physics.js";
import {createAutoPause,isPedalling} from "./ride/autopause.js";
import {createRideClock,createTicker} from "./ride/clock.js";
import {encodeActivity} from "./record/fit.js";
import {encodeTcx} from "./record/tcx.js";
import {rideStats} from "./record/stats.js";
import {createAlbum} from "./record/photos.js";
import {createHud} from "./hud/hud.js";
import {createMenu} from "./ui/menu.js";
import {createModals,renderDevices,createSaveScreen} from "./ui/modals.js";
import {createBuilder} from "./ui/builder.js";
import {M_PER_DEG_LAT,M_PER_DEG_LON} from "./bake/terrain.js";
import {polylineLength} from "./bake/gpx.js";
import {STYLES} from "./scene/style-presets.js";
import {createSky,createMood,stepMood,PAL,dayPalette,sunElevation} from "./scene/sky.js";
import {createWaves} from "./scene/water/waves.js";
import {createWater} from "./scene/water/water.js";
import {loadRegion,createTerrain,TUNNELS,MAX_TUNNEL} from "./scene/terrain.js";
import {createBoat} from "./scene/boat/index.js";
import {createEffects} from "./scene/effects.js";
import {createWakeMap,emitWake} from "./scene/wake-map.js";
import {createWorld} from "./scene/world.js";
import {createRoute,createOpenRoute,planVoyage,powerFactor,meanFactor,speedLimits,routePosition,attitudeAt,REF_POWER} from "./scene/route.js";
import {createBuildings} from "./scene/buildings.js";
import {createTrees,mergeTrees} from "./scene/trees.js";
import {sampleProfile,reverseProfile,findClimbs,climbStatus} from "./ride/climbs.js";
import {createCourseMap} from "./hud/course-map.js";
import {createPerf,createGpuTimer,createStopwatch} from "./hud/perf.js";
import {RIDER_BODIES,lookFor} from "./scene/boat/rider-model.js";
import {drawHud} from "./record/hud-shot.js";
import {createRoad,layRoute} from "./scene/road.js";
import {createStructures,createDams} from "./scene/structures.js";
import {decodeDams} from "./bake/dams.js";
import {decodeStreets,TUNNEL} from "./bake/streets.js";
import {segmentIndex} from "./bake/gpx.js";
import {SEA_LEVEL} from "./bake/coast.js";
import {createStreets} from "./scene/streets.js";
import {decodeRails} from "./bake/rails.js";
import {createRails} from "./scene/rails.js";
import {createDetailTerrain} from "./scene/detail-terrain.js";
import {createBuildings3d,facadeStyle} from "./scene/buildings3d.js";
import {decodeBuildings3d} from "./scene/buildings3d-format.js";
import {builtGround} from "./scene/built-ground.js";
import {createVines} from "./scene/vines.js";
import {createPost} from "./scene/post.js";
import {createFarForest} from "./scene/far-forest.js";
import {createHorizon,horizonSampler} from "./scene/horizon.js";
import {installSnow,SNOW,keepSnowOff,createSnowfall} from "./scene/snow.js";
import {createLakes,lakeTest,lakeLevelAt,prepareLakes,sinkUnderLakes,surveyedLevel,lakeGroups,lakeShoreGrid,decodeLakes,SHORE_DROP,SHORE_PAD} from "./scene/lakes.js";
import {DETAIL_DEFAULTS} from "./bake/swiss-stages.js";
import {loadCourse,availableCourses,importGpx,isCourse,courseSummary} from "./course/index.js";
import {asset} from "./asset.js";

const WINTER_DECLINATION=-20,SNOW_WIND=[1.2,0.7],FLAKE_LIGHT=0.6,FLAKE_SUN=0.4,FLOAT=0.02,KNOT=0.514444,NM=1852,OPEN_SEA="open-sea",BRAKE=3,ROUTE_SAMPLES=4,SUN_FOLLOW=0.05,LAKE_SWELL=0.45,LAKE_AREA=50000,LAKE_REACH=6000;
// Road courses are lit a little less than the Léman: the aerial photos already carry their own sunlight, and a full
// sky environment makes every material shine.
const GROUND_LIGHT={sun:1.35,hemi:1.5,envIntensity:1.1};
// Winter: a weaker sun and a darker exposure, since the snow throws back most of the light (the user found the
// first winter golden hour too bright).
const WINTER_LIGHT={sun:0.8,hemi:1.1,envIntensity:0.9,exposure:0.88};
const light=k=>STYLES[style][k]*(ground?GROUND_LIGHT[k]:1)*(seasonPref==="winter"?WINTER_LIGHT[k]:1);
const ROAD_AIR={gain:0.8,mie:0.0032};
// The mood a block asks for; road courses ride their golden hour in the road palette.
// With a time of day set, the sky is that hour's on this course (a long summer day); blocks still set wind and swell.
const dayPal={};let dayKey="";
// Winter keeps one low, hazy winter sun whatever the block (its wind and swell still apply); a set hour is that hour on
// a winter day.
const winterPal={};
const palette=kind=>{
  const p=PAL[kind]??PAL.z2,winter=seasonPref==="winter";
  if(hourPref==null){
    if(!winter)return ground&&p===PAL.z2?PAL.road:p;
    return Object.assign(winterPal,PAL.winter,{amp:p.amp,wind:p.wind});
  }
  const key=kind+"|"+hourPref+"|"+regionId+"|"+seasonPref;
  if(key!==dayKey){
    dayKey=key;
    const [lat,lon]=region?.meta.center??[46.43,6.715];
    Object.assign(dayPalette(sunElevation(hourPref,lat,lon,winter?WINTER_DECLINATION:undefined),dayPal),{amp:p.amp,wind:p.wind,clouds:winter?PAL.winter.clouds:p.clouds});
  }
  return dayPal;
};

const store={
  get(k,d=null){try{return localStorage.getItem(k)??d;}catch{return d;}},
  set(k,v){try{localStorage.setItem(k,v);}catch{}}
};
const pick=(v,list,d)=>list.includes(v)?v:d;
const strava=createStrava({store});

const hud=createHud(),$=hud.$;
const params=new URLSearchParams(location.search);
// Any ride parameter in the URL skips the menu and rides straight away (headless checks, bookmarks).
const direct=["region","workout","at","warm","seek","debug"].some(k=>params.has(k));
let camMode=pick(params.get("cam")||store.get("windward.cam"),["chase","drone","side","top"],"chase");
const style="realistic";
let controlPref=pick(store.get("windward.control"),CONTROL_PREFS,"erg");
let simScale=pick(+store.get("windward.simScale",0.5),[1,0.75,0.5,0.25],0.5);
const hourOf=v=>v==null||v===""||!Number.isFinite(+v)?null:clamp(+v,6,21);
let hourPref=hourOf(params.get("hour")??store.get("windward.hour"));
let seasonPref=pick(params.get("season")??store.get("windward.season"),["summer","winter"],"summer");
let routeEndPref="uturn",photoPref=pick(store.get("windward.photos"),["auto","manual"],"auto");

const DIFFICULTY_STEP=5,DIFFICULTY_MAX=100;
const S={arrived:false,power:0,trainerW:null,trainer:{},manual:0,dist:0,scaleTouched:false,fishBite:0,connected:false,riding:false,paused:false,held:false,trainerAt:0};
const library=createLibrary({store,parser:new DOMParser()});
let workout=library.get("z2");
const engine=createEngine(workout.blocks,clamp(+store.get("windward.ftp",250)||250,80,600),{open:true});
engine.scale=1;
const recorder=createRecorder(),album=createAlbum(),auto=createAutoPause();
const dev={trainer:{state:"disconnected"},hrm:{state:"disconnected"},pedals:{state:"disconnected"},bpm:null,bpmAt:0,rpm:null,pedalW:null,pedalAt:0};
const heartRate=()=>dev.bpm&&performance.now()-dev.bpmAt<5000?dev.bpm:S.trainer.heartRate;
// Power pedals measure cadence at the crank; the trainer's own figure is often an estimate from its flywheel.
const pedalsFresh=()=>dev.pedals.state==="connected"&&performance.now()-dev.pedalAt<3000;
const cadenceNow=()=>pedalsFresh()&&dev.rpm!=null?dev.rpm:S.trainer.cadence;
const setScreen=s=>{document.body.dataset.screen=s;};

/* ---------- renderer ---------- */
const app=$("app"),canvas=$("c");
installSnow();
const renderer=new THREE.WebGLRenderer({canvas,antialias:true,logarithmicDepthBuffer:true});
// `resScale` (Settings › Resolution) scales the drawn pixels on each axis; the canvas is stretched back to full size.
let resScale=pick(+store.get("windward.res",1),[1,0.75,0.5],1);
const pixelRatio=()=>Math.min(window.devicePixelRatio||1,2)*resScale;
renderer.setPixelRatio(pixelRatio());
renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFShadowMap;
const scene=new THREE.Scene();
const camera=new THREE.PerspectiveCamera(55,1,0.3,80000);
scene.fog=new THREE.Fog(0xffc98a,1500,26000);
const snowfall=createSnowfall();scene.add(snowfall.group);
const flakeLight=new THREE.Color(),flakeSun=new THREE.Color(),drawSize=new THREE.Vector2();
const setSeason=s=>{
  seasonPref=s;SNOW[0]=s==="winter"?1:0;dayKey="";
  scene.environmentIntensity=light("envIntensity");hemi.intensity=light("hemi");sun.intensity=light("sun");
};
SNOW[0]=seasonPref==="winter"?1:0;

const post=createPost(renderer);
let lookPref=pick(store.get("windward.look"),["windward","natural"],"windward");
post.enabled=lookPref==="windward";

function resize(){
  const w=app.clientWidth,h=app.clientHeight;
  renderer.setSize(w,h,false);
  const dpr=renderer.getPixelRatio();post.setSize(Math.round(w*dpr),Math.round(h*dpr));
  camera.aspect=w/h;camera.fov=w/h<0.9?72:55;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(app);

const hemi=new THREE.HemisphereLight(0xbfd8ff,0x20404f,1);scene.add(hemi);
const sun=new THREE.DirectionalLight(0xffd89a,3);
scene.add(sun,sun.target);
// The pedalo only needs its own shadow. On the road the box covers the street ahead: `across` m either side of a
// point `ahead` of the rider, `up` m in light space (a low sun stretches that ~12× along the ground), casters up to
// `dist` m towards the sun.
const SHADOW_WATER={map:[2048,2048],box:[9,9],dist:60,far:140,bias:-0.0004,normalBias:0.02};
const SHADOW_ROAD={map:[4096,2048],box:[90,45],ahead:70,dist:500,far:1000,bias:-0.00005,normalBias:0.04};
let shadowBox=SHADOW_WATER;
function setShadowBox(o){
  shadowBox=o;
  sun.shadow.map?.dispose();sun.shadow.map=null;
  sun.shadow.mapSize.set(...o.map);sun.shadow.bias=o.bias;sun.shadow.normalBias=o.normalBias;
  Object.assign(sun.shadow.camera,{left:-o.box[0],right:o.box[0],top:o.box[1],bottom:-o.box[1],near:1,far:o.far});
  sun.shadow.camera.updateProjectionMatrix();
}
setShadowBox(SHADOW_WATER);

/* ---------- trainer ---------- */
const controller=createController({onEvent:e=>{
  if(e.type==="control-denied")hud.toast("The trainer refused control. Riding without resistance targets.","var(--hot)");
  else if(e.type==="timeout"||e.type==="rejected")console.warn("FTMS command",e);
  else if(e.type==="status")console.debug("FTMS status",e);
}});
const conn=createConnection({
  bluetooth:navigator.bluetooth,controller,
  onData:d=>{Object.assign(S.trainer,d);S.trainerAt=performance.now();if(d.power!=null)S.trainerW=Math.max(0,d.power);},
  onState:s=>{
    if(s.state==="connected"){
      S.connected=true;policy.reset();
      const f=s.features,ctl=f.power||f.sim;
      dev.trainer={state:"connected",name:s.name||"Trainer",detail:ctl?[f.power&&"ERG",f.sim&&"SIM"].filter(Boolean).join(" + "):"read-only"};
      if(S.riding)hud.toast(ctl?"Trainer connected. Resistance follows the workout.":"Trainer connected (read-only, no resistance control).","var(--z2)");
    }else{
      S.connected=false;S.trainerW=null;S.trainer={};hud.trainer("");
      dev.trainer={state:s.state};
      if(s.state==="reconnecting"&&s.attempt===1&&S.riding)hud.toast("Trainer dropped out. Reconnecting…","var(--hot)");
    }
    showDevices();
  }
});
const hrm=createHrm({
  bluetooth:navigator.bluetooth,
  onData:d=>{if(d.heartRate>0){dev.bpm=d.heartRate;dev.bpmAt=performance.now();}},
  onState:s=>{
    dev.hrm=s.state==="connected"?{state:"connected",name:s.name||"Heart rate"}:{state:s.state};
    if(s.state!=="connected")dev.bpm=null;
    if(S.riding&&s.state==="reconnecting"&&s.attempt===1)hud.toast("Heart rate monitor dropped out. Reconnecting…","var(--hot)");
    showDevices();
  }
});
const pedals=createPedals({
  bluetooth:navigator.bluetooth,
  onData:d=>{dev.pedalW=d.power;if(d.cadence!==undefined)dev.rpm=d.cadence;dev.pedalAt=performance.now();},
  onState:s=>{
    dev.pedals=s.state==="connected"?{state:"connected",name:s.name||"Power pedals"}:{state:s.state};
    if(s.state!=="connected"){dev.rpm=dev.pedalW=null;}
    if(S.riding&&s.state==="reconnecting"&&s.attempt===1)hud.toast("Power pedals dropped out. Reconnecting…","var(--hot)");
    showDevices();
  }
});
const policy=createPolicy({
  controller,features:()=>conn.features,preference:()=>controlPref,difficulty:()=>simScale,
  onEvent:e=>hud.toast(e.mode==="erg"?"This trainer can’t hold a target power. Using SIM instead.":"This trainer doesn’t support simulation mode.","var(--hot)")
});

/* ---------- world ---------- */
let lakeWater=[],activeLake=null,lakeTick=0,structures=null,lineCum=null,tunnelTick=0,tunnelDim=0,regionId=null,worldReady=false,worldGen=0;
let region=null,terrain=null,detailTerrain=null,road=null,streets=null,rails=null,trees=null,vines=null,farForest=null,lakes=null,dams=null,unreflected=[],surfaceAt=null,course=false,ground=false,limits=null,groundOffset=0,gradeRoute=null,climbs=null,waves,water,route,voyage,mood,sky,boat,effects,world,frame;
// What the course parts loaded so far brought (see addPart), and the sections baked while riding waiting to join.
let buildings=null,vhmReach=0,detailSets=[],rawLakes=[],lakeList=[],coverCell=2,wholeBuilt=null,surveys=new Map(),streetList=[],railList={tracks:[],platforms:[]},laid=null,onLine=null;
let roadDirty=false,relayAt=0,focusTick=0,partQueue=[],globalQueue=[],joinSteps=[];
// The road is laid again at most this often (s) while sections come in.
const RELAY_EVERY=6;
// Detail tiles sunk again per frame under a lake that came in.
const LAKE_TILES=12;
const wake=createWakeMap();
let debugCam=null,rt=0,last=performance.now(),hudTick=0,policyTick=0,gradePct=0,cadence=0,trainerText="",boatV=0,speedKmh=0,rideT=0,snap=null;
const ride={win:[],lapSum:0,lapT:0,sum:0,t:0,dist:0};
const resetRide=()=>Object.assign(ride,{win:[],lapSum:0,lapT:0,sum:0,t:0,dist:0});

// Instances of one scene layer (one per course part), drawn and updated together.
function createLayer(){
  const group=new THREE.Group(),items=[];
  return{group,items,add(x){if(x){items.push(x);group.add(x.group);}return x;},each(fn){items.forEach(fn);}};
}

// Where the ride starts on the route (m): ?at= in km, else the start.
const startAt=()=>Math.max(0,(+params.get("at")||0)*1000);

async function buildWorld(id){
  const gen=++worldGen,sw=createStopwatch();
  hud.loading(true,isCourse(id)?"Loading the course…":"Loading the water…");
  if(isCourse(id)){
    try{region=await loadCourse(id,{parser:new DOMParser(),at:startAt(),onProgress:p=>{hud.loading(true,p.text);if(p.warning)console.warn(p.text);}});}
    catch(err){hud.message("Couldn’t build that course: "+err.message+" Sailing the open sea instead.");}
  }else if(id!==OPEN_SEA){
    try{region=await loadRegion(id);}
    catch(err){hud.toast(err.message+" Sailing the open sea instead.","var(--hot)");}
  }
  sw.lap(region?.meta.ground?"bake + read files":"read files");
  // `course`: a baked GPX course's scenery; `ground`: ridden by bike on its road (a water course is ridden by pedalo).
  course=!!region?.meta.ground;ground=course&&!region.meta.water;
  setShadowBox(course?{...SHADOW_ROAD}:SHADOW_WATER);
  hud.loading(true,course?"Building the course…":"Loading the water…");
  waves=createWaves(region?.meta.windDir);
  [buildings,trees,vines,streets,rails,dams]=[0,0,0,0,0,0].map(()=>createLayer());
  [buildings,trees,vines,streets,rails,dams].forEach(l=>scene.add(l.group));
  if(region){
    const datum=region.meta.waterLevel,parts=region.parts??[];
    const t=region.meta.treesVhm;
    vhmReach=t?.available?t.corridor??0:0;
    detailSets=parts.map(p=>p.detail).filter(Boolean);
    rawLakes=parts.flatMap(p=>p.lakes?decodeLakes(p.lakes):[]);
    lakeList=rawLakes.length?prepareLakes(rawLakes,{surveyed,route:lakeRoute()}):[];
    if(lakeList.length){
      const {width:w,height:h,metersPerPixel:cell,extent}=region.meta;
      sinkUnderLakes(region.heights,{w,h,cell,origin:[-extent[0]/2,-extent[1]/2]},lakeList,{datum});
    }
    sw.lap("sink lakes");
    const far=region.horizon&&horizonSampler(region.horizon);
    terrain=createTerrain(region,{stylized:STYLES[style].stylized,dense:course?[20,20]:undefined,beyond:far&&((x,z)=>far(x,z)-600)});scene.add(terrain.mesh);
    sw.lap("terrain");
    if(region.horizon)scene.add(createHorizon(region.horizon,{inner:region.meta.extent.map(v=>v/2),haze:scene.fog.color,waterLevel:region.meta.waterLevel}).mesh);
    sw.lap("horizon");
    const first=detailSets[0];
    if(course||first){
      detailTerrain=createDetailTerrain({size:first?.size??DETAIL_DEFAULTS.size,cell:first?.cell??DETAIL_DEFAULTS.cell,route:ground?region.meta.route:null,waterLevel:datum,base:terrain,
        fallbackImagery:region.imagery,extent:region.meta.extent,
        onImagery:(image,rect)=>{if(gen!==worldGen)return;road?.tint(image,rect);streets?.each(s=>s.tint(image,rect));}});
      detailTerrain.setLakes(lakeList);
      scene.add(detailTerrain.group);
    }
    surfaceAt=(x,z)=>detailTerrain?.surfaceAt(x,z)??terrain.surfaceAt(x,z);
    parts.forEach(addGround);
    sw.lap("detail terrain");
    applyLakes();
    sw.lap("lakes");
    parts.forEach(p=>{if(p.mode!=="ground"){addBuilt(p);collectLines(p);}});
  }
  water=createWater({waves,shore:terrain?.shore,wake});scene.add(water.mesh);
  water.mesh.visible=!course;
  if(ground)relayRoad(true);
  else if(course)onLine=segmentIndex(region.meta.route,50);
  if(!ground)route=region?createRoute(region.meta.route,course?ROUTE_SAMPLES:undefined):createOpenRoute();
  sw.lap(ground?"road + structures + climbs":"route");
  if(region){
    (region.parts??[]).filter(p=>p.mode!=="ground").forEach(addThings);
    sw.lap("buildings, trees, streets, rails");
    if(region.dams)dams.add(createDams(decodeDams(region.dams),surfaceAt));
    farForest=makeFarForest(region.canopy);
    sw.lap("dams + far forest");
  }
  if(lakeWater.length){const p=route.at(0);pickLakeWater(p.x,p.z);}
  const h0=route.at(0).heading,sunSide=region?(Math.sin(h0)*0.35-Math.cos(h0)>0?-1:1):1;
  mood=createMood(h0,sunSide);
  sky=createSky(renderer);scene.add(sky.group);
  if(ground)sky.setAir(ROAD_AIR);
  frame=new THREE.Group();frame.rotation.order="YXZ";scene.add(frame);
  boat=createBoat({style});frame.add(boat.root);
  effects=createEffects(frame,waves);
  effects.setFishing(!ground);
  refreshUnreflected();
  world=createWorld({scene,frame,openSea:!region,birds:!ground});
  hud.attribution(region?region.meta.attribution:"");
  applyStyle(style);
  sw.lap("sky, boat, effects");
  await boat.setVariant(ground?"bike":"pedalo");
  sw.lap("rider model");
  groundOffset=-new THREE.Box3().setFromObject(boat.vehicle.group).min.y;
  hud.courseMode(ground,region?.meta.closed);
  setMapCourse();
  boat.setRiderLook(riderLook);
  applyWake();
  setMapOpen(params.get("map")==="1"||store.get("windward.map")==="1");
  regionId=region?region.meta.id:OPEN_SEA;
  worldReady=true;
  hud.loading(false);
  sw.lap("hud");
  loadTimes=sw;
  // The rest of the course is baked while riding: each section joins the world as it comes in.
  const stream=region?.stream;
  if(stream){
    stream.onStatus(showBake);
    stream.listen({part:p=>{if(gen===worldGen)partQueue.push(p);},global:g=>{if(gen===worldGen)globalQueue.push(g);}},
      {sections:(region.parts??[]).filter(p=>p.k!=null).map(p=>({k:p.k,mode:p.mode})),stages:region.globals??[]});
    stream.focus(startAt());
  }
}

// Lakes prepared against the route heights, so the water never covers the road.
function lakeRoute(){
  const prof=ground?region.meta.profile:null,datum=region.meta.waterLevel;
  return prof&&region.meta.route.map(([x,z],i)=>[x,z,prof[i]+datum]);
}
// The level a lidar tile recorded inside a lake (absolute), from every detail tile loaded so far (see surveyedLevel).
// Kept per lake until more tiles come in under it.
function surveyed(lake){
  const tiles=[],grids=[],box=lake.box;let enc=null;
  for(const d of detailSets){
    const N=(Math.round(d.size/d.cell)+1)**2,T=d.size;
    d.tiles.forEach(([i,j],k)=>{
      if((i+1)*T<box[0]||i*T>box[2]||(j+1)*T<box[1]||j*T>box[3])return;
      tiles.push([i,j]);grids.push(d.heights.subarray(k*N,(k+1)*N));enc??=d.encoding;
    });
  }
  if(!tiles.length)return null;
  const known=surveys.get(lake.ring);
  if(known?.tiles===tiles.length)return known.level;
  const h=surveyedLevel(lake.ring,{size:detailSets[0].size,cell:detailSets[0].cell,tiles},k=>grids[k],{decode:enc?v=>v*enc.scale+enc.offset:undefined});
  const level=h==null?null:h+region.meta.waterLevel;
  surveys.set(lake.ring,{tiles:tiles.length,level});
  return level;
}

// The lakes drawn again after the list changed: flat water, terrain hidden under it, the big lakes for the open-water shader.
function applyLakes(){
  const from=lakes;
  if(lakes)scene.remove(lakes.group);
  lakes=null;
  if(activeLake){activeLake=null;water?.setLake(null);if(course&&water)water.mesh.visible=false;}
  if(!lakeList.length){if(from)disposeObject(from.group);lakeWater=[];return;}
  const datum=region.meta.waterLevel;
  lakes=createLakes(lakeList,{datum,surfaceAt,from});scene.add(lakes.group);
  const levelAt=lakeLevelAt(lakeList);
  terrain.hideUnderWater((x,z)=>{const l=levelAt(x,z);return l==null?null:l-datum;});
  lakeWater=course?lakeGroups(lakeList).filter(g=>g.area>LAKE_AREA):[];
  lakeTick=0;
  refreshUnreflected();
}

// New lakes from a section: levels prepared again with the others, the ground sunk under the ones that changed.
function updateLakes(more){
  rawLakes.push(...more);
  const before=new Map(lakeList.map(l=>[l.ring,l.level]));
  lakeList=prepareLakes(rawLakes,{surveyed,route:lakeRoute()});
  const changed=lakeList.filter(l=>before.get(l.ring)!==l.level);
  if(!changed.length)return;
  const {width:w,height:h,metersPerPixel:cell,extent,waterLevel:datum}=region.meta;
  sinkUnderLakes(region.heights,{w,h,cell,origin:[-extent[0]/2,-extent[1]/2]},changed,{datum});
  for(const {box:b} of changed)terrain.refresh([b[0]-SHORE_PAD,b[1]-SHORE_PAD,b[2]+SHORE_PAD,b[3]+SHORE_PAD]);
  const sunk=detailTerrain?.setLakes(lakeList,changed)??[];
  applyLakes();
  // The tiles under them, a few per frame (the next steps of the section joining the world).
  const batches=[];
  for(let i=0;i<sunk.length;i+=LAKE_TILES)batches.push(sunk.slice(i,i+LAKE_TILES));
  joinSteps.unshift(...batches.map(b=>()=>detailTerrain.resettle(b)));
}

// A part's ground: its detail tiles and their land cover.
function addGround(p){
  if(p.detail&&detailTerrain){detailTerrain.addTiles(p.detail);if(!detailSets.includes(p.detail))detailSets.push(p.detail);}
  if(p.cover&&detailTerrain){
    detailTerrain.setCover(p.cover);coverCell=p.cover.cell;
    if(p.k!=null&&wholeBuilt)detailTerrain.addBuilt(wholeBuilt,coverCell,p.cover.tiles);
  }
}

// The ground under a part's buildings paved (see builtGround). A section's buildings stand on its own tiles or
// earlier ones; a whole-course building bake under land cover baked by section is paved on each section's tiles as
// they come (addGround).
function addBuilt(p){
  p.b3d=p.buildings3d&&decodeBuildings3d(p.buildings3d);
  if(p.k==null)wholeBuilt=p.b3d;
  if(p.b3d&&detailTerrain)detailTerrain.addBuilt(p.b3d,coverCell);
}

// A part's streets and railways, which the ridden road is laid along (layRoute).
function collectLines(p){
  if(!course)return;
  p.streetList=p.streets?decodeStreets(p.streets):null;
  p.railList=p.rails?decodeRails(p.rails):null;
  if(p.streetList)streetList.push(...p.streetList);
  if(p.railList){railList.tracks.push(...p.railList.tracks);railList.platforms.push(...p.railList.platforms);}
}

// Distance to the ridden road: stretches ridden on a railway are the track itself, not a road crossing it.
function routeDistance(x,z,max){
  const hit=onLine?.nearest([x,z],max);
  return hit&&!laid?.onRail[hit.seg]?hit.d:Infinity;
}

// A part's things on the ground, one step per layer: buildings, trees, vines, streets, railways.
function thingSteps(p){
  const datum=region.meta.waterLevel,look=facadeStyle(region.meta.center??[46.5]);
  return[
    ()=>{
      vhmReach=Math.max(vhmReach,p.vhmCorridor||0);
      if(p.b3d)buildings.add(createBuildings3d(p.b3d,surfaceAt,{datum}));
      else if(p.buildings)buildings.add(createBuildings(p.buildings,surfaceAt,{datum,style:look}));
    },
    ()=>{
      const treeData=mergeTrees(p.trees,p.treesVhm??(vhmReach?new Float32Array(0):null),region.meta.route,vhmReach,p.plants);
      if(treeData?.length)trees.add(createTrees(treeData,surfaceAt,{datum,style:look,nearSea:seafront(lakeList)}));
      if(p.vines?.length)vines.add(createVines(p.vines,surfaceAt,{stride:p.vineStride}));
    },
    ()=>{
      if(!p.streetList)return;
      const s=streets.add(createStreets(p.streetList.filter(s=>!(s.flags&TUNNEL)),surfaceAt,{routeDistance})),corridor=region.imagery?.detail;
      if(corridor)s.tint(corridor.texture.image,corridor.rect.toArray());
      detailTerrain?.images().forEach(({image,rect})=>s.tint(image,rect));
    },
    ()=>{if(p.railList)rails.add(createRails(p.railList,surfaceAt,{routeDistance}));}
  ];
}
const addThings=p=>thingSteps(p).forEach(step=>step());

// A part of a section baked while riding joins the world over a few frames (see joinBaked): its ground and its
// lakes, or each layer of things on it.
function addPart(p){
  let ms=0;const each=[];
  const timed=f=>()=>{const t=performance.now();f();const d=performance.now()-t;ms+=d;each.push(Math.round(d));};
  const soil=p.mode!=="things",above=p.mode!=="ground";
  const steps=[
    ...(soil?[()=>addGround(p),()=>{const more=p.lakes?decodeLakes(p.lakes):[];if(more.length)updateLakes(more);}]:[]),
    ...(above?[()=>{addBuilt(p);collectLines(p);},...thingSteps(p)]:[]),
    ()=>{
      if(p.streetList||p.railList||p.detail)roadDirty=true;
      refreshUnreflected();
      console.info(`Section ${p.k} ${p.mode} in the world: ${Math.round(ms)} ms over ${steps.length} frames (${each.join(", ")})`);
    }
  ];
  joinSteps.push(...steps.map(timed));
}

// A whole-course stage baked while riding: the dams, the canopy for the far forest.
function addGlobal(g){
  if(g.dams)dams.add(createDams(decodeDams(g.dams),surfaceAt));
  if(g.canopy&&farForest){scene.remove(farForest.group);disposeObject(farForest.group);farForest=makeFarForest(g.canopy);}
  refreshUnreflected();
}

function makeFarForest(canopy){
  if(!region.meta.ground||!region.imagery?.overview)return null;
  const f=createFarForest({overview:region.imagery.overview,detail:region.imagery.detail,canopy,extent:region.meta.extent,surfaceAt,line:region.meta.route,datum:region.meta.waterLevel,
    keepOut:vhmReach?vhmReach+20:600,isWater:lakeList.length?lakeTest(lakeList):undefined,style:facadeStyle(region.meta.center??[46.5])});
  scene.add(f.group);
  return f;
}

// The ridden road laid again over what is loaded now (detail tiles, streets, railways): its ribbon, bridges and
// tunnels, and the route the rider follows.
function relayRoad(first=false){
  roadDirty=false;relayAt=rt;
  const t0=performance.now();
  laid=layRoute(region.meta.route,surfaceAt,{profile:region.meta.profileSource==="gpx"?region.meta.profile:null,streets:streetList,rails:railList.tracks});
  onLine=segmentIndex(laid.line,50);
  const {line,heights}=laid;
  const before=road;
  if(road){scene.remove(road.mesh);disposeObject(road.mesh);}
  if(structures){scene.remove(structures.group);disposeObject(structures.group);}
  road=createRoad(line,heights,surfaceAt,laid.structures,laid.surfaces,{before});scene.add(road.mesh);
  structures=createStructures(line,heights,laid.structures,surfaceAt);scene.add(structures.group);
  lineCum=[0];for(let i=1;i<line.length;i++)lineCum.push(lineCum[i-1]+Math.hypot(line[i][0]-line[i-1][0],line[i][1]-line[i-1][1]));
  const corridor=region.imagery?.detail,only=road.fresh;
  if(!only||only.some(Boolean)){
    if(corridor)road.tint(corridor.texture.image,corridor.rect.toArray(),only);
    detailTerrain?.images().forEach(({image,rect})=>road.tint(image,rect,only));
  }
  route=createRoute(line.map((p,i)=>[p[0],p[1],heights[i]]),ROUTE_SAMPLES);
  limits=speedLimits(route);
  const prof=region.meta.profile;
  if(first||!prof){
    gradeRoute=prof?createRoute(line.map((p,i)=>[p[0],p[1],prof[i]]),ROUTE_SAMPLES):route;
    const profile=sampleProfile(gradeRoute);
    climbs={forward:findClimbs(profile),back:findClimbs(reverseProfile(profile))};
  }
  refreshUnreflected();
  if(!first)console.info(`Road laid again in ${Math.round(performance.now()-t0)} ms`);
}

// Flat or small near the ground: nothing of them shows in the rippled reflection, half its triangles.
function refreshUnreflected(){
  unreflected=[...(effects?.hidden??[]),...[streets,rails,vines,lakes,dams].map(o=>o?.group),road?.mesh,snowfall.group].filter(Boolean);
}

// The bake going on behind the ride, in the ride bar.
function showBake({done,total,baking}){
  const el=$("bakeStatus");
  el.textContent=baking&&done<total?`Scenery ${done}/${total}`:"";
  el.title=baking?"Building the course ahead of you":"";
}

// Sections and stages baked while riding join the world one at a time, between frames.
function joinBaked(){
  if(!worldReady)return;
  if(joinSteps.length)joinSteps.shift()();
  else if(partQueue.length)addPart(partQueue.shift());
  else if(globalQueue.length)addGlobal(globalQueue.shift());
  else if(roadDirty&&ground&&rt-relayAt>RELAY_EVERY)relayRoad();
}

// Everything buildWorld added goes, GPU memory included, so another course can be built in this page (a reload
// would drop the Bluetooth pairing).
function disposeObject(root){
  const textures=new Set();
  root.traverse(o=>{
    o.geometry?.dispose();
    if(o.isInstancedMesh)o.dispose();
    for(const m of [o.material].flat().filter(Boolean)){
      Object.values(m).forEach(v=>{if(v?.isTexture)textures.add(v);});
      Object.values(m.uniforms??{}).forEach(u=>[u?.value].flat().forEach(v=>{if(v?.isTexture)textures.add(v);}));
      m.dispose();
    }
  });
  textures.forEach(t=>t.dispose());
}

function teardownWorld(){
  worldReady=false;worldGen++;
  const keep=new Set([hemi,sun,sun.target,snowfall.group]);
  [...scene.children].forEach(o=>{if(keep.has(o))return;scene.remove(o);disposeObject(o);});
  water?.dispose();
  scene.environment=null;
  TUNNELS.uTunnelCount.value=0;
  region?.stream?.stop();
  lakeWater=[];unreflected=[];activeLake=null;structures=null;lineCum=null;tunnelDim=0;regionId=null;
  region=terrain=detailTerrain=road=streets=rails=trees=vines=farForest=lakes=dams=surfaceAt=limits=gradeRoute=climbs=null;
  buildings=laid=onLine=null;vhmReach=0;detailSets=[];rawLakes=[];lakeList=[];coverCell=2;wholeBuilt=null;surveys=new Map();streetList=[];railList={tracks:[],platforms:[]};
  roadDirty=false;partQueue=[];globalQueue=[];joinSteps=[];showBake({done:0,total:0,baking:false});
  course=ground=false;groundOffset=0;
  wake.clear();
}

// The tunnel bores nearest the rider, for the terrain to open (see TUNNELS).
function openTunnels(x,z){
  const {tunnelSegments:segs,bore}=structures,gap=s=>Math.hypot((s.a[0]+s.b[0])/2-x,(s.a[1]+s.b[1])/2-z);
  const near=segs.filter(s=>gap(s)<2500).sort((a,b)=>gap(a)-gap(b)).slice(0,MAX_TUNNEL);
  near.forEach((s,i)=>{TUNNELS.uTunnelSeg.value[i].set(s.a[0],s.a[1],s.b[0],s.b[1]);TUNNELS.uTunnelY.value[i].set(s.ya,s.yb,bore.half,bore.height);});
  TUNNELS.uTunnelCount.value=near.length;
}

// Line point index at distance d along the route.
function lineIndex(d){
  let lo=0,hi=lineCum.length-1;
  while(hi-lo>1){const m=(lo+hi)>>1;if(lineCum[m]<=d)lo=m;else hi=m;}
  return lo;
}

// The open-water shader (the Léman's) on the nearest big lake within reach, instead of its flat water; its shore
// grid is built the first time it is needed.
function pickLakeWater(x,z){
  const gap=g=>Math.hypot(Math.max(0,g.box[0]-x,x-g.box[2]),Math.max(0,g.box[1]-z,z-g.box[3]));
  // Nearest first; among lakes the rider is inside the box of (gap 0: a harbour basin within the Léman's), the biggest.
  const next=lakeWater.filter(g=>gap(g)<LAKE_REACH).sort((a,b)=>gap(a)-gap(b)||b.area-a.area)[0]??null;
  if(next===activeLake)return;
  activeLake=next;
  if(next&&!next.shore){
    const datum=region.meta.waterLevel,water=next.level-datum;
    const grid=lakeShoreGrid(next,{wet:(px,pz)=>{const g=surfaceAt(px,pz);return g<water-0.3&&g>water-SHORE_DROP;}});
    const half=Uint16Array.from(grid.data,v=>THREE.DataUtils.toHalfFloat(v));
    const t=new THREE.DataTexture(half,grid.w,grid.h,THREE.RedFormat,THREE.HalfFloatType);
    t.minFilter=t.magFilter=THREE.LinearFilter;t.needsUpdate=true;
    next.shore={texture:t,rect:new THREE.Vector4(...grid.rect)};
  }
  water.setLake(next&&{shore:next.shore,level:next.level-region.meta.waterLevel});
  water.mesh.visible=!!next;
  water.setReflections(STYLES[style].reflections&&!!next);
  lakes.hideLevel(next?next.level:null);
}

function applyStyle(s){
  const p=STYLES[s];
  renderer.toneMapping=p.toneMapping;renderer.toneMappingExposure=p.exposure;
  sky.setStylized(p.stylized);water.setStylized(p.stylized);water.setReflections(p.reflections);
  terrain?.setStylized(p.stylized);boat.setStyle(s);world.setClouds(p.stylized);
  sun.castShadow=p.shadows;
  if(course)water.setReflections(p.reflections&&!!activeLake);
  const [near,far]=region?p.fog.region:p.fog.sea;
  scene.fog.near=near;scene.fog.far=far;
  scene.environmentIntensity=light("envIntensity");
  hemi.intensity=light("hemi");sun.intensity=light("sun");
}

/* ---------- workout ---------- */
function startWorkout(w){
  workout=w;
  engine.reset(w.blocks);
  S.dist=0;S.arrived=false;S.scaleTouched=engine.scale!==1;
  voyage=ground?{speed:speedFromPower(REF_POWER*engine.ftp),start:0}:planVoyage(route.length,engine.totalSec(),meanFactor(w.blocks,engine.ftp));
  boatV=ground?0:voyage.speed;
  placeBoat(true);wake.clear();
  stepMood(mood,palette(engine.block().kind),1);
  hud.setWorkout(w.name,w.blocks,engine.ftp);resetRide();
  routeEndPref=w.id==="free"?"finish":"uturn";$("routeEnd").value=routeEndPref;
  clearPhotos();saved=false;stravaRide=null;
  recorder.stop();hud.recording(false);
  auto.reset();S.held=false;S.paused=true;S.riding=true;
  snap=engine.step(0,S.power);
  policy.reset();releaseTrainer();
}

// Recording starts with the first pedal strokes; the ride pauses itself when the pedals stop (see createAutoPause).
function stepAutoPause(dt,raw){
  if(S.riding&&!S.held&&!engine.done){
    const fresh=S.connected&&performance.now()-S.trainerAt<3000;
    const e=auto.step(dt,isPedalling({cadence:cadenceNow(),power:S.trainerW,fresh,fallback:raw}));
    if(e==="start"){recorder.start();hud.recording(true);policy.rampUp();hud.toast(workout.name+": go!","var(--z2)");}
    else if(e==="resume"){recorder.resume();policy.rampUp();}
    else if(e==="pause"){recorder.pause();releaseTrainer();}
  }
  S.paused=S.held||!auto.moving;
}

function showPedalHint(){
  const hint=S.riding&&!S.held&&!auto.moving&&!engine.done;
  $("pedalHint").hidden=!hint;
  if(hint)$("pedalHint").textContent=auto.started?"Paused · pedal to resume":"Start pedalling to begin";
}

// Whether (x, z) is within `reach` m of the sea (the sea level rings coast.js bakes), for seafront palms.
function seafront(lakeList,reach=80){
  const sea=(lakeList||[]).filter(l=>l.level<=SEA_LEVEL+0.01&&l.ring.length>50).map(l=>segmentIndex(l.ring.concat([l.ring[0]]),100));
  return sea.length?(x,z)=>sea.some(ix=>ix.distance([x,z],reach)<=reach):()=>false;
}

// The water's height: the lake a water course rides (see pickLakeWater), else the open water at 0.
const waterY=()=>activeLake?activeLake.level-region.meta.waterLevel:0;

const routeEnd=()=>ground&&region.meta.closed?"loop":routeEndPref;

function courseAt(){
  const odo=voyage.start+S.dist;
  if(!ground)return{...route.at(odo),y:waterY(),grade:0};
  const pos=routePosition(route.length,odo,routeEnd()),p=route.at(pos.d),sign=pos.reversed?-1:1;
  return{...p,d:pos.d,reversed:pos.reversed,heading:pos.reversed?p.heading+Math.PI:p.heading,grade:gradeRoute.gradeAt(pos.d)*sign,
    limit:pos.reversed?limits.back(pos.d):limits.forward(pos.d),arrived:pos.arrived};
}

function climbAhead(){
  if(!climbs)return null;
  const p=courseAt();
  return p.reversed?climbStatus(climbs.back,route.length-p.d):climbStatus(climbs.forward,p.d);
}

function placeBoat(snap,dt=0){
  const p=courseAt();
  frame.position.set(p.x,p.y,p.z);
  if(snap){frame.rotation.y=mood.azimuth=p.heading;camOffset.fromArray(boat.camera.offset);camLook.fromArray(boat.camera.look);}
  else{
    let d=p.heading-frame.rotation.y;
    d=Math.atan2(Math.sin(d),Math.cos(d));
    frame.rotation.y+=d*damp(ground?2.5:0.8,dt);
  }
  return p;
}

// Integrates real bike physics in sub-steps so the 10×/30× clock stays stable; brakes for corners.
function pedal(dt,p){
  if(engine.done||S.arrived||S.paused){boatV=Math.max(0,boatV-BRAKE*dt);return;}
  let left=dt*engine.scale;
  while(left>0){
    const h=Math.min(0.1,left);left-=h;
    boatV=Math.max(0,boatV+acceleration(S.power,boatV,p.grade)*h);
    if(boatV>p.limit)boatV=Math.max(p.limit,boatV-BRAKE*h);
    S.dist+=boatV*h;
  }
}

function finish(){
  recorder.stop();hud.recording(false);
  const pct=engine.total>0?Math.round(engine.inBand/engine.total*100):0;
  let text=ground?"You held the band for "+pct+"% of the ride and covered "+(S.dist/1000).toFixed(1)+" km.":"You held the band for "+pct+"% of the voyage, sailed "+(S.dist/NM).toFixed(2)+" nautical miles and landed "+engine.fish+" fish.";
  if(ground){
    if(S.arrived)text+=" You made it to the end of "+region.meta.name+".";
    else if(routeEnd()==="finish")text+=" "+((route.length-S.dist)/1000).toFixed(1)+" km of "+region.meta.name+" left.";
  }else if(region){
    const left=route.length-(voyage.start+S.dist);
    text+=left<60?" You made it to "+region.meta.end+".":" You finished "+(left/1000).toFixed(1)+" km short of "+region.meta.end+".";
  }
  openSave({title:ground?"Ride complete":"Landfall",text,finished:true});
}

/* ---------- pause, save, exit ---------- */
// `stravaRide`: this ride's Strava upload, null until sent, then its state for the save screen.
let saved=false,stravaRide=null;
const fileBase=()=>{
  const t=recorder.records[0]?.timestamp??new Date(),pad=n=>String(n).padStart(2,"0");
  const slug=(region?.meta.name||"open-sea").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
  return"windward-"+t.getFullYear()+pad(t.getMonth()+1)+pad(t.getDate())+"-"+pad(t.getHours())+pad(t.getMinutes())+"-"+slug;
};
function download(blob,name){
  const a=document.createElement("a");
  a.href=URL.createObjectURL(blob);a.download=name;a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),10000);
}

function downloadFit(){
  try{download(new Blob([encodeActivity({records:recorder.records,laps:recorder.laps})],{type:"application/vnd.ant.fit"}),fileBase()+".fit");}
  catch(err){hud.message(err.message);}
}

async function downloadRide(photos){
  try{
    const notes=workout.name+" on "+(region?.meta.name||"the open sea")+" · Ayride";
    download(new Blob([encodeTcx({records:recorder.records,laps:recorder.laps},{notes})],{type:"application/vnd.garmin.tcx+xml"}),fileBase()+".tcx");
    for(const [i,p] of photos.sort((a,b)=>a.t-b.t).entries()){
      await new Promise(r=>setTimeout(r,350));
      download(p.blob,fileBase()+"-photo"+(i+1)+".jpg");
    }
    saved=true;saveScreen.saved();
    if(photos[0])keepBackdrop(photos[0]);
  }catch(err){hud.message(err.message);}
}

const stravaState=()=>stravaRide??{state:strava.connected?"ready":"hidden"};

async function uploadToStrava(photos=[]){
  if(stravaRide||!recorder.records.length)return;
  const show=s=>{stravaRide=s;saveScreen.strava(s);};
  show({state:"uploading"});
  let up;
  try{
    const file=new Blob([encodeActivity({records:recorder.records,laps:recorder.laps})],{type:"application/vnd.ant.fit"});
    up=await strava.upload({file,name:workout.name+" · "+(region?.meta.name||"Léman"),description:"Ridden on Ayride",externalId:fileBase()+".fit"});
  }catch(err){stravaRide=null;saveScreen.strava(stravaState());hud.message(err.message);return;}
  saved=true;
  if(photos[0])keepBackdrop(photos[0]);
  show({state:"processing"});
  try{const done=await strava.waitForActivity(up.id_str??String(up.id));show({state:"done",url:done.url});hud.toast("Your ride is on Strava","var(--z2)");}
  catch(err){show({state:"sent"});hud.message(err.message);}
}

// The main menu's background is a photo from the last ride.
async function keepBackdrop(photo){
  try{
    const bmp=await createImageBitmap(photo.plain||photo.blob),w=1280,h=Math.round(bmp.height/bmp.width*w);
    const c=document.createElement("canvas");c.width=w;c.height=h;
    c.getContext("2d").drawImage(bmp,0,0,w,h);
    store.set("windward.backdrop",c.toDataURL("image/jpeg",0.72));
  }catch{}
}

function clearPhotos(){album.shots.forEach(p=>URL.revokeObjectURL(p.url));album.reset();}

const fmtClock=s=>s>=3600?Math.floor(s/3600)+":"+fmtTime(s%3600).padStart(5,"0"):fmtTime(s);
const pauseText=()=>fmtClock(engine.t)+" · "+(ride.dist/1000).toFixed(1)+" km · "+Math.round(ride.t>0?ride.sum/ride.t:0)+" W avg";

// Paused or off the ride, the trainer goes to a flat road so stopping the pedals never fights an ERG target.
function releaseTrainer(){if(controller.attached&&conn.features.sim)controller.setSim(0);}

function pause(){
  if(!S.riding||S.held||engine.done)return;
  S.held=S.paused=true;recorder.pause();releaseTrainer();$("pedalHint").hidden=true;
  $("pauseStats").textContent=pauseText();
  $("discardExit").textContent="Exit without saving";delete $("discardExit").dataset.armed;
  modals.open("pause");
}
function resume(){
  if(!S.held||!S.riding)return;
  S.held=false;auto.hold();
}

function openSave({title,text,finished}){
  if(finished){recorder.stop();hud.recording(false);}
  else{S.held=S.paused=true;recorder.pause();releaseTrainer();$("pedalHint").hidden=true;}
  const stats=rideStats(recorder.records);
  $("saveDone").textContent="Main menu";delete $("saveDone").dataset.armed;
  $("downloadFit").hidden=S.scaleTouched;
  saveScreen.show({title,text:text||pauseText(),stats,photos:album.shots,picks:album.picks(2),canGoBack:!finished});
  saveScreen.strava(stravaState());
  if(finished&&strava.connected)uploadToStrava(album.picks(1));
  modals.open("saveRide");
  modals.close("pause");
}

function exitToMenu(){
  if(album.shots.length&&!saved)keepBackdrop(album.picks(1)[0]);
  S.riding=false;S.paused=S.held=false;$("pedalHint").hidden=true;
  recorder.stop();hud.recording(false);releaseTrainer();hud.trainer("");
  ["saveRide","pause","devices","settings"].forEach(id=>modals.close(id));
  setMapOpen(false,{remember:false});
  menu.show();
}

/* ---------- frame update ---------- */
// The shadow box moves in whole shadow-map texels across the light, so shadows stay put as the rider moves.
const UP=new THREE.Vector3(0,1,0),lightX=new THREE.Vector3(),lightY=new THREE.Vector3(),aim=new THREE.Vector3();
// A chosen hour's higher sun brightens sky, sun and environment together; exposure comes down to match (the golden
// hour and the workout moods keep theirs).
const dayExposure=()=>hourPref==null?1:Math.pow(Math.min(1,DAY_EXPOSURE.sun/Math.max(0.01,mood.sunDir.y)),DAY_EXPOSURE.power);
const DAY_EXPOSURE={sun:0.08,power:0.5};

// A higher sun shortens the ground the box covers along the light, so it grows with the sun (golden hour: 45 m).
function fitShadowBox(){
  const o=shadowBox,s=mood.sunDir.y,up=Math.max(45,Math.round(180*s+30*Math.sqrt(1-s*s)));
  if(!o.ahead||Math.abs(up-o.box[1])<3)return;
  const rows=up>60?4096:2048;
  if(rows!==o.map[1]){setShadowBox({...o,box:[o.box[0],up],map:[o.map[0],rows]});return;}
  o.box=[o.box[0],up];
  Object.assign(sun.shadow.camera,{top:up,bottom:-up});sun.shadow.camera.updateProjectionMatrix();
}

function aimSun(at){
  fitShadowBox();
  const o=shadowBox;
  aim.copy(at);
  if(o.ahead){
    const h=frame.rotation.y;
    aim.x-=Math.sin(h)*o.ahead;aim.z-=Math.cos(h)*o.ahead;aim.y=ground?surfaceAt(aim.x,aim.z):at.y;
    lightX.crossVectors(UP,mood.sunDir).normalize();lightY.crossVectors(mood.sunDir,lightX);
    const tx=2*o.box[0]/o.map[0],ty=2*o.box[1]/o.map[1],px=aim.dot(lightX),py=aim.dot(lightY);
    aim.addScaledVector(lightX,Math.round(px/tx)*tx-px).addScaledVector(lightY,Math.round(py/ty)*ty-py);
  }
  sun.target.position.copy(aim);
  sun.position.copy(mood.sunDir).multiplyScalar(o.dist).add(aim);
}

const v3=new THREE.Vector3(),look=new THREE.Vector3(),camOffset=new THREE.Vector3(0,3,7),camLook=new THREE.Vector3(0,1.2,-14),boatWorld=new THREE.Vector3(),white=new THREE.Color(0xffffff);

function hAt(lx,lz){
  const h=frame.rotation.y,c=Math.cos(h),s=Math.sin(h);
  return waves.sampleHeight(frame.position.x+lx*c+lz*s,frame.position.z-lx*s+lz*c,rt);
}

// The pedalo sits in the trough its own wake bends into the water (the water shader lowers the surface there),
// averaged under both pontoons; pitch and heel still follow the waves alone.
const HULL_POINTS=[-0.64,0.64].flatMap(x=>[-1.2,0,1.2].map(z=>[x,z]));
function hullDip(){
  const h=frame.rotation.y,c=Math.cos(h),s=Math.sin(h),{x,z}=frame.position;
  return HULL_POINTS.reduce((a,[lx,lz])=>a+wake.dip(x+lx*c+lz*s,z-lx*s+lz*c,wakeLook.height),0)/HULL_POINTS.length;
}

/* ---------- ride ---------- */
// The ride (power, workout clock, auto pause, physics, recording, trainer resistance) runs on wall-clock time, not
// in the frame loop: a worker's ticker drives it 10× a second, so a slow frame, or a hidden tab that draws none,
// never slows the workout or holds back an ERG/SIM command. Each frame also catches it up to the present before
// drawing, so the rider moves smoothly.
const rideClock=createRideClock();
const advanceRide=()=>{if(worldReady&&S.riding)rideClock.advance(rideStep);else rideClock.reset();};
createTicker(advanceRide,100);

function rideStep(dt){
  rideT+=dt;
  // Nothing moves without a trainer; `?power=<W>` stands in for one in headless checks.
  const raw=S.trainerW!=null?S.trainerW:S.manual;
  S.power=lerp(S.power,raw,damp(3,dt));
  stepAutoPause(dt,raw);
  const wasDone=engine.done||S.paused;
  snap=engine.step(S.paused?0:dt,S.power);
  const block=engine.block();
  if(snap.fishCaught&&!ground){S.fishBite=1.6;hud.toast("Fish on! Catch number "+engine.fish,"var(--z2)");}
  if(snap.blockChanged){hud.blockToast(block,engine.ftp,engine.bias);recorder.lap(block.label);ride.lapSum=0;ride.lapT=0;}
  speedKmh=ground?boatV*3.6:S.trainer.speed!=null?S.trainer.speed:speedFromPower(S.power)*3.6;
  if(!wasDone){
    const p=courseAt(),[lat,lon]=region?toLatLon(p.x,p.z):[];
    recorder.sample({power:raw,cadence:cadenceNow(),speedKmh:ground?speedKmh:S.trainer.speed,heartRate:heartRate(),
      lat,lon,altitude:region?p.y+region.meta.waterLevel:undefined});
    ride.win.push([rideT,raw]);while(ride.win.length&&ride.win[0][0]<rideT-3)ride.win.shift();
    ride.lapSum+=raw*dt;ride.lapT+=dt;ride.sum+=raw*dt;ride.t+=dt;ride.dist+=speedKmh/3.6*dt;
  }
  if(snap.finished)finish();
  if(snap.workoutDone)hud.toast("Workout done! Keep riding, or Esc › Save when you’re finished","var(--free)");
  if(snap.extended)hud.setWorkout(workout.name,engine.blocks,engine.ftp,engine.bias);

  if(ground){
    pedal(dt,courseAt());
    const p=courseAt();
    if(p.arrived&&!S.arrived){S.arrived=true;if(!engine.done){engine.done=true;finish();}}
    gradePct=clamp(p.grade*100,-20,20);
  }else{
    boatV=lerp(boatV,engine.done||S.paused?0:voyage.speed*powerFactor(S.power,engine.ftp),damp(0.7,dt));
    S.dist+=boatV*dt*engine.scale;
  }

  policyTick-=dt;
  if(policyTick<=0){
    policyTick=0.25;
    const mode=engine.done||S.paused?null:policy.update({block,blockIndex:engine.bi,lo:snap.lo,hi:snap.hi,gradePct,gradeLimit:ground?20:2});
    trainerText=mode==="erg"?"ERG "+policy.target+" W":mode==="sim"?"SIM "+(gradePct>=0?"+":"")+gradePct.toFixed(1)+"%":"";
    hud.trainer(trainerText);
  }
}

function update(dt){
  rt+=dt;
  showPedalHint();
  const block=engine.block();

  // The low sun stays ahead of the rider, as on the lake: it follows the heading over tens of seconds.
  mood.azimuth+=Math.atan2(Math.sin(frame.rotation.y-mood.azimuth),Math.cos(frame.rotation.y-mood.azimuth))*damp(SUN_FOLLOW,dt);
  stepMood(mood,palette(block.kind),damp(0.9,dt));
  waves.amp=mood.amp*(ground?LAKE_SWELL:region?.meta.swellScale??1);
  waves.choppy=0.7+0.4*mood.wind;
  perf.lap("mood");

  const b=boat.root;
  detailTerrain?.update(frame.position.x,frame.position.z);perf.lap("detail");
  trees?.each(t=>t.update(frame.position.x,frame.position.z,rt,camera));perf.lap("trees");
  vines?.each(v=>v.update(frame.position.x,frame.position.z,camera,rt));perf.lap("vines");
  farForest?.update(frame.position.x,frame.position.z);perf.lap("far forest");
  rails?.each(r=>r.update(frame.position.x,frame.position.z,camera,renderer.domElement.height));perf.lap("rails");
  streets?.each(s=>s.update(camera.position.x,camera.position.z));perf.lap("streets");
  joinBaked();
  if(region?.stream&&(focusTick-=dt)<=0){focusTick=2;region.stream.focus(routePosition(route.length,voyage.start+S.dist,routeEnd()).d);}
  perf.lap("baked");
  lakes?.update(rt);
  if(lakeWater.length&&(lakeTick-=dt)<=0){lakeTick=1;pickLakeWater(frame.position.x,frame.position.z);}
  if(structures?.tunnelSegments.length&&(tunnelTick-=dt)<=0){tunnelTick=0.5;openTunnels(frame.position.x,frame.position.z);}
  perf.lap("lakes");
  if(ground){
    const p=placeBoat(false,dt);
    const {pitch,lean}=attitudeAt(route,p.d,{dir:p.reversed?-1:1,speed:boatV});
    frame.rotation.x+=(pitch-frame.rotation.x)*damp(4,dt);
    b.position.y=lerp(b.position.y,groundOffset,0.35);
    b.rotation.x=lerp(b.rotation.x,0,0.15);
    b.rotation.z+=(lean-b.rotation.z)*damp(3,dt);
    b.rotation.y=0;
    // Inside a bore the sun and sky light fade, leaving the tunnel lamps.
    tunnelDim+=((structures.inTunnel(lineIndex(p.d))?1:0)-tunnelDim)*damp(2.5,dt);
    sun.intensity=light("sun")*(1-0.88*tunnelDim);hemi.intensity=light("hemi")*(1-0.7*tunnelDim);
    scene.environmentIntensity=light("envIntensity")*(1-0.8*tunnelDim);
  }else{
    placeBoat(false,dt);
    const hC=hAt(0,0),hF=hAt(0,-2.5),hB=hAt(0,2.2),hL=hAt(-1,0),hR=hAt(1,0);
    b.position.y=lerp(b.position.y,(hC+hF+hB)/3+FLOAT-(boat.sailing?0:hullDip()),0.35);
    b.rotation.x=lerp(b.rotation.x,Math.atan2(hF-hB,4.7),0.15);
    const gust=0.55+0.45*Math.sin(rt*0.7)+0.25*Math.sin(rt*1.9);
    const sailHeel=boat.sailing?-(mood.wind*0.11*gust+(snap.state==="high"?0.2*snap.excess:0)):0;
    const heel=sailHeel+Math.atan2(hL-hR,2)*(boat.sailing?0.5:0.7);
    b.rotation.z=lerp(b.rotation.z,heel,0.08);
    b.rotation.y=Math.sin(rt*0.25)*0.03;
    gradePct=swellGrade((hF-hB)/4.7);
  }
  perf.lap("move");

  const fill=snap.state==="high"?1:clamp((engine.sf-0.15)/0.7,0,1);
  const billow=(0.35+0.65*mood.wind)*(0.08+0.92*fill)*(snap.state==="high"?1+0.4*snap.excess:1);
  const flutter=0.34*Math.pow(1-fill,1.5)+(snap.state==="high"?0.05*snap.excess:0)+0.012*mood.wind;
  const rpm=cadenceNow(),cadTarget=rpm!=null?rpm:S.power>5?clamp(72+22*(S.power/engine.ftp)+Math.sin(rt*0.43)*3,55,105):0;
  cadence=lerp(cadence,cadTarget,damp(rpm!=null?6:1.5,dt));
  boat.update({billow,flutter,sheet:0.3+0.12*(1-fill),t:rt,dt,cadence,speed:boatV*engine.scale});
  frame.updateMatrixWorld(true);
  perf.lap("boat");
  const toW=(lx,lz)=>{const h=frame.rotation.y,c=Math.cos(h),s=Math.sin(h);return[frame.position.x+lx*c+lz*s,frame.position.z-lx*s+lz*c];};
  const hd=frame.rotation.y;
  if(!ground)emitWake(wake,{toWorld:toW,forward:[-Math.sin(hd),-Math.cos(hd)],right:[Math.cos(hd),-Math.sin(hd)],
    speed:boatV*engine.scale,dt,emitters:boat.wakeEmitters,
    power:boat.sailing?engine.sf:clamp(S.power/engine.ftp,0,1.6),cadence:boat.sailing?0:clamp(cadence/90,0,1.3)});
  wake.update(dt);
  perf.lap("wake");
  S.fishBite=Math.max(0,S.fishBite-dt);
  effects.update({dt,t:rt,sf:ground?0:clamp(boatV/Math.max(0.1,voyage.speed),0,1.3),state:snap.state,wind:mood.wind,boat:b,rodTip:boat.rodTip,fishBite:S.fishBite,sprayZ:boat.sprayZ,jet:boat.sailing||ground?null:{cadence:clamp(cadence/90,0,1.3),power:clamp(S.power/engine.ftp,0,1.6),speed:boatV*engine.scale}});
  perf.lap("effects");
  world.update({dt,t:rt,wind:mood.wind,hor:mood.hor});
  perf.lap("world");

  const roll=b.rotation.z;
  if(camMode==="side"){
    const d=boat.sailing?13:4.2;
    camera.position.copy(frame.localToWorld(v3.set(d,d*0.2,boat.sailing?1:0.4)));camera.up.set(0,1,0);
    camera.lookAt(frame.localToWorld(look.set(0,boat.sailing?1.8:0.8,boat.sailing?0:0.4)));
  }else if(camMode==="top"){
    camera.position.copy(frame.localToWorld(v3.set(1500,1800,0)));camera.up.set(0,1,0);
    camera.lookAt(frame.localToWorld(look.set(-1500,0,0)));
  }else if(camMode==="drone"){
    camera.position.copy(frame.localToWorld(v3.set(Math.sin(rt*0.05)*3,24,16)));camera.up.set(0,1,0);
    camera.lookAt(frame.localToWorld(look.set(0,0,5)));
  }else{
    const {offset:o,look:l}=boat.camera;
    camOffset.lerp(v3.set(o[0]+Math.sin(rt*0.31)*(boat.camera.sway??0.5),o[1],o[2]),damp(2,dt));
    camLook.lerp(look.set(l[0],l[1],l[2]),damp(2,dt));
    camera.position.copy(frame.localToWorld(v3.copy(camOffset).add(look.set(0,b.position.y*0.55,0))));
    camera.up.set(Math.sin(roll*0.35),Math.cos(roll*0.35),0).transformDirection(frame.matrixWorld);
    camera.lookAt(frame.localToWorld(look.copy(camLook).add(v3.set(0,b.position.y*0.3,0))));
  }
  if(debugCam){camera.position.fromArray(debugCam.pos);camera.up.set(0,1,0);camera.lookAt(...debugCam.target);}
  camera.updateMatrixWorld();
  perf.lap("camera");

  b.getWorldPosition(boatWorld);
  aimSun(boatWorld);
  sun.color.copy(mood.sun);
  renderer.toneMappingExposure=STYLES[style].exposure*dayExposure()*(seasonPref==="winter"?WINTER_LIGHT.exposure:1);
  hemi.color.copy(mood.top).lerp(white,0.4);
  scene.fog.color.copy(mood.hor);
  flakeLight.copy(hemi.color).multiplyScalar(hemi.intensity).add(flakeSun.copy(sun.color).multiplyScalar(sun.intensity*FLAKE_SUN)).multiplyScalar(FLAKE_LIGHT);
  snowfall.update({camera,time:rt,light:flakeLight,wind:SNOW_WIND.map(w=>w*(0.5+mood.wind)),opacity:SNOW[0]*(1-tunnelDim),height:renderer.getDrawingBufferSize(drawSize).y});
  perf.lap("light");
  sky.update(dt,mood,camera,scene,rt);perf.lap("sky");
  water.update(camera,rt,mood);perf.lap("water");

  hudTick-=dt;
  if(hudTick<=0){
    hudTick=0.1;
    keepSnowOff(frame);
    hud.vignette(snap.state,snap.excess,clamp(S.power/snap.lo,0,1));
    const avgOf=(sum,t)=>t>0?sum/t:0;
    hud.update({
      block,lo:snap.lo,hi:snap.hi,state:snap.state,ftp:engine.ftp,
      t:engine.t,total:engine.totalSec(),scale:engine.scale,bi:engine.bi,done:engine.done,
      power3s:ride.win.length?ride.win.reduce((a,w)=>a+w[1],0)/ride.win.length:S.power,
      trainerText,cadence,speedKmh,heartRate:heartRate(),
      intervalLeft:engine.overtime()?engine.t-engine.blockStart(engine.bi):Math.max(0,engine.blockStart(engine.bi)+block.sec-engine.t),
      lapAvg:avgOf(ride.lapSum,ride.lapT),avg:avgOf(ride.sum,ride.t),distKm:ride.dist/1000,
      inBandPct:engine.total>0?Math.round(engine.inBand/engine.total*100):0,fish:engine.fish,gradePct
    });
    if(ground)hud.climb(climbAhead());
    if(!$("mapPanel").hidden)courseMap.setRider({x:frame.position.x,z:frame.position.z,heading:frame.rotation.y});
  }
  if(photoPref==="auto"&&!S.paused&&!engine.done&&album.due(engine.t)&&boatV>1&&!(tunnelDim>0.2))photoWanted??={manual:false};
  perf.lap("hud");
}

const toLatLon=(x,z)=>{const [lat0,lon0]=region.meta.center;return[lat0-z/M_PER_DEG_LAT,lon0+x/(Math.cos(lat0*Math.PI/180)*M_PER_DEG_LON)];};

// Photos are read straight from the canvas right after a frame is drawn (no preserveDrawingBuffer), then the
// workout panel and the Garmin screen are painted over them; the scene alone (`plain`) is kept for the menu.
let photoWanted=null,photoBusy=false;
const blobOf=c=>new Promise(r=>c.toBlob(r,"image/jpeg",0.9));
function takePhoto(req){
  photoBusy=true;
  const t=engine.t,km=ride.dist/1000;
  const plain=document.createElement("canvas"),shot=document.createElement("canvas");
  plain.width=shot.width=canvas.width;plain.height=shot.height=canvas.height;
  plain.getContext("2d").drawImage(canvas,0,0);
  const ctx=shot.getContext("2d"),origin=canvas.getBoundingClientRect();
  ctx.drawImage(plain,0,0);
  try{drawHud(ctx,[$("splits"),$("garmin")],{scene:plain,origin,scale:canvas.width/origin.width});}
  catch(err){console.warn("Couldn’t draw the HUD into the photo.",err);ctx.drawImage(plain,0,0);}
  Promise.all([blobOf(shot),blobOf(plain)]).then(([blob,clean])=>{
    photoBusy=false;
    if(!blob)return;
    const dropped=album.add({blob,plain:clean,url:URL.createObjectURL(blob),t,km,manual:req.manual});
    if(dropped)URL.revokeObjectURL(dropped.url);
    if(req.manual){
      const f=$("flash");f.classList.add("on");requestAnimationFrame(()=>requestAnimationFrame(()=>f.classList.remove("on")));
      hud.toast("Photo saved for the end of the ride","var(--free)");
    }
  });
}

// Debug (window.windward.profile): average ms per frame of each part over n frames, GPU work included (gl.finish),
// with the draw calls and triangles of each pass.
function profileFrames(n=30){
  const gl=renderer.getContext(),info=renderer.info,t={update:0,shadow:0,reflection:0,main:0},calls={};
  const pass=(k,fn)=>{gl.finish();info.reset();const a=performance.now();fn();gl.finish();t[k]+=performance.now()-a;calls[k]=[info.render.calls,info.render.triangles];};
  for(let i=0;i<n;i++){
    pass("update",()=>update(1/60));
    pass("shadow",()=>{renderer.shadowMap.needsUpdate=true;});
    if(STYLES[style].reflections&&(!ground||activeLake&&water.mesh.visible))pass("reflection",()=>water.renderReflection(renderer,scene,camera,unreflected));
    pass("main",()=>post.render(scene,camera,{mood,ground:frame.position.y-120,t:rt}));
  }
  return Object.fromEntries(Object.entries(t).map(([k,v])=>[k,{ms:+(v/n).toFixed(1),calls:calls[k]?.[0],tris:calls[k]?.[1]}]));
}

// The fps counter in the ride bar opens a panel with the frame cut into its parts: CPU ms per update section and
// pass, GPU ms per pass where the browser has timer queries, draw calls and triangles.
const perf=createPerf(),gpuPerf=createPerf(),fps={n:0,t:performance.now(),frame:0};
const gpu=createGpuTimer(renderer.getContext(),{onTime:(name,ms)=>gpuPerf.add(name,ms)});
renderer.info.autoReset=false;
function setPerfOpen(open){
  perf.on=gpuPerf.on=open;
  $("perfPanel").hidden=!open;$("fps").setAttribute("aria-expanded",open);
}
function showPerf(){
  const ms=v=>v.toFixed(v<10?1:0),info=renderer.info;
  const rows=(title,list)=>{
    const total=list.reduce((a,r)=>a+r.avg,0),top=Math.max(1,...list.map(r=>r.avg));
    return `<h4>${title}<b>${ms(total)} ms</b></h4>`+list.sort((a,b)=>b.avg-a.avg).map(r=>
      `<div class="perf-row"><span>${r.name}</span><i style="width:${(r.avg/top*100).toFixed(0)}%"></i><b>${ms(r.avg)}</b><em>${ms(r.peak)}</em></div>`).join("");
  };
  const heap=performance.memory?` · ${Math.round(performance.memory.usedJSHeapSize/1048576)} MB heap`:"";
  $("perfPanel").innerHTML=`<h4>Frame<b>${ms(fps.frame)} ms</b></h4><p>${info.render.calls} calls · ${(info.render.triangles/1e6).toFixed(1)}M triangles${heap}</p>`+
    rows("CPU",perf.report())+(gpu?rows("GPU",gpuPerf.report()):"<p>No GPU timer in this browser.</p>")+"<p>avg · peak ms</p>";
}
function countFrame(now){
  fps.n++;
  if(now-fps.t<500)return;
  fps.frame=(now-fps.t)/fps.n;
  $("fps").textContent=Math.round(1000/fps.frame)+" fps";
  fps.n=0;fps.t=now;
  if(perf.on)showPerf();
}

// Debug (window.windward.loadTimes): the last course build cut into its steps, the first frame (shader compiles) too.
let loadTimes=null;
function frameLoop(now){
  const dt=clamp((now-last)/1000,0,0.05);last=now;
  countFrame(now);
  const first=loadTimes&&!loadTimes.drawn&&worldReady&&S.riding;
  if(first)loadTimes.lap("waiting for start");
  if(worldReady&&S.riding){
    if(perf.on)gpu?.poll();
    renderer.info.reset();
    perf.start();
    advanceRide();
    perf.lap("ride");
    update(dt);
    if(STYLES[style].reflections&&(!ground||activeLake&&water.mesh.visible)){
      if(perf.on)gpu?.begin("reflection");
      water.renderReflection(renderer,scene,camera,unreflected);
      if(perf.on)gpu?.end();
      perf.lap("reflection");
    }
    if(perf.on)gpu?.begin("main + post");
    post.render(scene,camera,{mood,ground:frame.position.y-120,t:rt});
    if(perf.on)gpu?.end();
    perf.lap("main + post");
    if(first){
      renderer.getContext().finish();loadTimes.lap("first frame (shader compiles)");loadTimes.drawn=true;
      console.info(`Course built in ${(loadTimes.total()/1000).toFixed(1)} s`);console.table(loadTimes.laps.map(l=>({step:l.name,s:+(l.ms/1000).toFixed(2)})));
    }
    if(photoWanted&&!photoBusy){takePhoto(photoWanted);photoWanted=null;}
  }
  requestAnimationFrame(frameLoop);
}

/* ---------- controls ---------- */

document.querySelectorAll("[data-cam]").forEach(b=>b.addEventListener("click",()=>{camMode=b.dataset.cam;store.set("windward.cam",camMode);hud.setPressed("data-cam",camMode);}));
hud.setPressed("data-cam",camMode);
$("fps").addEventListener("click",()=>setPerfOpen($("perfPanel").hidden));
if(params.has("perf"))setPerfOpen(true);
$("routeEnd").addEventListener("change",e=>{
  const pos=routePosition(route.length,voyage.start+S.dist,routeEnd());
  routeEndPref=e.target.value;
  S.dist=pos.d-voyage.start;
});
$("controlPref").value=controlPref;
$("controlPref").addEventListener("change",e=>{controlPref=e.target.value;store.set("windward.control",controlPref);policy.reset();});
$("simScale").value=String(simScale);
$("simScale").addEventListener("change",e=>{simScale=+e.target.value;store.set("windward.simScale",simScale);policy.reset();});
function setFtp(v){
  engine.ftp=clamp(Math.round(+v)||250,80,600);store.set("windward.ftp",engine.ftp);
  $("ftp").value=$("ftpSettings").value=engine.ftp;
  hud.retarget(engine.ftp,engine.bias);policy.reset();
}
$("ftp").addEventListener("change",e=>setFtp(e.target.value));
$("ftpSettings").addEventListener("change",e=>setFtp(e.target.value));
const fmtHour=h=>Math.floor(h)+":"+String(Math.round(h%1*60)).padStart(2,"0");
function showHour(){
  $("hourOut").textContent=hourPref==null?"Golden hour":fmtHour(hourPref);
  $("hourPref").value=hourPref??20.25;$("hourAuto").disabled=hourPref==null;
}
$("hourPref").addEventListener("input",e=>{hourPref=+e.target.value;store.set("windward.hour",hourPref);showHour();});
$("hourAuto").addEventListener("click",()=>{hourPref=null;store.set("windward.hour","");showHour();});
showHour();
$("seasonPref").value=seasonPref;
$("seasonPref").addEventListener("change",e=>{setSeason(e.target.value);store.set("windward.season",seasonPref);});
$("photoPref").value=photoPref;
$("photoPref").addEventListener("change",e=>{photoPref=e.target.value;store.set("windward.photos",photoPref);});
window.addEventListener("keydown",e=>{
  if(e.key==="Escape"){
    e.preventDefault();
    if(modals.top&&modals.top!=="saveRide"){modals.closeTop();return;}
    if(menu.open){menu.back();return;}
    if(S.riding&&!modals.isOpen("saveRide"))pause();
    return;
  }
  if(e.target&&e.target.tagName==="INPUT"&&(e.target.type==="number"||e.target.type==="text"))return;
  if((e.key==="p"||e.key==="P")&&S.riding&&!S.held&&!modals.top)photoWanted={manual:true};
  if((e.key==="+"||e.key==="=")&&!modals.top)nudgeDifficulty(1);
  if((e.key==="-"||e.key==="_")&&!modals.top)nudgeDifficulty(-1);
});
// Moves every target of the ride by DIFFICULTY_STEP W; the trainer takes the new ERG target at once.
function nudgeDifficulty(dir){
  if(!S.riding||engine.done||engine.blocks.every(b=>b.kind==="free"))return;
  engine.bias=clamp(engine.bias+dir*DIFFICULTY_STEP,-DIFFICULTY_MAX,DIFFICULTY_MAX);
  hud.retarget(engine.ftp,engine.bias);policy.reset();
  const {lo,hi}=engine.band();
  hud.toast((dir>0?"Harder":"Easier")+": "+Math.round((lo+hi)/2)+" W","var(--glass-edge)");
}
$("harder").addEventListener("click",()=>nudgeDifficulty(1));
$("easier").addEventListener("click",()=>nudgeDifficulty(-1));
$("connect").addEventListener("click",async()=>{
  if(dev.trainer.state!=="disconnected"){conn.disconnect();return;}
  dev.trainer={state:"connecting"};showDevices();
  try{await conn.connect();}
  catch(err){
    dev.trainer={state:"disconnected"};showDevices();
    if(isPickerCancel(err))return;
    hud.message(connectHelp(err));
  }
});
$("connectHrm").addEventListener("click",async()=>{
  if(dev.hrm.state!=="disconnected"){hrm.disconnect();return;}
  dev.hrm={state:"connecting"};showDevices();
  try{await hrm.connect();}
  catch(err){
    dev.hrm={state:"disconnected"};showDevices();
    if(isPickerCancel(err))return;
    hud.message(err?.name==="NotFoundError"?"No heart rate monitor found. Wet the strap, wake it up, and close other apps that use it.":connectHelp(err));
  }
});

// Strava login in a popup: Strava sends it back to strava-callback.html, which hands the code over on STRAVA_CHANNEL.
let stravaLogin=null;
function showStrava(){
  const a=strava.athlete;
  $("stravaStatus").textContent=strava.connected?"Connected"+(a?" as "+[a.firstname,a.lastname].filter(Boolean).join(" "):""):"Not connected";
  $("stravaConnect").textContent=strava.connected?"Disconnect":"Connect";
}
$("stravaConnect").addEventListener("click",async()=>{
  if(strava.connected){await strava.disconnect();showStrava();return;}
  stravaLogin=crypto.randomUUID();
  if(!window.open(strava.loginUrl(stravaLogin),"ayride-strava","popup,width=520,height=760"))hud.message("Allow pop-ups for this page to log in to Strava.");
});
new BroadcastChannel(STRAVA_CHANNEL).addEventListener("message",async e=>{
  if(!stravaLogin||e.data?.state!==stravaLogin)return;
  stravaLogin=null;
  try{const a=await strava.finishLogin(e.data);showStrava();hud.toast("Connected to Strava"+(a?.firstname?" as "+a.firstname:""),"var(--z2)");}
  catch(err){hud.message(err.message);}
});
showStrava();

$("connectPedals").addEventListener("click",async()=>{
  if(dev.pedals.state!=="disconnected"){pedals.disconnect();return;}
  dev.pedals={state:"connecting"};showDevices();
  try{await pedals.connect();}
  catch(err){
    dev.pedals={state:"disconnected"};showDevices();
    if(isPickerCancel(err))return;
    hud.message(err?.name==="NotFoundError"?"No power pedals found. Turn the cranks to wake them, and close other apps connected to them over Bluetooth.":connectHelp(err));
  }
});

function showDevices(){
  const t=S.trainer,live=[S.trainerW!=null?Math.round(S.trainerW)+" W":null,t.cadence!=null?Math.round(t.cadence)+" rpm":null,t.heartRate?Math.round(t.heartRate)+" bpm":null].filter(Boolean).join(" · ");
  const bpm=dev.bpm&&performance.now()-dev.bpmAt<5000?dev.bpm:null;
  const pedalLive=pedalsFresh()?[dev.pedalW!=null?Math.round(dev.pedalW)+" W":null,dev.rpm!=null?Math.round(dev.rpm)+" rpm":null].filter(Boolean).join(" · "):"";
  renderDevices({trainer:{...dev.trainer,live},hrm:{...dev.hrm,bpm},pedals:{...dev.pedals,live:pedalLive}});
  menu.devices({trainer:dev.trainer,hrm:{...dev.hrm,bpm}});
}

const modals=createModals({onClose:id=>{
  if((id==="pause"||id==="saveRide")&&!modals.isOpen("pause")&&!modals.isOpen("saveRide"))resume();
}});
$("pauseBtn").addEventListener("click",pause);
$("resume").addEventListener("click",()=>modals.close("pause"));
$("pauseDevices").addEventListener("click",()=>modals.open("devices"));
$("pauseSettings").addEventListener("click",()=>modals.open("settings"));
$("rideDevices").addEventListener("click",()=>modals.open("devices"));
$("photoBtn").addEventListener("click",()=>{if(S.riding&&!S.held)photoWanted={manual:true};});
$("saveExit").addEventListener("click",()=>openSave({title:"Save your ride"}));
// Leaving without saving takes a second click.
const twice=(b,armedText,go)=>{
  if(b.dataset.armed){go();return;}
  b.dataset.armed="1";b.textContent=armedText;
};
$("discardExit").addEventListener("click",e=>twice(e.currentTarget,"Click again to discard the ride",exitToMenu));
const saveScreen=createSaveScreen({
  onTcx:downloadRide,onFit:downloadFit,onStrava:uploadToStrava,
  onBack:()=>modals.close("saveRide"),
  onDone:()=>{
    const b=$("saveDone");
    if(saved||recorder.records.length<30)exitToMenu();
    else twice(b,"Leave without saving?",exitToMenu);
  }
});

async function listCourses(){
  let list=[];
  try{list=await(await fetch(asset("terrain/index.json"))).json();}catch{}
  if(!list.some(r=>r.id==="leman"))list.unshift({id:"leman",name:"Léman"});
  const courses=await availableCourses();
  // A built-in course of the same name (the Léman water course) replaces the old region bake.
  return[...list.filter(r=>!courses.some(c=>c.water&&c.name===r.name)).map(r=>({...r,water:true})),...courses];
}
async function summarize(c){
  if(!c.water)return courseSummary(c.id,{parser:new DOMParser()});
  const meta=await(await fetch(asset("terrain/"+c.id+"/meta.json"))).json();
  return{distance:polylineLength(meta.route),gain:null,laps:1,outline:meta.route,profile:null};
}

async function startRide({workout:w,course:c}){
  if(c.id!==regionId){
    setScreen("loading");
    if(regionId!==null)teardownWorld();
    await buildWorld(c.id);
  }
  menu.hide();setScreen("ride");
  startWorkout(w);
  last=performance.now();
}

const menu=createMenu({
  library,store,listCourses,summarize,onStart:startRide,
  onDevices:()=>modals.open("devices"),onSettings:()=>modals.open("settings"),
  onBuild:source=>{modals.open("builder");builder.open(source);},
  onImportGpx:text=>importGpx(text,new DOMParser()),
  onError:text=>hud.message(text)
});
const builder=createBuilder({ftp:()=>engine.ftp,onSave:w=>{
  const saved=library.saveCustom(w);
  modals.close("builder");menu.pick(saved.id);
  hud.toast("Saved “"+saved.name+"”","var(--z2)");
}});
setInterval(showDevices,500);

const isPickerCancel=err=>err?.name==="NotFoundError"&&/cancel/i.test(err.message||"");

function connectHelp(err){
  const msg=err?.message||"Couldn’t connect to the trainer.";
  if(navigator.brave&&/disabled|not available|isn’t available|globally/i.test(msg))
    return "Brave turns Web Bluetooth off by default. Enable brave://flags/#brave-web-bluetooth-api and relaunch, or open this page in Chrome or Edge.";
  if(err?.name==="NotFoundError")return "No FTMS trainer found ("+msg+"). Wake the trainer, disconnect it from Zwift or the phone app, and try again in Chrome or Edge.";
  if(err?.name==="SecurityError"||err?.name==="NotAllowedError")return "Bluetooth was blocked ("+msg+"). Allow Bluetooth for this site and for the browser in macOS Privacy settings.";
  return msg;
}

const WAKE_DEFAULTS={height:1.05,count:2.5,size:2.15,opacity:0.25,foam:"#f4f8fa",wash:"#8cf2ee"};
let wakeLook={...WAKE_DEFAULTS};
try{Object.assign(wakeLook,JSON.parse(store.get("windward.wake")||"{}"));}catch{}
function applyWake(){
  wake.params.count=wakeLook.count;wake.params.size=wakeLook.size;
  water?.setWakeLook(wakeLook);
}

const courseMap=createCourseMap({canvas:$("mapCanvas"),onPick:teleport});

function setMapCourse(){
  if(!Number.isFinite(route.length))return;
  const n=Math.min(4000,Math.ceil(route.length/15)),points=[],dists=[],grades=ground?[]:null;
  for(let i=0;i<=n;i++){
    const d=i/n*route.length,p=route.at(d);
    points.push([p.x,p.z]);dists.push(d);
    if(grades)grades.push(gradeRoute.gradeAt(d,100));
  }
  const im=region?.imagery,images=[im?.overview,im?.detail].filter(Boolean).map(i=>({image:i.texture.image,rect:i.rect.toArray()}));
  courseMap.setCourse({points,dists,grades,images});
}

// Debug: jump to a route distance (always riding forward from there).
function teleport(d){
  S.dist=d-voyage.start;
  region?.stream?.focus(d);
  if(S.arrived){S.arrived=false;engine.done=engine.t>=engine.totalSec();}
  if(ground)boatV=Math.min(boatV,limits.forward(d));
  placeBoat(true);wake.clear();
  hud.toast("Teleported to "+(d/1000).toFixed(2)+" km","var(--z2)");
}

function setMapOpen(open,{remember=true}={}){
  $("mapPanel").hidden=!open;$("mapToggle").setAttribute("aria-expanded",open);
  if(remember)store.set("windward.map",open?"1":"0");
  if(open)courseMap.setRider({x:frame.position.x,z:frame.position.z,heading:frame.rotation.y});
}
$("mapToggle").addEventListener("click",()=>setMapOpen($("mapPanel").hidden));
$("mapSize").addEventListener("click",()=>{
  const big=$("mapPanel").classList.toggle("big");
  $("mapSize").setAttribute("aria-pressed",big);
});

let riderLook;
try{riderLook=lookFor(JSON.parse(store.get("windward.rider")||"{}").body);}catch{riderLook=lookFor();}

Object.entries(RIDER_BODIES).forEach(([v,o])=>{const b=document.createElement("button");b.dataset.body=v;b.textContent=o.label;$("riderBody").appendChild(b);});
const showRiderLook=()=>hud.setPressed("data-body",riderLook.body);
$("riderBody").addEventListener("click",e=>{
  const b=e.target.closest("[data-body]");if(!b)return;
  riderLook=lookFor(b.dataset.body);
  store.set("windward.rider",JSON.stringify({body:riderLook.body}));
  showRiderLook();
  boat?.setRiderLook(riderLook);
});
$("lookStyle").value=lookPref;
$("lookStyle").addEventListener("change",e=>{lookPref=e.target.value;store.set("windward.look",lookPref);post.enabled=lookPref==="windward";});
$("resPref").value=String(resScale);
$("resPref").addEventListener("change",e=>{resScale=+e.target.value;store.set("windward.res",resScale);renderer.setPixelRatio(pixelRatio());resize();});

/* ---------- go ---------- */
$("ftp").value=$("ftpSettings").value=engine.ftp;
showRiderLook();applyWake();
resize();
window.windward={scene,camera,renderer,setCam(pos,target){debugCam=pos?{pos,target}:null;},get detailTerrain(){return detailTerrain;},get streets(){return streets;},get rails(){return rails;},get farForest(){return farForest;},get structures(){return structures;},get lineCum(){return lineCum;},get region(){return region;},get route(){return route;},get surfaceAt(){return surfaceAt;},get terrain(){return terrain;},get frame(){return frame;},get album(){return album;},get lakeWater(){return lakeWater;},get activeLake(){return activeLake;},get trees(){return trees;},get vines(){return vines;},get lakes(){return lakes;},get water(){return water;},get engine(){return engine;},sun,post,profile:profileFrames,get loadTimes(){return loadTimes?.laps;},perf:()=>({cpu:perf.report(),gpu:gpuPerf.report()}),setPower(w){S.manual=w;}};
// ?debug rides the last course and workout picked in the menu at 150 W, no trainer needed.
const fixedPower=+params.get("power")||(params.has("debug")?150:0);
if(fixedPower>0)S.manual=S.power=fixedPower;
requestAnimationFrame(frameLoop);
if(direct){
  setScreen("loading");
  await buildWorld((id=>id==="lake-geneva"?"leman":id)(params.get("region")||(id=>id==="leman"?"course:leman":id)(store.get("windward.region","course:leman"))));
  setScreen("ride");
  startWorkout(library.get(params.get("workout")??(params.has("debug")?store.get("windward.workout"):null))??library.get("z2"));
  const clockParam=+params.get("clock");
  if([1,10,30].includes(clockParam)){engine.scale=clockParam;S.scaleTouched=clockParam!==1;}
  const seek=+params.get("seek");
  if(seek>0){
    engine.t=Math.min(seek,engine.totalSec()-1);engine.bi=engine.indexAt(engine.t);
    S.dist=voyage.speed*engine.t;placeBoat(true);
    if(ground)boatV=voyage.speed;
    stepMood(mood,palette(engine.block().kind),1);
  }
  const at=+params.get("at");
  if(at>0)teleport(Math.min(route.length,at*1000));
  const warm=+params.get("warm");
  for(let i=0;i<warm*30;i++){rideStep(1/30);update(1/30);}
  rideClock.reset();last=performance.now();
}else menu.show();
