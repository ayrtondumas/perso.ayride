// Paints parts of the HUD over a photo of the scene as they look on screen, from their live layout and computed
// styles: boxes (colour, vertical gradient, borders, radius, drop shadow, the glass panels' backdrop blur),
// canvases, absolutely placed ::before bars and text, clipped where the page clips. Enough for the Garmin screen and
// the workout panel, not a general HTML renderer. Buttons are left out.

const px=v=>parseFloat(v)||0;
const COLOR=/rgba?\([^)]*\)|#[0-9a-f]{3,8}/gi;
const clear=c=>!c||c==="transparent"||/rgba\([^)]*,\s*0\)$/.test(c);

// The colours of a top-to-bottom `linear-gradient(…)`, or null for anything else.
export function gradientStops(css){
  const m=/^linear-gradient\((.*)\)$/.exec(css||"");
  if(!m||/^\s*(to |-?[\d.]+(deg|turn|rad))/.test(m[1]))return null;
  return m[1].match(COLOR);
}

// The first outer shadow of a computed `box-shadow`.
export function outerShadow(css){
  if(!css||css==="none")return null;
  for(const part of css.split(/,(?![^(]*\))/)){
    if(/inset/.test(part))continue;
    const color=part.match(COLOR)?.[0]||"rgba(0,0,0,0.5)";
    const [x=0,y=0,blur=0]=part.replace(color,"").trim().split(/\s+/).map(px);
    return{color,x,y,blur};
  }
  return null;
}

// A wrapped text's words spread over its line boxes, breaking where the next word no longer fits.
export function wrapLines(text,widths,measure){
  const words=text.split(/\s+/).filter(Boolean),lines=[];
  for(let i=0;i<widths.length;i++){
    let line="";
    while(words.length&&(i===widths.length-1||!line||measure(line+" "+words[0])<=widths[i]+0.5))line+=(line?" ":"")+words.shift();
    lines.push(line);
  }
  return lines;
}

export function drawHud(ctx,roots,{scene,origin,scale}){
  for(const el of roots)drawElement(ctx,el,{scene,origin,scale,alpha:1});
}

function box(r,o){return[(r.left-o.origin.left)*o.scale,(r.top-o.origin.top)*o.scale,r.width*o.scale,r.height*o.scale];}

function drawElement(ctx,el,o){
  const cs=getComputedStyle(el);
  if(cs.display==="none"||cs.visibility==="hidden"||el.tagName==="BUTTON")return;
  const r=el.getBoundingClientRect();
  if(!r.width&&!r.height)return;
  const alpha=o.alpha*(cs.opacity===""?1:px(cs.opacity)),b=box(r,o),radius=px(cs.borderTopLeftRadius)*o.scale;
  ctx.save();ctx.globalAlpha=alpha;
  paintBox(ctx,cs,b,radius,o);
  paintBefore(ctx,el,r,o);
  if(el.tagName==="CANVAS"&&el.width)ctx.drawImage(el,...b);
  if(cs.overflowX!=="visible"||cs.overflowY!=="visible"){ctx.beginPath();ctx.roundRect(...b,radius);ctx.clip();}
  for(const n of el.childNodes){
    if(n.nodeType===Node.TEXT_NODE)drawText(ctx,n,cs,o);
    else if(n.nodeType===Node.ELEMENT_NODE)drawElement(ctx,n,{...o,alpha});
  }
  ctx.restore();
}

function paintBox(ctx,cs,[x,y,w,h],radius,o){
  const shape=()=>{ctx.beginPath();ctx.roundRect(x,y,w,h,radius);};
  const blur=/blur\(([\d.]+)px\)/.exec(cs.backdropFilter||cs.webkitBackdropFilter||"");
  if(blur&&o.scene){
    const m=px(blur[1])*o.scale*3,sx=Math.max(0,x-m),sy=Math.max(0,y-m),sw=Math.min(o.scene.width-sx,w+2*m),sh=Math.min(o.scene.height-sy,h+2*m);
    ctx.save();shape();ctx.clip();ctx.filter=`blur(${px(blur[1])*o.scale}px)`;
    ctx.drawImage(o.scene,sx,sy,sw,sh,sx,sy,sw,sh);ctx.restore();
  }
  const stops=gradientStops(cs.backgroundImage);
  let fill=null;
  if(stops){fill=ctx.createLinearGradient(x,y,x,y+h);stops.forEach((c,i)=>fill.addColorStop(stops.length>1?i/(stops.length-1):0,c));}
  else if(!clear(cs.backgroundColor))fill=cs.backgroundColor;
  const shadow=outerShadow(cs.boxShadow);
  if(fill){
    ctx.save();
    if(shadow){ctx.shadowColor=shadow.color;ctx.shadowOffsetX=shadow.x*o.scale;ctx.shadowOffsetY=shadow.y*o.scale;ctx.shadowBlur=shadow.blur*o.scale;}
    ctx.fillStyle=fill;shape();ctx.fill();ctx.restore();
  }
  const sides=["Top","Right","Bottom","Left"].map(s=>({w:cs[`border${s}Style`]==="none"?0:px(cs[`border${s}Width`])*o.scale,c:cs[`border${s}Color`]}));
  if(sides.every(s=>s.w===sides[0].w&&s.c===sides[0].c)){
    if(sides[0].w>0&&!clear(sides[0].c)){const t=sides[0].w;ctx.strokeStyle=sides[0].c;ctx.lineWidth=t;ctx.beginPath();ctx.roundRect(x+t/2,y+t/2,w-t,h-t,Math.max(0,radius-t/2));ctx.stroke();}
  }else{
    const [T,R,B,L]=sides,edge=(s,rx,ry,rw,rh)=>{if(s.w>0&&!clear(s.c)){ctx.fillStyle=s.c;ctx.fillRect(rx,ry,rw,rh);}};
    edge(T,x,y,w,T.w);edge(B,x,y+h-B.w,w,B.w);edge(L,x,y,L.w,h);edge(R,x+w-R.w,y,R.w,h);
  }
}

function paintBefore(ctx,el,r,o){
  const b=getComputedStyle(el,"::before");
  if(!b||b.content==="none"||b.position!=="absolute"||clear(b.backgroundColor))return;
  const top=px(b.top),left=px(b.left),h=b.bottom!=="auto"?r.height-top-px(b.bottom):px(b.height);
  ctx.fillStyle=b.backgroundColor;ctx.beginPath();
  ctx.roundRect(...box({left:r.left+left,top:r.top+top,width:px(b.width),height:h},o),px(b.borderTopLeftRadius)*o.scale);ctx.fill();
}

function drawText(ctx,node,cs,o){
  let text=node.data.replace(/\s+/g," ").trim();
  if(!text)return;
  const range=document.createRange();range.selectNodeContents(node);
  const rects=[...range.getClientRects()].filter(r=>r.width>0);
  if(!rects.length)return;
  if(cs.textTransform==="uppercase")text=text.toUpperCase();
  ctx.font=`${cs.fontStyle} ${cs.fontWeight} ${px(cs.fontSize)*o.scale}px ${cs.fontFamily}`;
  ctx.letterSpacing=px(cs.letterSpacing)*o.scale+"px";
  ctx.wordSpacing=px(cs.wordSpacing)*o.scale+"px";
  ctx.fillStyle=cs.color;ctx.textBaseline="alphabetic";ctx.textAlign="left";
  const lines=rects.length>1?wrapLines(text,rects.map(r=>r.width*o.scale),s=>ctx.measureText(s).width):[text];
  rects.forEach((r,i)=>{
    const [x,y,,h]=box(r,o),m=ctx.measureText(lines[i]||""),asc=m.fontBoundingBoxAscent,desc=m.fontBoundingBoxDescent;
    ctx.fillText(lines[i]||"",x,y+(h-(asc+desc))/2+asc);
  });
}
