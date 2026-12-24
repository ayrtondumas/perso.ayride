import * as THREE from "three";

const VERT=/* glsl */`
varying vec2 vUv;
void main(){vUv=uv;gl_Position=vec4(position.xy,0.0,1.0);}
`;

// The illustrated look: aerial perspective from the depth buffer, ink on creases and silhouettes, then a warm/cool
// grade, vignette and grain. Haze and ink work in linear HDR, the grade after tone mapping.
const FRAG=/* glsl */`
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform vec2 uTexel;
uniform float uLogFC;
uniform mat4 uProjInv;
uniform mat4 uViewInv;
uniform vec3 uCamPos;
uniform vec3 uHor;
uniform vec3 uSun;
uniform vec3 uSunDir;
uniform float uGround;
uniform float uTime;
uniform float uStyle;
varying vec2 vUv;

float distAt(vec2 uv){return exp2(texture2D(tDepth,uv).x*2.0/uLogFC)-1.0;}
float lumaOf(vec3 c){return dot(c/(1.0+c),vec3(0.299,0.587,0.114));}
vec3 tap(vec2 uv){return texture2D(tColor,uv).rgb;}
// FXAA (the classic console variant) on the HDR colour, using tone-mapped luma.
vec3 fxaa(vec2 uv){
  vec3 m=tap(uv);
  float nw=lumaOf(tap(uv+vec2(-1.0,-1.0)*uTexel)),ne=lumaOf(tap(uv+vec2(1.0,-1.0)*uTexel));
  float sw=lumaOf(tap(uv+vec2(-1.0,1.0)*uTexel)),se=lumaOf(tap(uv+vec2(1.0,1.0)*uTexel)),lm=lumaOf(m);
  float lo=min(lm,min(min(nw,ne),min(sw,se))),hi=max(lm,max(max(nw,ne),max(sw,se)));
  vec2 dir=vec2(-((nw+ne)-(sw+se)),(nw+sw)-(ne+se));
  float reduce=max((nw+ne+sw+se)*0.03125,1.0/128.0),rcp=1.0/(min(abs(dir.x),abs(dir.y))+reduce);
  dir=clamp(dir*rcp,-8.0,8.0)*uTexel;
  vec3 a=0.5*(tap(uv+dir*(1.0/3.0-0.5))+tap(uv+dir*(2.0/3.0-0.5)));
  vec3 b=a*0.5+0.25*(tap(uv-dir*0.5)+tap(uv+dir*0.5));
  float lb=lumaOf(b);
  return lb<lo||lb>hi?a:b;
}
float hash(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}

void main(){
  vec3 col=fxaa(vUv);
  float raw=texture2D(tDepth,vUv).x;
  bool sky=raw>0.99999;
  float w=distAt(vUv);
  vec4 clip=vec4(vUv*2.0-1.0,1.0,1.0),view=uProjInv*clip;
  vec3 dir=normalize((uViewInv*vec4(view.xyz/view.w,0.0)).xyz);
  vec3 fwd=normalize((uViewInv*vec4(0.0,0.0,-1.0,0.0)).xyz);
  float d=w/max(0.05,dot(dir,fwd));
  if(!sky&&uStyle>0.5){
    // Ink: second difference of inverse depth, which is linear across any plane in screen space, so flat ground
    // and water (even at grazing angles) stay clean and only silhouettes and creases are inked.
    float iw=1.0/w,l=1.0/distAt(vUv-vec2(uTexel.x,0.0)),r=1.0/distAt(vUv+vec2(uTexel.x,0.0)),u=1.0/distAt(vUv+vec2(0.0,uTexel.y)),b=1.0/distAt(vUv-vec2(0.0,uTexel.y));
    float lap=abs(l+r+u+b-4.0*iw)/iw;
    float ink=smoothstep(0.02,0.07,lap)*(1.0-smoothstep(150.0,1200.0,d));
    col*=1.0-0.7*ink;
    // Aerial perspective: denser low down, warmer toward the sun. Past a few km it turns blue-grey and thinner, so
    // distant mountains stay visible as cool silhouettes instead of melting into the horizon colour.
    float y=uCamPos.y+dir.y*d*0.5-uGround;
    float density=0.000055*exp(-max(0.0,y)/900.0);
    float haze=1.0-exp(-d*density);
    float toSun=pow(max(0.0,dot(dir,uSunDir)),6.0);
    vec3 air=mix(uHor,uSun,0.35*toSun)*1.05;
    float far=smoothstep(6000.0,20000.0,d);
    air=mix(air,vec3(0.58,0.68,0.84)*dot(air,vec3(0.3,0.5,0.2))*1.1,0.65*far);
    col=mix(col,air,clamp(haze,0.0,mix(0.85,0.55,far)));
  }
  gl_FragColor=vec4(col,1.0);
  #include <tonemapping_fragment>
  if(uStyle>0.5){
    vec3 c=gl_FragColor.rgb;
    float lum=dot(c,vec3(0.2126,0.7152,0.0722));
    c=mix(vec3(lum),c,1.12);
    c+=vec3(-0.004,0.0,0.012)*(1.0-smoothstep(0.0,0.35,lum));
    c*=mix(vec3(1.0),vec3(1.04,1.01,0.95),smoothstep(0.45,1.0,lum));
    c=c*c*(3.0-2.0*c)*0.22+c*0.78;
    vec2 q=vUv-0.5;
    c*=1.0-0.28*dot(q,q)*1.6;
    c+=(hash(vUv*vec2(1733.0,977.0)+fract(uTime))-0.5)*0.018;
    gl_FragColor.rgb=clamp(c,0.0,1.0);
  }
  #include <colorspace_fragment>
}
`;

export function createPost(renderer){
  // No MSAA here: multisampled depth is not resolved into the depth texture the ink and haze need, so the
  // pass anti-aliases with FXAA instead.
  const target=new THREE.WebGLRenderTarget(1,1,{type:THREE.HalfFloatType,samples:0});
  target.depthTexture=new THREE.DepthTexture(1,1,THREE.FloatType);
  const material=new THREE.ShaderMaterial({
    vertexShader:VERT,fragmentShader:FRAG,depthTest:false,depthWrite:false,toneMapped:true,
    uniforms:{
      tColor:{value:target.texture},tDepth:{value:target.depthTexture},uTexel:{value:new THREE.Vector2()},
      uLogFC:{value:1},uProjInv:{value:new THREE.Matrix4()},uViewInv:{value:new THREE.Matrix4()},uCamPos:{value:new THREE.Vector3()},
      uHor:{value:new THREE.Color()},uSun:{value:new THREE.Color()},uSunDir:{value:new THREE.Vector3(0,1,0)},
      uGround:{value:0},uTime:{value:0},uStyle:{value:1}
    }
  });
  const quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2),material),screen=new THREE.Scene(),ortho=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
  quad.frustumCulled=false;screen.add(quad);
  const U=material.uniforms;
  return{
    enabled:true,
    setSize(w,h){target.setSize(w,h);U.uTexel.value.set(1/w,1/h);},
    // `mood` gives the sky's horizon/sun colours and sun direction; `ground` the typical terrain height (haze floor).
    render(scene,camera,{mood,ground=0,t=0}){
      if(!this.enabled){renderer.setRenderTarget(null);renderer.render(scene,camera);return;}
      renderer.setRenderTarget(target);
      renderer.render(scene,camera);
      renderer.setRenderTarget(null);
      U.uLogFC.value=2/(Math.log(camera.far+1)/Math.LN2);
      U.uProjInv.value.copy(camera.projectionMatrixInverse);
      U.uViewInv.value.copy(camera.matrixWorld);
      U.uCamPos.value.setFromMatrixPosition(camera.matrixWorld);
      U.uHor.value.copy(mood.hor);U.uSun.value.copy(mood.sun);U.uSunDir.value.copy(mood.sunDir).normalize();
      U.uGround.value=ground;U.uTime.value=t;
      renderer.render(screen,ortho);
    }
  };
}
