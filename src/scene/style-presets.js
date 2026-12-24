import * as THREE from "three";

export const STYLE_IDS=["realistic","stylized"];

export const STYLES={
  realistic:{
    toneMapping:THREE.ACESFilmicToneMapping,exposure:0.42,
    reflections:true,shadows:true,stylized:false,
    hemi:0.35,sun:2.6,envIntensity:1,
    fog:{region:[1500,26000],sea:[300,9000]},
    hull:{bottom:"#6e1f22",boot:"#1f2c44",top:"#f3f0e8",cove:"#1f2c44"}
  },
  stylized:{
    toneMapping:THREE.NoToneMapping,exposure:1,
    reflections:false,shadows:false,stylized:true,
    hemi:1.7,sun:3.6,envIntensity:0.35,
    fog:{region:[600,18000],sea:[70,640]},
    hull:{bottom:"#5b3a24",boot:"#f2ead8",top:"#9a6339",cove:"#f2ead8"}
  }
};

export function boatMaterials(style){
  const s=STYLES[style];
  if(s.stylized){
    const flat=(color,o={})=>new THREE.MeshStandardMaterial({color,flatShading:true,roughness:0.85,metalness:0,...o});
    return{
      hull:flat(0xffffff,{side:THREE.DoubleSide}),deck:flat(0xdcb683,{side:THREE.DoubleSide}),well:flat(0x5b3a24,{side:THREE.BackSide}),cabin:flat(0xf2ead8),trim:flat(0x5b3a24),
      metal:flat(0xe9e2d0),rigging:flat(0x3a3a3a),window:flat(0x22313b),keel:flat(0x3b2a1e),
      sail:flat(0xf6efe0,{side:THREE.DoubleSide}),jib:flat(0xe9dcc3,{side:THREE.DoubleSide}),
      rod:flat(0x2c2c2c),bobber:flat(0xe0493e,{emissive:0x400a05}),pennant:flat(0xe0493e),cushion:flat(0x2f5d7c),
      pontoon:flat(0xffffff,{vertexColors:true}),pad:flat(0x55c7b6),frame:flat(0xe6e8ea),chain:flat(0x2a2a2a),paddle:flat(0x2b2d31),saddle:flat(0x1d1d1f),
      shirt:flat(0xf2741f),shorts:flat(0xd9c9a3),skin:flat(0xdcab8c),hair:flat(0x3b2a20),shoe:flat(0xf4f4f4),model:null
    };
  }
  const std=(color,o={})=>new THREE.MeshStandardMaterial({color,roughness:0.6,metalness:0,...o});
  const gel=(color,o={})=>new THREE.MeshPhysicalMaterial({color,roughness:0.3,clearcoat:1,clearcoatRoughness:0.08,...o});
  return{
    hull:gel(0xffffff,{side:THREE.DoubleSide}),deck:std(0xa57c52,{roughness:0.8,side:THREE.DoubleSide}),well:std(0xe8e4da,{side:THREE.BackSide,roughness:0.7}),cabin:gel(0xf1eee6),trim:std(0x8a5a34,{roughness:0.5}),
    metal:std(0xd4d8dc,{metalness:0.95,roughness:0.25}),rigging:std(0x2a2c2e,{metalness:0.6,roughness:0.4}),
    window:std(0x0f1a22,{roughness:0.05,metalness:0.3}),keel:std(0x24272b,{roughness:0.5,metalness:0.4}),
    sail:std(0xf4f1ea,{side:THREE.DoubleSide,roughness:0.75}),jib:std(0xece6da,{side:THREE.DoubleSide,roughness:0.75}),
    rod:std(0x1d1d1d,{roughness:0.4}),bobber:std(0xe0493e,{emissive:0x300805}),pennant:std(0xd63b31),cushion:std(0x1f4b6e,{roughness:0.9}),
    pontoon:new THREE.MeshPhysicalMaterial({color:0xffffff,vertexColors:true,roughness:0.45,clearcoat:0.6,clearcoatRoughness:0.3}),pad:std(0x4fc2b0,{roughness:0.9}),frame:std(0xe4e7ea,{roughness:0.3,metalness:0.6}),chain:std(0x1f1f1f,{metalness:0.8,roughness:0.4}),
    paddle:std(0x26282c,{roughness:0.5}),saddle:std(0x151517,{roughness:0.7}),
    shirt:std(0xf06a1a,{roughness:0.8}),shorts:std(0xd6c49c,{roughness:0.9}),skin:std(0xd9a585,{roughness:0.7}),
    hair:std(0x3a281d,{roughness:0.8}),shoe:std(0xf2f2f2,{roughness:0.6}),model:null
  };
}
