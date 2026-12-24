export const WATER_VERT=/* glsl */`
#include <common>
#include <fog_pars_vertex>
#include <logdepthbuf_pars_vertex>
#define WAVES 8
uniform vec4 uWaveA[WAVES];
uniform vec4 uWaveB[WAVES];
uniform float uTime;
uniform float uAmp;
uniform float uChoppy;
uniform sampler2D uShore;
uniform vec4 uShoreRect;
uniform mat4 uTexMatrix;
uniform sampler2D uWake;
uniform float uWakeSize;
uniform float uWakeHeight;
varying vec3 vWorld;
varying vec3 vNormalW;
varying float vFoam;
varying float vShore;
varying float vHeight;
varying vec4 vReflCoord;

void main(){
  vec4 wp=modelMatrix*vec4(position,1.0);
  vec2 xz=wp.xz;
  float shore=texture2D(uShore,(xz-uShoreRect.xy)/uShoreRect.zw).r;
  float dist=length(xz-cameraPosition.xz);
  float shoreFade=mix(0.15,1.0,smoothstep(0.0,140.0,shore));
  vec3 disp=vec3(0.0);
  vec3 n=vec3(0.0,1.0,0.0);
  float jxx=1.0,jzz=1.0,jxz=0.0;
  for(int i=0;i<WAVES;i++){
    vec4 a=uWaveA[i];
    vec4 b=uWaveB[i];
    float A=a.w*uAmp*shoreFade*(1.0-smoothstep(b.w*8.0,b.w*24.0,dist));
    if(A<=0.0)continue;
    float th=a.z*dot(a.xy,xz)-b.x*uTime+b.z;
    float s=sin(th),c=cos(th),Q=b.y*uChoppy,wa=a.z*A;
    disp+=vec3(Q*A*a.x*c,A*s,Q*A*a.y*c);
    n-=vec3(a.x*wa*c,Q*wa*s,a.y*wa*c);
    jxx-=Q*wa*a.x*a.x*s;
    jzz-=Q*wa*a.y*a.y*s;
    jxz-=Q*wa*a.x*a.y*s;
  }
  float near=1.0-smoothstep(60.0,120.0,dist);
  if(near>0.0){
    float e=0.7;
    vec2 uv=xz/uWakeSize,o1=vec2(e,0.0)/uWakeSize,o2=vec2(0.0,e)/uWakeSize;
    float h0=(texture2D(uWake,uv).b*2.0+texture2D(uWake,uv+o1*0.5).b+texture2D(uWake,uv-o1*0.5).b+texture2D(uWake,uv+o2*0.5).b+texture2D(uWake,uv-o2*0.5).b)/6.0;
    float hx=texture2D(uWake,uv+o1).b-texture2D(uWake,uv-o1).b,hz=texture2D(uWake,uv+o2).b-texture2D(uWake,uv-o2).b;
    float a=uWakeHeight*near;
    disp.y-=h0*a-texture2D(uWake,uv).g*0.03*near;
    n.x+=hx/(2.0*e)*a*0.7;n.z+=hz/(2.0*e)*a*0.7;
  }
  wp.xyz+=disp;
  vWorld=wp.xyz;
  vNormalW=normalize(n);
  vFoam=clamp((0.74-(jxx*jzz-jxz*jxz))*2.4,0.0,1.0);
  vShore=shore;
  vHeight=disp.y;
  vReflCoord=uTexMatrix*vec4(xz.x,modelMatrix[3].y,xz.y,1.0);
  vec4 mvPosition=viewMatrix*wp;
  gl_Position=projectionMatrix*mvPosition;
  #include <logdepthbuf_vertex>
  #include <fog_vertex>
}`;

export const WATER_FRAG=/* glsl */`
#include <common>
#include <fog_pars_fragment>
#include <logdepthbuf_pars_fragment>
uniform vec3 uDeep;
uniform vec3 uShallow;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uSkyTop;
uniform vec3 uSkyHor;
uniform vec3 uFoamColor;
uniform float uTime;
uniform float uAmp;
uniform float uReflect;
uniform float uWakeOpacity;
uniform vec3 uAerColor;
uniform sampler2D uNormals;
uniform sampler2D uReflection;
uniform sampler2D uShore;
uniform vec4 uShoreRect;
uniform sampler2D uWake;
uniform float uWakeSize;
varying vec3 vWorld;
varying vec3 vNormalW;
varying float vFoam;
varying float vShore;
varying float vHeight;
varying vec4 vReflCoord;

float hash2(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float vnoise(vec2 p){
  vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
  return mix(mix(hash2(i),hash2(i+vec2(1,0)),f.x),mix(hash2(i+vec2(0,1)),hash2(i+1.0),f.x),f.y);
}
vec2 h22(vec2 p){p=vec2(dot(p,vec2(127.1,311.7)),dot(p,vec2(269.5,183.3)));return fract(sin(p)*43758.5453);}
float worley(vec2 p,float t){
  vec2 i=floor(p),f=fract(p);float d=1.0;
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
    vec2 g=vec2(x,y),o=h22(i+g);o=0.5+0.42*sin(t+6.2831*o);
    d=min(d,length(g+o-f));
  }
  return d;
}
vec3 skyColor(vec3 d){
  float h=clamp(d.y,0.0,1.0),s=max(dot(d,uSunDir),0.0);
  return mix(uSkyHor,uSkyTop,pow(h,0.55))+uSunColor*(pow(s,6.0)*0.22+pow(s,48.0)*0.4);
}

void main(){
  #include <logdepthbuf_fragment>
#ifdef LAKE_MASK
  vec2 lakeUv=(vWorld.xz-uShoreRect.xy)/uShoreRect.zw;
  if(lakeUv.x<0.0||lakeUv.y<0.0||lakeUv.x>1.0||lakeUv.y>1.0||texture2D(uShore,lakeUv).r<0.0)discard;
#endif
  vec3 V=normalize(cameraPosition-vWorld);
  vec2 lp=mod(vWorld.xz,256.0);
  float dist=length(cameraPosition-vWorld);
  float shallow=1.0-smoothstep(4.0,160.0,vShore);
  vec3 body=mix(uDeep,uShallow,shallow*0.85);
  float light=0.35+0.65*max(uSunDir.y*3.0,0.2);
  vec2 wake=texture2D(uWake,vWorld.xz/uWakeSize).rg;
  float wk=wake.r,aer=wake.g;
#ifdef STYLIZED
  vec3 N=normalize(cross(dFdx(vWorld),dFdy(vWorld)));
  if(N.y<0.0)N=-N;
  N=normalize(mix(N,vNormalW,smoothstep(80.0,600.0,dist)));
  float NdV=max(dot(N,V),0.0);
  vec3 R=reflect(-V,N);R.y=abs(R.y);
  float l=dot(N,normalize(uSunDir+vec3(0.0,0.8,0.0)));
  vec3 col=body*(l>0.97?1.18:(l>0.88?1.0:0.84))*light;
  col=mix(col,skyColor(R),floor((0.02+0.98*pow(1.0-NdV,5.0))*4.0)/4.0*0.8);
  col+=uSunColor*step(0.992,max(dot(R,uSunDir),0.0))*0.9;
  float fn=vnoise(lp*0.6+uTime*0.25);
  float foam=step(0.5,vFoam*(0.55+fn))+(1.0-step(8.0+5.0*fn,vShore))+step(0.42,wk*(0.7+fn*0.6));
  col=mix(col,uAerColor,step(0.25,aer)*0.6*uWakeOpacity);
  col=mix(col,uFoamColor,clamp(foam,0.0,1.0)*0.9);
#else
  vec3 d1=texture2D(uNormals,vWorld.xz/31.0+uTime*vec2(0.021,0.013)).xyz*2.0-1.0;
  vec3 d2=texture2D(uNormals,vWorld.xz/9.7+uTime*vec2(-0.017,0.031)).xyz*2.0-1.0;
  float detail=(0.5+0.3*uAmp)*(1.0-smoothstep(150.0,2500.0,dist))*(1.0+wk*1.6+aer*0.8);
  vec3 N=normalize(vNormalW+vec3(d1.x+d2.x,0.0,d1.y+d2.y)*detail*0.35);
  float NdV=max(dot(N,V),0.0);
  vec3 R=reflect(-V,N);R.y=abs(R.y);
  vec3 refl=skyColor(R);
  if(uReflect>0.5)refl=texture2D(uReflection,vReflCoord.xy/vReflCoord.w+N.xz*0.05).rgb;
  float F=0.02+0.98*pow(1.0-NdV,5.0);
  float crestLight=pow(clamp(vHeight/(uAmp*1.4+0.01)*0.5+0.5,0.0,1.0),3.0)*pow(1.0-NdV,2.0);
  body+=uShallow*crestLight*0.5;
  vec3 col=mix(body*light,refl,F);
  float sp=max(dot(R,uSunDir),0.0);
  col+=uSunColor*(pow(sp,900.0)*12.0+pow(sp,90.0)*0.3);
  float fn=vnoise(lp*0.9+uTime*0.3)*0.6+vnoise(lp*3.1-uTime*0.2)*0.4;
  float crest=smoothstep(0.35,0.9,vFoam*(0.6+fn));
  float surf=(1.0-smoothstep(0.0,22.0,vShore))*smoothstep(0.35,0.7,fn+0.25*sin(vShore*0.6-uTime*1.4));
  col=mix(col,uFoamColor*light,clamp(crest+surf,0.0,1.0)*0.85);
  float cells=1.0-worley(lp*2.9,uTime*0.5)*0.75-worley(lp*7.5,uTime*0.8)*0.45;
  float wakeFoam=smoothstep(0.3,0.7,wk*1.3+cells*0.55-0.3)*smoothstep(0.02,0.16,wk);
  vec3 foamLit=uFoamColor*(0.9+0.5*max(uSunDir.y,0.0))+uSunColor*0.12;
  vec3 aerated=mix(uShallow,uAerColor,0.6)*(0.75+0.45*light);
  col=mix(col,aerated,smoothstep(0.04,0.55,aer)*0.8*uWakeOpacity);
  col=mix(col,foamLit,clamp(wakeFoam*0.92*uWakeOpacity,0.0,1.0));
#endif
  gl_FragColor=vec4(col,1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;
