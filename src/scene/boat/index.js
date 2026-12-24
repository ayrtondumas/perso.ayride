import * as THREE from "three";
import {createProceduralHull,createRig,applyHullBands} from "./procedural.js";
import {loadModelHull} from "./gltf.js";
import {shapeSail} from "./sails.js";
import {createPedalo} from "./pedalo.js";
import {createBike} from "./bike.js";
import {loadRiderModel} from "./rider-model.js";
import {boatMaterials,STYLES} from "../style-presets.js";

export const BOAT_VARIANTS=["pedalo","bike","procedural","model"];
const SAIL_CAMERA={offset:[0,5.3,11.5],look:[0,1.6,-18]};
const SAIL_WAKE={bows:[[0,-2.6]],hullHalf:0.35,wash:[0,2.6],washWidth:1.2,quarters:[[-0.8,2.4],[0.8,2.4]],sides:[[0,-2.0,2.2]]};

export function createBoat({style="realistic"}={}){
  const root=new THREE.Group();
  const procedural=createProceduralHull();
  const rig=createRig();
  const pedalo=createPedalo(),bike=createBike();
  root.add(procedural,rig.group,pedalo.group,bike.group);
  let model=null,loading=null,variant="procedural",currentStyle=style,riderRequest=0,riderLook=null;
  const pedalled=()=>variant==="pedalo"||variant==="bike";
  // The pedalled vehicle the rider sits on (the pedalo also stands in under sail, where no rider shows).
  const ride=()=>variant==="bike"?bike:pedalo;
  const show=()=>{
    procedural.visible=variant==="procedural";
    rig.group.visible=!pedalled();
    pedalo.group.visible=variant==="pedalo";
    bike.group.visible=variant==="bike";
    if(model)model.group.visible=variant==="model";
  };

  function paint(){
    const mats=boatMaterials(currentStyle);
    applyHullBands(mats.hull,STYLES[currentStyle].hull);
    root.traverse(o=>{if(o.isMesh&&o.userData.role&&mats[o.userData.role])o.material=mats[o.userData.role];});
    if(model)model.setStylized(STYLES[currentStyle].stylized);
  }

  const B={
    root,rig,pedalo,bike,
    get vehicle(){return ride();},
    get variant(){return variant;},
    get sailing(){return !pedalled();},
    get rodTip(){return pedalled()?ride().rodTip:rig.rodTip;},
    get camera(){return pedalled()?ride().camera:SAIL_CAMERA;},
    get sprayZ(){return pedalled()?ride().sprayZ:-2.4;},
    get wakeEmitters(){return pedalled()?ride().wakeEmitters:SAIL_WAKE;},
    setStyle(s){currentStyle=s;paint();},
    // Latest request wins if the rider changes again before the previous model has loaded.
    // The bike's rider is scaled to the fitted rider's height and wears the road kit.
    setRiderLook(look){
      const n=++riderRequest,target=ride();
      riderLook=look;
      return loadRiderModel(look,{height:target.riderHeight,kit:target.kit}).then(m=>{
        if(n!==riderRequest){m.dispose();return;}
        target.setRider(m);paint();
      }).catch(err=>console.warn("Rider model unavailable, using the procedural rider.",err));
    },
    async setVariant(v){
      const before=ride();
      variant=v;
      if(ride()!==before&&riderLook)B.setRiderLook(riderLook);
      if(v==="model"&&!model){
        loading=loading||loadModelHull().then(m=>{model=m;root.add(m.group);paint();});
        try{await loading;}catch(err){loading=null;variant="procedural";show();throw err;}
      }
      show();
    },
    update({billow,flutter,sheet,t,dt,cadence,speed}){
      if(pedalled()){ride().update({dt,cadence,speed});return;}
      shapeSail(rig.main,billow,flutter,t,sheet);
      shapeSail(rig.jib,billow*0.8,flutter*0.8,t+1.3,sheet*0.8);
      rig.boomPivot.rotation.y=sheet;
      rig.pennant.rotation.z=Math.sin(t*8)*0.25;
    }
  };
  paint();
  show();
  return B;
}
