import * as THREE from "three";
import {decodeBuildings3d} from "./buildings3d-format.js";
import {BUMP_PARS} from "./grain.js";

const CHUNK=400,SINK=0.3;

const FACADE_PARS=/* glsl */`
varying vec4 vBuild;
varying vec3 vBWorld;
varying vec3 vBLocal;
uniform float uDatum;
float bhash(float n){return fract(sin(n*91.3458)*47453.5453);}
vec3 srgb(vec3 c){return pow(c,vec3(2.2));}
vec3 pick4(float s,vec3 a,vec3 b,vec3 c,vec3 d){return s<0.25?a:s<0.5?b:s<0.75?c:d;}
vec3 pick8(float s,vec3 a,vec3 b,vec3 c,vec3 d,vec3 e,vec3 f,vec3 g,vec3 h){return s<0.5?pick4(s*2.0,a,b,c,d):pick4(s*2.0-1.0,e,f,g,h);}
// Anti-aliased step and band: edges blurred over about a pixel (w, from fwidth of the unwrapped coordinate).
float aStep(float e,float x,float w){return smoothstep(e-w,e+w,x);}
float aBand(float lo,float hi,float x,float w){return aStep(lo,x,w)*(1.0-aStep(hi,x,w));}
float bnoise(vec2 p){
  vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
  float a=bhash(i.x+i.y*57.0),b=bhash(i.x+1.0+i.y*57.0),c=bhash(i.x+(i.y+1.0)*57.0),d=bhash(i.x+1.0+(i.y+1.0)*57.0);
  return mix(mix(a,b,f.x),mix(c,d,f.x),f.y);
}
`;

// Each building gets its own style from its seed, height and altitude. Low down: Lavaux-style village houses in warm
// plaster (off-white, cream, grey, sand, the odd ochre or pink), many on a stone cellar floor, irregular window bays
// with stone surrounds and louvred shutters, a few with a wooden upper floor. Higher up (750-1100 m) small buildings
// turn into chalets: a masonry base under dark log walls with small red or green shuttered windows, some barns of
// vertical boards with hardly any. Tiled roofs low down, grey or shingle up high. Patterns use building-local coordinates: world ones
// (~10 km) are too coarse in float32 for metre-scale detail.
const FACADE=/* glsl */`
  vec3 bN=normalize(cross(dFdx(vBLocal),dFdy(vBLocal)));
  float base=vBuild.x,kind=vBuild.y,seed=vBuild.z,H=vBuild.w,hb=vBWorld.y-base,alt=vBWorld.y+uDatum;
  float s1=bhash(seed*13.0),s2=bhash(seed*29.0),s3=bhash(seed*47.0),s4=bhash(seed*61.0),s5=bhash(seed*83.0);
  bool house=kind<0.5;
#ifdef RIVIERA
  float alpine=0.0;
#else
  float alpine=smoothstep(750.0,1100.0,alt-hb+(s4-0.5)*250.0);
#endif
  bool chalet=house&&H<15.0&&s3<alpine*0.92,barn=chalet&&H<9.0&&s1>0.72;
  float bGlass=0.0,bH=0.0;
  vec3 col;
  if(bN.y>0.3){
    vec3 roofCol=srgb(chalet||alpine>0.6?pick4(s1,vec3(0.36,0.36,0.38),vec3(0.42,0.33,0.26),vec3(0.50,0.50,0.52),vec3(0.33,0.26,0.20))
      :pick8(s1,vec3(0.56,0.32,0.22),vec3(0.50,0.28,0.20),vec3(0.44,0.30,0.24),vec3(0.60,0.37,0.25),vec3(0.47,0.33,0.27),vec3(0.53,0.30,0.21),vec3(0.38,0.30,0.27),vec3(0.36,0.37,0.40)));
#ifdef RIVIERA
    roofCol=srgb(pick4(s1,vec3(0.72,0.38,0.24),vec3(0.66,0.33,0.21),vec3(0.78,0.46,0.30),vec3(0.62,0.37,0.27)));
    vec3 terrace=srgb(pick4(s3,vec3(0.80,0.76,0.68),vec3(0.74,0.71,0.66),vec3(0.70,0.52,0.40),vec3(0.84,0.82,0.78)));
#else
    vec3 terrace=vec3(0.46,0.46,0.44);
#endif
    if(kind>1.5&&kind<2.5)roofCol=vec3(0.48,0.49,0.50);
    if(bN.y>0.97){
      col=terrace*(0.9+0.1*bhash(floor(vBLocal.x*2.0)+floor(vBLocal.z*2.0)*57.0));
    }else{
      vec2 sd=normalize(bN.xz+vec2(1e-5)),sr=vec2(-sd.y,sd.x);
      float rows=dot(vBLocal.xz,sd)/0.33,cols=dot(vBLocal.xz,sr)/0.27+0.5*floor(rows);
      float aa=clamp(1.0-max(fwidth(rows),fwidth(cols))*1.2,0.0,1.0);
      float tile=(0.72+0.28*smoothstep(0.0,0.14,fract(rows)))*mix(0.9,1.0,smoothstep(0.0,0.07,fract(cols)));
      col=roofCol*mix(0.9,tile,aa)*(0.93+0.14*bhash(floor(rows)+floor(cols)*31.0)*aa)*(0.88+0.2*bnoise(vBLocal.xz*0.25+s2*40.0));
      bH=aa*(0.03*smoothstep(0.0,0.2,fract(rows))+0.01*smoothstep(0.0,0.1,fract(cols)));
    }
  }else{
#ifdef RIVIERA
RIVIERA_WALL
#else
    vec2 t=normalize(vec2(-bN.z,bN.x)+vec2(1e-5));
    float u=dot(vBLocal.xz,t);
    float baseH=chalet?2.2+0.8*s5:house&&s4>0.5?2.5+0.7*s5:0.0;
    vec3 wall=srgb(pick8(s2,vec3(0.94,0.91,0.87),vec3(0.92,0.89,0.82),vec3(0.90,0.86,0.78),vec3(0.84,0.82,0.79),
      vec3(0.89,0.83,0.69),vec3(0.83,0.67,0.45),vec3(0.90,0.80,0.75),vec3(0.86,0.80,0.71)));
    if(kind>0.5)wall=srgb(pick4(s2,vec3(0.88,0.86,0.82),vec3(0.84,0.80,0.72),vec3(0.80,0.79,0.77),vec3(0.90,0.84,0.70)));
    if(kind>2.5&&kind<3.5)wall=srgb(vec3(0.86,0.84,0.79));
    float aaW=clamp(1.0-max(fwidth(u),fwidth(hb))*4.0,0.0,1.0);
    bool wood=false;
    if(chalet&&hb>baseH){
      wood=true;
      vec3 w=srgb(pick4(s1,vec3(0.50,0.33,0.19),vec3(0.56,0.39,0.24),vec3(0.44,0.28,0.16),vec3(0.60,0.46,0.32)));
      float lane=barn?u/0.16:hb/0.2,pl=fract(lane),aaL=aaW*clamp(1.0-fwidth(lane)*2.5,0.0,1.0);
      wall=w*mix(0.88,(0.76+0.24*smoothstep(0.0,0.14,pl))*(0.88+0.24*bhash(floor(lane)+s2*31.0)),aaL);
      bH=aaL*(0.015*smoothstep(0.0,0.14,pl)+0.003*bnoise(vec2(u,hb)*vec2(barn?2.0:12.0,barn?12.0:2.0)));
    }else if(house&&s5>0.82&&H>7.0&&hb>max(4.5,H*0.5)){
      wood=true;
      float lane=u/0.14,pl=fract(lane),aaL=aaW*clamp(1.0-fwidth(lane)*2.5,0.0,1.0);
      wall=srgb(vec3(0.62,0.47,0.30))*mix(0.9,(0.8+0.2*smoothstep(0.0,0.12,pl))*(0.9+0.2*bhash(floor(lane))),aaL);
      bH=aaL*0.012*smoothstep(0.0,0.12,pl);
    }else if(hb<baseH){
      float rows=hb/0.34,cols=u/0.6+0.5*floor(rows);
      vec3 stone=srgb(vec3(0.70,0.66,0.58))*(0.78+0.3*bhash(floor(rows)*17.0+floor(cols)));
      float mortar=min(smoothstep(0.0,0.09,fract(rows)),smoothstep(0.0,0.06,fract(cols)));
      wall=mix(srgb(vec3(0.69,0.65,0.58)),mix(srgb(vec3(0.80,0.77,0.71)),stone,mortar),aaW);
      bH=aaW*(0.025*mortar+0.008*bnoise(vec2(u,hb)*5.0));
    }else{
      bH=0.0025*bnoise(vec2(u,hb)*7.0)+0.0012*bnoise(vec2(u,hb)*31.0);
    }
    float blot=bnoise(vec2(u,hb)*0.4+s3*60.0),damp=bnoise(vec2(u*1.8,hb*0.25)+s1*60.0);
    wall*=(0.9+0.16*blot)*(1.0-0.14*damp*(1.0-smoothstep(0.3,2.5,hb)));
    col=wall;
    if(kind<1.5||kind>2.5){
      float fh=chalet?2.5:2.75+0.4*s5,pw=chalet?2.3+0.7*s4:house?3.2+1.4*s4:3.0+0.4*s4;
      if(kind>2.5&&kind<3.5){fh=7.0;pw=4.0;}
      vec2 g=vec2(u/pw+s1*7.0,hb/fh),f=fract(g),cell=floor(g);
      float aa=clamp(1.0-max(fwidth(g.x),fwidth(g.y))*1.6,0.0,1.0);
      float ch=bhash(cell.x*7.13+cell.y*131.7+s3*91.0);
      float hw=chalet?0.14:0.15+0.06*s2,y0=chalet?0.4:0.3,y1=chalet?0.74:0.8;
      float on=step(0.9,hb)*step(house?0.16:0.04,ch);
      if(hb<baseH&&!chalet)on*=step(0.5,ch);
      if(barn)on*=step(0.8,ch);
      // Thin parts (frames, mullions, stone surrounds: a few cm) fade into the glass and wall before they shrink
      // under a pixel, so they never shimmer.
      vec2 wf=fwidth(g)*0.8;
      float thin=clamp(1.0-max(wf.x,wf.y)*28.0,0.0,1.0);
      float dx=abs(f.x-0.5),inY=aBand(y0,y1,f.y,wf.y),framed=chalet||wood?0.0:1.0;
      float surround=framed*thin*(1.0-aStep(hw+0.04,dx,wf.x))*aBand(y0-0.035,y1+0.035,f.y,wf.y)*on;
      float glass=(1.0-aStep(hw-0.025,dx,wf.x))*aBand(y0+0.025,y1-0.025,f.y,wf.y)*on;
      float frame=mix(glass,(1.0-aStep(hw,dx,wf.x))*inY*on,thin);
      float mull=glass*thin*max(1.0-aStep(0.012,dx,wf.x),1.0-aStep(0.01,abs(f.y-mix(y0,y1,0.62)),wf.y));
      float shutter=house&&!barn&&s4+0.3*ch>0.35?aStep(hw+0.04*framed,dx,wf.x)*(1.0-aStep(2.0*hw+0.04,dx,wf.x))*inY*on:0.0;
      vec3 shutterCol=srgb(chalet?pick4(s4,vec3(0.66,0.20,0.15),vec3(0.32,0.45,0.27),vec3(0.66,0.20,0.15),vec3(0.86,0.83,0.75))
        :pick8(s3,vec3(0.33,0.47,0.29),vec3(0.20,0.34,0.24),vec3(0.47,0.19,0.15),vec3(0.58,0.60,0.58),vec3(0.45,0.32,0.21),vec3(0.86,0.83,0.74),vec3(0.45,0.48,0.32),vec3(0.38,0.45,0.50)));
      shutterCol*=0.82+0.18*step(0.45,fract(hb/0.07));
      vec3 glassCol=vec3(0.08,0.10,0.13)+vec3(0.10,0.12,0.15)*f.y;
      vec3 frameCol=chalet?wall*0.7:srgb(vec3(0.93,0.92,0.88));
      vec3 detailed=mix(wall,srgb(vec3(0.83,0.80,0.73)),surround);
      detailed=mix(mix(mix(detailed,shutterCol,shutter),frameCol,frame),glassCol,glass*(1.0-mull));
      vec3 average=mix(wall,glassCol,0.08);
      col=mix(average,detailed,aa);
      bGlass=glass*(1.0-mull)*aa;
      bH+=aa*thin*(0.02*shutter-0.06*frame-0.08*glass*(1.0-mull)+0.015*surround);
    }
    col*=mix(0.72,1.0,smoothstep(0.0,1.4,hb));
#endif
  }
  diffuseColor.rgb=col;
`;


// The French Riviera (Nice, Antibes): plaster in ochre, yellow, rose, salmon, Nice red and cream, white surrounds
// and cornice, a darker plinth, tall windows (French windows with wrought-iron rails upstairs) with louvred shutters
// in Provençal greens and blues, some closed; shopfronts with awnings on the ground floor of town buildings; the
// tall seafront blocks white, every floor a balcony (slab, parapet) before a shaded loggia, some with awnings.
const RIVIERA_WALL=/* glsl */`
    vec2 t=normalize(vec2(-bN.z,bN.x)+vec2(1e-5));
    float u=dot(vBLocal.xz,t);
    bool block=kind>0.5&&kind<1.5||H>=26.0;
    vec3 wall=block?srgb(pick4(s2,vec3(0.94,0.93,0.89),vec3(0.91,0.88,0.81),vec3(0.89,0.87,0.84),vec3(0.95,0.89,0.77)))
      :srgb(pick8(s2,vec3(0.89,0.69,0.38),vec3(0.94,0.82,0.52),vec3(0.91,0.66,0.58),vec3(0.93,0.60,0.47),
        vec3(0.80,0.42,0.30),vec3(0.95,0.90,0.78),vec3(0.96,0.84,0.70),vec3(0.93,0.74,0.50)));
    if(kind>2.5&&kind<3.5)wall=srgb(vec3(0.90,0.84,0.72));
    vec3 trim=srgb(vec3(0.95,0.93,0.88));
    float aaW=clamp(1.0-max(fwidth(u),fwidth(hb))*4.0,0.0,1.0),wh=fwidth(hb);
    bH=0.0025*bnoise(vec2(u,hb)*7.0)+0.0012*bnoise(vec2(u,hb)*31.0);
    float blot=bnoise(vec2(u,hb)*0.4+s3*60.0),damp=bnoise(vec2(u*1.8,hb*0.25)+s1*60.0);
    wall*=(0.92+0.14*blot)*(1.0-0.12*damp*(1.0-smoothstep(0.3,2.5,hb)));
    if(!block)wall=mix(wall,wall*0.8,(1.0-aStep(0.9,hb,wh))*aaW);
    col=wall;
    if(kind<1.5||kind>2.5){
      bool shop=!house&&!block&&H>8.0&&s3>0.35;
      float fh=block?3.0:3.0+0.35*s5,pw=block?3.6+0.8*s4:2.4+0.8*s4;
      if(kind>2.5&&kind<3.5){fh=7.0;pw=4.0;}
      vec2 g=vec2(u/pw+s1*7.0,hb/fh),f=fract(g),cell=floor(g);
      float aa=clamp(1.0-max(fwidth(g.x),fwidth(g.y))*1.6,0.0,1.0);
      float ch=bhash(cell.x*7.13+cell.y*131.7+s3*91.0);
      vec2 wf=fwidth(g)*0.8;
      float thin=clamp(1.0-max(wf.x,wf.y)*28.0,0.0,1.0),dx=abs(f.x-0.5);
      vec3 glassCol=vec3(0.07,0.09,0.11)+vec3(0.10,0.12,0.15)*f.y;
      vec3 detailed=wall;
      float glass=0.0;
      // Openings are recessed: the view ray is followed a recess depth into the wall (par: shift in u and hb per metre),
      // landing on the glass or door if it is still inside the opening there, else on the recess's reveal.
      vec3 V=normalize(vBWorld-cameraPosition);
      vec2 par=vec2(dot(V.xz,t),V.y)/max(0.08,-dot(V,bN));
      if(block){
        float up=step(0.9,hb),bay=1.0-aStep(0.42,dx,wf.x);
        float slab=aBand(0.0,0.08,f.y,wf.y)*up,parapet=bay*aBand(0.08,0.38,f.y,wf.y)*up;
        float opening=bay*aBand(0.38,1.0,f.y,wf.y)*up;
        vec2 f2=g+par*1.3/vec2(pw,fh)-cell;
        float dx2=abs(f2.x-0.5),back=(1.0-aStep(0.42,dx2,wf.x))*aBand(0.08,1.0,f2.y,wf.y);
        float door=back*(1.0-aStep(0.3,dx2,wf.x))*(1.0-aStep(0.86,f2.y,wf.y));
        vec3 cavity=f2.y>1.0?wall*0.42:f2.y<0.08?wall*0.7:wall*0.58;
        float blind=opening*step(0.62,ch)*aBand(0.62,0.92,f.y,wf.y);
        vec3 canvas=srgb(pick4(ch*3.1,vec3(0.86,0.52,0.22),vec3(0.80,0.30,0.22),vec3(0.36,0.52,0.40),vec3(0.90,0.80,0.52)))*mix(1.0,0.86+0.14*step(0.5,fract(u/0.3)),thin);
        glass=opening*door*(1.0-blind);
        detailed=mix(wall,mix(cavity,wall*0.5,back),opening);
        detailed=mix(detailed,glassCol*0.7,glass);
        detailed=mix(detailed,canvas,blind);
        detailed=mix(detailed,trim,max(slab,parapet*0.85));
        glass*=0.5;
        bH+=aa*(0.04*slab+0.02*parapet-0.06*opening);
      }else if(shop&&cell.y<0.5){
        float pier=1.0-aStep(0.42,dx,wf.x),opening=pier*aBand(0.06,0.74,f.y,wf.y);
        vec2 f2=g+par*0.35/vec2(pw,fh)-cell;
        float back=(1.0-aStep(0.42,abs(f2.x-0.5),wf.x))*aBand(0.06,0.74,f2.y,wf.y);
        glass=opening*back;
        float awning=pier*aBand(0.76,0.93,f.y,wf.y)*step(0.4,ch);
        vec3 canvas=srgb(pick4(ch,vec3(0.62,0.20,0.18),vec3(0.20,0.34,0.30),vec3(0.86,0.82,0.70),vec3(0.24,0.30,0.46)));
        canvas*=mix(1.0,0.82+0.18*step(0.5,fract(u/0.35)),thin);
        detailed=mix(wall*0.85,f2.y>0.74?wall*0.5:wall*0.62,opening*(1.0-back));
        detailed=mix(mix(detailed,glassCol,glass),canvas,awning);
        bH+=aa*(0.03*awning-0.06*opening);
      }else{
        float french=cell.y>0.5&&s5>0.3?1.0:0.0;
        float hw=0.12+0.04*s2,y0=french>0.5?0.06:0.3,y1=0.8;
        float on=step(0.9,hb)*step(0.08,ch),closed=step(0.74,ch);
        float inY=aBand(y0,y1,f.y,wf.y);
        float surround=thin*(1.0-aStep(hw+0.07,dx,wf.x))*aBand(y0-0.05,y1+0.07,f.y,wf.y)*on;
        float opening=(1.0-aStep(hw-0.02,dx,wf.x))*aBand(y0+0.02,y1-0.02,f.y,wf.y)*on;
        float frame=mix(opening,(1.0-aStep(hw,dx,wf.x))*inY*on,thin);
        vec2 f2=g+par*0.22/vec2(pw,fh)-cell;
        float back=(1.0-aStep(hw-0.02,abs(f2.x-0.5),wf.x))*aBand(y0+0.02,y1-0.02,f2.y,wf.y);
        glass=opening*back;
        vec3 reveal=f2.y>y1-0.02?wall*0.48:f2.y<y0+0.02?trim*0.85:wall*0.66;
        float side=aStep(hw+0.07,dx,wf.x)*(1.0-aStep(2.0*hw+0.07,dx,wf.x))*inY*on*(1.0-closed);
        float louvre=0.8+0.2*step(0.45,fract(hb/0.06));
        vec3 shutterCol=srgb(pick8(s4,vec3(0.36,0.50,0.35),vec3(0.55,0.62,0.50),vec3(0.42,0.55,0.62),vec3(0.55,0.68,0.75),
          vec3(0.22,0.36,0.27),vec3(0.62,0.62,0.58),vec3(0.50,0.56,0.40),vec3(0.86,0.84,0.78)))*mix(1.0,louvre,thin);
        float rail=french*(1.0-aStep(hw+0.03,dx,wf.x))*aBand(y0,y0+0.26,f.y,wf.y)*on;
        detailed=mix(wall,trim,surround);
        detailed=mix(mix(mix(detailed,srgb(vec3(0.93,0.92,0.88)),frame),reveal,opening*(1.0-back)),glassCol+vec3(0.06,0.07,0.08)*f2.y,glass);
        detailed=mix(detailed,shutterCol,max(side,glass*closed));
        detailed=mix(detailed,vec3(0.025),rail*mix(0.55,0.85,thin));
        glass*=(1.0-closed)*(1.0-rail*0.6);
        bH+=aa*thin*(0.02*side-0.06*frame-0.08*opening+0.015*surround);
      }
      col=mix(mix(wall,glassCol,0.08),detailed,aa);
      bGlass=glass*aa;
    }
    col*=mix(0.72,1.0,smoothstep(0.0,1.4,hb));
    if(!block)col=mix(col,trim,aStep(H-0.45,hb,wh)*aaW);
`;

// "alpine" (Lavaux villages up to Alpine chalets) or "riviera" (see RIVIERA_WALL).
export const facadeStyle=([lat])=>lat<45?"riviera":"alpine";

export function facadeMaterial(datum,style="alpine"){
  const m=new THREE.MeshStandardMaterial({roughness:0.85,metalness:0,flatShading:true});
  if(style==="riviera")m.defines={RIVIERA:""};
  m.onBeforeCompile=sh=>{
    sh.uniforms.uDatum={value:datum};
    sh.vertexShader=sh.vertexShader
      .replace("#include <common>","#include <common>\nattribute vec4 aBuild;\nattribute vec2 aOrigin;\nvarying vec4 vBuild;\nvarying vec3 vBWorld;\nvarying vec3 vBLocal;")
      .replace("#include <begin_vertex>","#include <begin_vertex>\nvBuild=aBuild;\nvBWorld=(modelMatrix*vec4(transformed,1.0)).xyz;\nvBLocal=vec3(vBWorld.x-aOrigin.x,vBWorld.y-aBuild.x,vBWorld.z-aOrigin.y);");
    sh.fragmentShader=sh.fragmentShader
      .replace("#include <common>","#include <common>\n"+FACADE_PARS+BUMP_PARS)
      .replace("#include <color_fragment>","#include <color_fragment>\n"+FACADE.replace("RIVIERA_WALL",RIVIERA_WALL))
      .replace("#include <roughnessmap_fragment>","#include <roughnessmap_fragment>\nroughnessFactor=mix(roughnessFactor,0.12,bGlass);")
      .replace("#include <normal_fragment_maps>","#include <normal_fragment_maps>\nnormal=bumpNormal(normal,bH);");
  };
  m.customProgramCacheKey=()=>"facade-"+style;
  return m;
}

// swissBUILDINGS3D houses, each seated on the terrain at its lowest footprint point, merged into 400 m chunks.
// `data`: the baked buffer, or the list decodeBuildings3d made from it.
export function createBuildings3d(data,surfaceAt,{datum=0}={}){
  const list=Array.isArray(data)?data:decodeBuildings3d(data),chunks=new Map();
  for(const b of list){
    const [ox,oz]=b.origin,p=b.positions;
    let ground=Infinity;
    for(let v=0;v<p.length;v+=3)if(p[v+1]<0.5)ground=Math.min(ground,surfaceAt(ox+p[v],oz+p[v+2]));
    if(!Number.isFinite(ground))continue;
    const key=Math.floor(ox/CHUNK)+","+Math.floor(oz/CHUNK);
    if(!chunks.has(key))chunks.set(key,[]);
    chunks.get(key).push({b,base:ground-SINK});
  }
  const group=new THREE.Group(),material=facadeMaterial(datum);
  let triangles=0;
  for(const items of chunks.values()){
    const verts=items.reduce((s,{b})=>s+b.positions.length/3,0),tris=items.reduce((s,{b})=>s+b.indices.length,0);
    const pos=new Float32Array(verts*3),attr=new Float32Array(verts*4),org=new Float32Array(verts*2),idx=new Uint32Array(tris);
    let v=0,t=0;
    for(const {b,base} of items){
      const [ox,oz]=b.origin,p=b.positions,nv=p.length/3;
      let top=0;for(let i=1;i<p.length;i+=3)top=Math.max(top,p[i]);
      for(let i=0;i<nv;i++){
        pos.set([ox+p[i*3],base+p[i*3+1],oz+p[i*3+2]],(v+i)*3);
        attr.set([base,b.kind,b.seed*1000,top],(v+i)*4);
        org.set([ox,oz],(v+i)*2);
      }
      for(let i=0;i<b.indices.length;i++)idx[t+i]=b.indices[i]+v;
      v+=nv;t+=b.indices.length;
    }
    const g=new THREE.BufferGeometry();
    g.setAttribute("position",new THREE.BufferAttribute(pos,3));
    g.setAttribute("aBuild",new THREE.BufferAttribute(attr,4));
    g.setAttribute("aOrigin",new THREE.BufferAttribute(org,2));
    g.setIndex(new THREE.BufferAttribute(idx,1));
    g.computeBoundingSphere();
    const mesh=new THREE.Mesh(g,material);
    mesh.castShadow=mesh.receiveShadow=true;
    group.add(mesh);
    triangles+=tris/3;
  }
  return{group,count:list.length,triangles};
}
