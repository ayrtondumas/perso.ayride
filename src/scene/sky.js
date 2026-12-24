import * as THREE from "three";
import {Sky} from "three/examples/jsm/objects/Sky.js";
import {lerp} from "../state.js";

const C=h=>new THREE.Color(h);

// Golden hour (z2), steady blue (under), gusting dusk (over).
export const PAL={
  z2:   {top:C("#4a86b8"),hor:C("#ffc98a"),sun:C("#ffd89a"),water:C("#1c9aa2"),shallow:C("#5fd0c2"),sunY:0.13,amp:0.6,wind:0.35,turbidity:6,rayleigh:2.2,clouds:0.35},
  under:{top:C("#2b72bd"),hor:C("#a6d6f2"),sun:C("#fff3d8"),water:C("#1c7fb8"),shallow:C("#62c6e0"),sunY:0.30,amp:0.95,wind:0.6,turbidity:3,rayleigh:1.2,clouds:0.25},
  over: {top:C("#4a2d7c"),hor:C("#ff9560"),sun:C("#ff8a4a"),water:C("#35509a"),shallow:C("#6a86c8"),sunY:0.07,amp:1.5,wind:1.0,turbidity:10,rayleigh:3.5,clouds:0.6},
  // Road courses' golden hour: a lower sun in a clearer, more scattering sky, so the horizon turns amber instead of
  // white haze (the user found z2 too white and bright for a late hour).
  // Winter: a low, warm late sun over the snow, deeper blue overhead.
  winter:{top:C("#4f7096"),hor:C("#f2bf94"),sun:C("#ffc58c"),water:C("#2b6f86"),shallow:C("#6aaab8"),sunY:0.11,amp:0.5,wind:0.3,turbidity:4,rayleigh:2.8,clouds:0.5},
  road: {top:C("#3d6a98"),hor:C("#ffb072"),sun:C("#ffbf7a"),water:C("#1c9aa2"),shallow:C("#5fd0c2"),sunY:0.08,amp:0.6,wind:0.35,turbidity:4,rayleigh:3.4,clouds:0.35}
};
const COLORS=["top","hor","sun","water","shallow"],SCALARS=["sunY","amp","wind","turbidity","rayleigh","clouds"];
const RAD=Math.PI/180,SUN_RUN=Math.hypot(0.35,1);

// A clear day by sun elevation (degrees): the road's golden hour, the steady blue, then noon.
const DAY=[
  {e:3,...PAL.road},
  {e:16,...PAL.under},
  {e:50,top:C("#2d6fb8"),hor:C("#c8def0"),sun:C("#fffaf0"),water:C("#1a86b5"),shallow:C("#5cc8e0"),sunY:0,amp:0.8,wind:0.5,turbidity:2.4,rayleigh:1,clouds:0.25}
];

// Sun elevation (degrees) at local summer time `hour` on a long summer day (declination `decl`).
export function sunElevation(hour,lat,lon,decl=23.44){
  const h=(hour-13-(15-lon)/15)*15*RAD;
  return Math.asin(Math.sin(lat*RAD)*Math.sin(decl*RAD)+Math.cos(lat*RAD)*Math.cos(decl*RAD)*Math.cos(h))/RAD;
}

// The palette of the sky with the sun `elev` degrees up (sunY puts it there, see stepMood).
export function dayPalette(elev,out={}){
  const i=Math.max(0,DAY.findIndex(k=>k.e>elev)-1),a=DAY[elev>=DAY[DAY.length-1].e?DAY.length-1:i],b=DAY[Math.min(DAY.length-1,DAY.indexOf(a)+1)];
  const t=b===a?0:Math.min(1,Math.max(0,(elev-a.e)/(b.e-a.e)));
  COLORS.forEach(k=>{out[k]=(out[k]??new THREE.Color()).copy(a[k]).lerp(b[k],t);});
  SCALARS.forEach(k=>{out[k]=lerp(a[k],b[k],t);});
  out.sunY=Math.tan(Math.max(1,elev)*RAD)*SUN_RUN;
  return out;
}

// side=1 puts the sun ahead-left of the start heading, side=-1 ahead-right.
export function createMood(azimuth=0,side=1){
  const m={sunDir:new THREE.Vector3(),azimuth,side};
  COLORS.forEach(k=>{m[k]=PAL.z2[k].clone();});
  SCALARS.forEach(k=>{m[k]=PAL.z2[k];});
  return m;
}

export function stepMood(m,target,k){
  COLORS.forEach(c=>m[c].lerp(target[c],k));
  SCALARS.forEach(s=>{m[s]=lerp(m[s],target[s],k);});
  m.sunDir.set(-0.35*m.side,m.sunY,-1).normalize().applyAxisAngle(THREE.Object3D.DEFAULT_UP,m.azimuth);
}

const DOME_VERT="varying vec3 vP;void main(){vP=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);gl_Position.z=gl_Position.w;}";
const DOME_FRAG=`uniform vec3 top;uniform vec3 hor;uniform vec3 sunCol;uniform vec3 sunDir;varying vec3 vP;
void main(){vec3 d=normalize(vP);float h=clamp(d.y,0.0,1.0);
vec3 col=mix(hor,top,pow(h,0.55));float s=max(dot(d,sunDir),0.0);
col+=sunCol*(pow(s,6.0)*0.22+pow(s,48.0)*0.4+pow(s,600.0)*0.9);
col=mix(col,sunCol,smoothstep(0.9993,0.9997,s));if(d.y<0.0)col=hor;
gl_FragColor=vec4(col,1.0);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`;

const ENV_INTERVAL=1.2;

export function createSky(renderer){
  const physical=new Sky();
  physical.scale.setScalar(30000);
  physical.renderOrder=-1;
  const u=physical.material.uniforms;
  u.mieCoefficient.value=0.005;u.mieDirectionalG.value=0.85;u.cloudElevation.value=0.6;
  // Overall sky brightness (the physical sky's own radiance), shared with the sky that lights the scene.
  const gain={value:1};
  const withGain=m=>{m.uniforms.uSkyGain=gain;m.fragmentShader=m.fragmentShader.replace("uniform float time;","uniform float time;\nuniform float uSkyGain;").replace("gl_FragColor = vec4( texColor, 1.0 );","gl_FragColor = vec4( texColor*uSkyGain, 1.0 );");};
  withGain(physical.material);

  const domeU={top:{value:new THREE.Color()},hor:{value:new THREE.Color()},sunCol:{value:new THREE.Color()},sunDir:{value:new THREE.Vector3()}};
  const dome=new THREE.Mesh(new THREE.SphereGeometry(30000,32,16),new THREE.ShaderMaterial({side:THREE.BackSide,depthWrite:false,fog:false,uniforms:domeU,vertexShader:DOME_VERT,fragmentShader:DOME_FRAG}));
  dome.renderOrder=-1;

  const group=new THREE.Group();
  group.add(physical,dome);

  const pmrem=new THREE.PMREMGenerator(renderer);
  const envScene=new THREE.Scene();
  const envPhysical=new Sky();envPhysical.scale.setScalar(1000);withGain(envPhysical.material);
  const envDome=new THREE.Mesh(dome.geometry,dome.material);envDome.scale.setScalar(1/30);
  envScene.add(envPhysical,envDome);
  let envRT=null,sinceEnv=ENV_INTERVAL,lastKey="";
  let stylized=false;

  function setStylized(on){
    stylized=on;
    physical.visible=envPhysical.visible=!on;
    dome.visible=envDome.visible=on;
    lastKey="";
  }

  // Mie scattering: the white halo around the sun.
  function setAir({gain:g=1,mie=0.005}={}){gain.value=g;u.mieCoefficient.value=mie;lastKey="";}

  function refreshEnv(scene){
    Object.keys(u).forEach(k=>{
      if(k==="uSkyGain")return;
      const src=u[k].value,dst=envPhysical.material.uniforms[k];
      if(src&&src.isVector3)dst.value.copy(src);else dst.value=src;
    });
    envPhysical.material.uniforms.cloudCoverage.value=0;
    const next=pmrem.fromScene(envScene,0,0.1,5000);
    if(envRT)envRT.dispose();
    envRT=next;
    scene.environment=envRT.texture;
  }

  return{
    group,setStylized,setAir,
    get stylized(){return stylized;},
    update(dt,mood,camera,scene,time){
      group.position.copy(camera.position);
      domeU.top.value.copy(mood.top);domeU.hor.value.copy(mood.hor);
      domeU.sunCol.value.copy(mood.sun);domeU.sunDir.value.copy(mood.sunDir);
      u.sunPosition.value.copy(mood.sunDir);
      u.turbidity.value=mood.turbidity;u.rayleigh.value=mood.rayleigh;
      u.cloudCoverage.value=mood.clouds;u.time.value=time;
      sinceEnv+=dt;
      const key=[mood.sunDir.y.toFixed(3),(mood.azimuth??0).toFixed(1),mood.hor.getHexString(),mood.top.getHexString(),stylized].join();
      if(key!==lastKey&&sinceEnv>=ENV_INTERVAL){sinceEnv=0;lastKey=key;refreshEnv(scene);}
    }
  };
}
