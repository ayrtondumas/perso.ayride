import * as THREE from "three";
import {GLTFLoader} from "three/examples/jsm/loaders/GLTFLoader.js";
import {BOW_Z,STERN_Z} from "./procedural.js";
import {asset} from "../../asset.js";

export const MODEL_URL=asset("models/kenney/boat-sail-a.glb");
const BOTTOM_Y=-0.5;

// Fits the model's hull to the procedural hull's length, bow toward -z, and hides its rigid sail.
export async function loadModelHull(url=MODEL_URL,{bowToward=1}={}){
  const gltf=await new GLTFLoader().loadAsync(url);
  const root=gltf.scene;
  root.getObjectByName("sail")?.removeFromParent();
  const box=new THREE.Box3().setFromObject(root);
  const size=box.getSize(new THREE.Vector3());
  const s=(STERN_Z-BOW_Z)/size.z;
  const wrap=new THREE.Group(),inner=new THREE.Group();
  inner.add(root);
  inner.scale.setScalar(s);
  inner.rotation.y=bowToward>0?Math.PI:0;
  const c=box.getCenter(new THREE.Vector3());
  root.position.set(-c.x,-box.min.y,-c.z);
  inner.position.set(0,BOTTOM_Y,(BOW_Z+STERN_Z)/2);
  wrap.add(inner);
  const originals=new Map();
  wrap.traverse(o=>{if(o.isMesh){o.castShadow=o.receiveShadow=true;originals.set(o,o.material);}});
  return{
    group:wrap,
    setStylized(on){
      originals.forEach((mat,mesh)=>{
        if(!on){mesh.material=mat;return;}
        if(!mesh.userData.flat){mesh.userData.flat=mat.clone();mesh.userData.flat.flatShading=true;mesh.userData.flat.roughness=0.9;}
        mesh.material=mesh.userData.flat;
      });
    }
  };
}
