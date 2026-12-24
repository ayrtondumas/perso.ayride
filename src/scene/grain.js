import * as THREE from "three";

// Bumps a surface normal by a height field given per fragment (metres, any source): the screen-space derivative
// method (as three's bump map), so procedural heights work without a texture or tangents.
export const BUMP_PARS=/* glsl */`
vec3 bumpNormal(vec3 n,float h){
  vec3 sx=dFdx(-vViewPosition),sy=dFdy(-vViewPosition);
  vec2 dh=vec2(dFdx(h),dFdy(h));
  vec3 r1=cross(sy,n),r2=cross(n,sx);
  float det=dot(sx,r1);
  return normalize(abs(det)*n-sign(det)*(dh.x*r1+dh.y*r2));
}
`;

// Tileable grain: R a fine aggregate (blurred white noise), G a medium wear pattern, B large patches (both periodic
// value noise), each 0..1.
export function grainTexture(size=256,seed=3){
  let s=seed;const rnd=()=>(s=(s*16807)%2147483647)/2147483647;
  const white=Float32Array.from({length:size*size},rnd);
  const at=(a,x,y)=>a[((y+size)%size)*size+(x+size)%size];
  const periodic=cells=>{
    const g=Float32Array.from({length:cells*cells},rnd),v=(i,j)=>g[((j+cells)%cells)*cells+(i+cells)%cells];
    return(x,y)=>{
      const u=x/size*cells,w=y/size*cells,i=Math.floor(u),j=Math.floor(w),fx=u-i,fy=w-j,sx=fx*fx*(3-2*fx),sy=fy*fy*(3-2*fy);
      return(v(i,j)*(1-sx)+v(i+1,j)*sx)*(1-sy)+(v(i,j+1)*(1-sx)+v(i+1,j+1)*sx)*sy;
    };
  };
  const mid=[periodic(16),periodic(32)],big=[periodic(4),periodic(8)],data=new Uint8Array(size*size*4);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    let f=0;for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++)f+=at(white,x+dx,y+dy)*(dx||dy?1:2);
    const k=(y*size+x)*4;
    data[k]=Math.min(255,f/10*255);
    data[k+1]=(0.65*mid[0](x,y)+0.35*mid[1](x,y))*255;
    data[k+2]=(0.6*big[0](x,y)+0.4*big[1](x,y))*255;
    data[k+3]=255;
  }
  const t=new THREE.DataTexture(data,size,size);
  t.wrapS=t.wrapT=THREE.RepeatWrapping;t.generateMipmaps=true;
  t.minFilter=THREE.LinearMipmapLinearFilter;t.magFilter=THREE.LinearFilter;t.anisotropy=8;t.needsUpdate=true;
  return t;
}
