import * as THREE from "three";

const flat=(c,o={})=>new THREE.MeshStandardMaterial({color:c,flatShading:true,roughness:0.9,...o});

function makeIsland(withLight){
  const g=new THREE.Group();
  const sand=new THREE.Mesh(new THREE.CylinderGeometry(14,21,2.4,9,1),flat(0xe6d19b));sand.position.y=-0.3;g.add(sand);
  const hill=new THREE.Mesh(new THREE.ConeGeometry(11.5,10,7,1),flat(0x4c9a5c));hill.position.y=4.5;hill.rotation.y=Math.random()*6;g.add(hill);
  const n=withLight?5:10;
  for(let i=0;i<n;i++){
    const a=Math.random()*Math.PI*2,r=withLight?5+Math.random()*5:3+Math.random()*7.5;
    const tr=new THREE.Mesh(new THREE.ConeGeometry(1.0,3.2,6),flat(0x2d6e3e));
    tr.position.set(Math.cos(a)*r,-0.5+10*(1-r/11.5)+1.1,Math.sin(a)*r);g.add(tr);
  }
  if(withLight){
    const y0=9.4;
    [[0xf4f1ea,0],[0xd8453a,3],[0xf4f1ea,6]].forEach(s=>{
      const c=new THREE.Mesh(new THREE.CylinderGeometry(1.1-s[1]*0.04,1.5-s[1]*0.04,3,8),flat(s[0]));
      c.position.y=y0+1.5+s[1];g.add(c);
    });
    const gal=new THREE.Mesh(new THREE.CylinderGeometry(1.6,1.6,0.3,8),flat(0x303a42));gal.position.y=y0+9.2;g.add(gal);
    const lamp=new THREE.Mesh(new THREE.CylinderGeometry(0.8,0.8,1.5,8),new THREE.MeshBasicMaterial({color:0xffe9a0}));lamp.position.y=y0+10.1;g.add(lamp);
    const roof=new THREE.Mesh(new THREE.ConeGeometry(1.2,1.4,8),flat(0xd8453a));roof.position.y=y0+11.5;g.add(roof);
    const pivot=new THREE.Group();pivot.position.y=y0+10.1;
    const beam=new THREE.Mesh(new THREE.BoxGeometry(0.5,0.5,90),new THREE.MeshBasicMaterial({color:0xfff0b0,transparent:true,opacity:0.22,blending:THREE.AdditiveBlending,depthWrite:false}));
    beam.position.z=-45;pivot.add(beam);g.add(pivot);g.userData.beam=pivot;
  }
  return g;
}

export function createWorld({scene,frame,openSea,birds=true}){
  const islands=[];
  if(openSea){
    [[46,-250,true,1.0],[-70,-380,false,1.2],[85,-520,false,1.5]].forEach(c=>{
      const g=makeIsland(c[2]);g.position.set(c[0],-0.4,c[1]);g.scale.setScalar(c[3]);scene.add(g);islands.push(g);
    });
  }

  const cloudMat=new THREE.MeshStandardMaterial({color:0xffffff,flatShading:true,roughness:1,transparent:true,opacity:0.95});
  const clouds=new THREE.Group();scene.add(clouds);
  for(let i=0;i<9;i++){
    const c=new THREE.Group();
    for(let k=0;k<4;k++){
      const s=new THREE.Mesh(new THREE.IcosahedronGeometry(10+Math.random()*10,0),cloudMat);
      s.position.set(k*13-20,Math.random()*4,Math.random()*8);s.scale.y=0.5;c.add(s);
    }
    c.position.set(-380+Math.random()*760,70+Math.random()*50,-200-Math.random()*500);
    clouds.add(c);
  }

  const wingGeo=new THREE.BufferGeometry();
  wingGeo.setAttribute("position",new THREE.BufferAttribute(new Float32Array([0,0,0,1.5,0,0.35,0.25,0,-0.6]),3));
  wingGeo.computeVertexNormals();
  const gullMat=flat(0xffffff,{side:THREE.DoubleSide});
  const gulls=[];
  for(let i=0;i<(birds?5:0);i++){
    const g=new THREE.Group();
    const body=new THREE.Mesh(new THREE.SphereGeometry(0.22,6,5),gullMat);body.scale.set(0.7,0.7,1.8);g.add(body);
    const wr=new THREE.Mesh(wingGeo,gullMat),wl=new THREE.Mesh(wingGeo,gullMat);wl.scale.x=-1;
    g.add(wr,wl);
    g.userData={wr,wl,a:Math.random()*6.28,R:12+Math.random()*16,cx:(Math.random()-0.5)*40,cz:-34-Math.random()*30,h:9+Math.random()*7,sp:0.35+Math.random()*0.25,ph:Math.random()*6};
    frame.add(g);gulls.push(g);
  }

  return{
    setClouds(on){clouds.visible=on;},
    update({dt,t,wind,hor}){
      cloudMat.color.copy(hor).lerp(new THREE.Color(0xffffff),0.55);
      clouds.position.set(frame.position.x,0,frame.position.z);
      clouds.rotation.y=frame.rotation.y;
      clouds.children.forEach(c=>{
        c.position.z+=2.5*dt;
        if(c.position.z>120){c.position.z=-700;c.position.x=-380+Math.random()*760;}
      });
      islands.forEach(g=>{
        if(g.position.z-frame.position.z>70){
          g.position.x=frame.position.x+(Math.random()<0.5?-1:1)*(50+Math.random()*70);
          g.position.z=frame.position.z-520-Math.random()*120;
          g.scale.setScalar(0.9+Math.random()*0.7);
        }
        if(g.userData.beam)g.userData.beam.rotation.y=t*0.9;
      });
      gulls.forEach(g=>{
        const u=g.userData;u.a+=dt*u.sp;
        g.position.set(u.cx+Math.cos(u.a)*u.R,u.h+Math.sin(u.a*2+u.ph)*1.5,u.cz+Math.sin(u.a)*u.R);
        g.rotation.y=Math.atan2(Math.sin(u.a),-Math.cos(u.a));
        g.rotation.z=-0.25;
        const f=Math.sin(t*(3.2+wind*2)+u.ph)*0.5;
        u.wr.rotation.z=f;u.wl.rotation.z=-f;
      });
    }
  };
}
