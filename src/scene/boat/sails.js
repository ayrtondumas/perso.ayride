import * as THREE from "three";
import {lerp} from "../../state.js";

export function sailMesh({head,tack,clew,pivot},N,M){
  const g=new THREE.BufferGeometry();
  g.setAttribute("position",new THREE.BufferAttribute(new Float32Array((N+1)*(M+1)*3),3));
  const idx=[];
  for(let i=0;i<N;i++)for(let j=0;j<M;j++){
    const a=i*(M+1)+j,b=a+1,c=a+M+1,d=c+1;idx.push(a,c,b,b,c,d);
  }
  g.setIndex(idx);
  const m=new THREE.Mesh(g);
  m.frustumCulled=false;m.castShadow=true;
  m.userData={head,tack,clew,pivot,N,M,swung:clew.clone()};
  return m;
}

// The clew swings to leeward around `pivot`; the sail billows along the chord normal.
export function shapeSail(m,billow,flutter,t,angle){
  const {head,tack,clew,pivot,N,M,swung}=m.userData,p=m.geometry.attributes.position.array;
  const rx=clew.x-pivot.x,rz=clew.z-pivot.y,c=Math.cos(angle),s=Math.sin(angle);
  swung.set(pivot.x+rx*c+rz*s,clew.y,pivot.y+(-rx*s+rz*c));
  const chx=swung.x-tack.x,chz=swung.z-tack.z,cl=Math.hypot(chx,chz)||1;
  const nx=chz/cl,nz=-chx/cl;
  let k=0;
  for(let i=0;i<=N;i++){
    const u=i/N;
    for(let j=0;j<=M;j++){
      const v=j/M;
      const ex=lerp(tack.x,swung.x,v),ey=lerp(tack.y,swung.y,v),ez=lerp(tack.z,swung.z,v);
      const off=billow*Math.pow(Math.sin(Math.PI*u),0.6)*Math.sin(Math.PI*v)+flutter*u*v*Math.sin(t*(7+i*0.7)+j*1.7+i*1.1);
      p[k++]=lerp(head.x,ex,u)+nx*off;
      p[k++]=lerp(head.y,ey,u);
      p[k++]=lerp(head.z,ez,u)+nz*off;
    }
  }
  m.geometry.attributes.position.needsUpdate=true;
  m.geometry.computeVertexNormals();
}
