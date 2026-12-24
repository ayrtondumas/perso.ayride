import {gradeColor} from "../ride/climbs.js";

const PICK_PX=14,DRAG_PX=4;

// Debug map: imagery + route coloured by gradient; wheel zooms, drag pans, double-click refits, click on the route teleports.
export function createCourseMap({canvas,onPick}){
  const ctx=canvas.getContext("2d"),bg=document.createElement("canvas"),bgx=bg.getContext("2d");
  let course=null,view=null,rider=null,dirty=true;

  const size=()=>{
    const dpr=Math.min(2,window.devicePixelRatio||1),w=canvas.clientWidth,h=canvas.clientHeight;
    if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){
      canvas.width=bg.width=Math.round(w*dpr);canvas.height=bg.height=Math.round(h*dpr);dirty=true;
    }
    return{w,h,dpr};
  };
  const toScreen=(x,z)=>[(x-view.cx)*view.k+canvas.clientWidth/2,(z-view.cz)*view.k+canvas.clientHeight/2];
  const toWorld=(sx,sy)=>[(sx-canvas.clientWidth/2)/view.k+view.cx,(sy-canvas.clientHeight/2)/view.k+view.cz];

  function fit(){
    const xs=course.points.map(p=>p[0]),zs=course.points.map(p=>p[1]);
    const x0=Math.min(...xs),x1=Math.max(...xs),z0=Math.min(...zs),z1=Math.max(...zs);
    const {w,h}=size();
    view={cx:(x0+x1)/2,cz:(z0+z1)/2,k:Math.min((w-24)/Math.max(1,x1-x0),(h-24)/Math.max(1,z1-z0))};
    dirty=true;
  }

  function drawBackground(){
    const {w,h,dpr}=size();
    bgx.setTransform(dpr,0,0,dpr,0,0);
    bgx.fillStyle="#1b2a33";bgx.fillRect(0,0,w,h);
    bgx.save();
    bgx.translate(w/2,h/2);bgx.scale(view.k,view.k);bgx.translate(-view.cx,-view.cz);
    for(const im of course.images)bgx.drawImage(im.image,im.rect[0],im.rect[1],im.rect[2],im.rect[3]);
    bgx.restore();
    bgx.lineCap="round";
    const pts=course.points;
    bgx.lineWidth=5;bgx.strokeStyle="rgba(0,0,0,.55)";
    bgx.beginPath();pts.forEach((p,i)=>{const [sx,sy]=toScreen(p[0],p[1]);i?bgx.lineTo(sx,sy):bgx.moveTo(sx,sy);});bgx.stroke();
    bgx.lineWidth=3;
    for(let i=1;i<pts.length;i++){
      const [ax,ay]=toScreen(pts[i-1][0],pts[i-1][1]),[bx,by]=toScreen(pts[i][0],pts[i][1]);
      bgx.strokeStyle=course.grades?gradeColor(course.grades[i]):"#f4f8fa";
      bgx.beginPath();bgx.moveTo(ax,ay);bgx.lineTo(bx,by);bgx.stroke();
    }
    const [sx,sy]=toScreen(pts[0][0],pts[0][1]),[ex,ey]=toScreen(pts[pts.length-1][0],pts[pts.length-1][1]);
    bgx.fillStyle="#3fbf4f";bgx.beginPath();bgx.arc(sx,sy,5,0,7);bgx.fill();
    bgx.fillStyle="#e53a2f";bgx.beginPath();bgx.arc(ex,ey,5,0,7);bgx.fill();
    dirty=false;
  }

  function render(){
    if(!course||!canvas.clientWidth)return;
    if(!view)fit();
    if(dirty)drawBackground();
    const {w,h,dpr}=size();
    ctx.setTransform(1,0,0,1,0,0);ctx.drawImage(bg,0,0);
    if(!rider)return;
    ctx.setTransform(dpr,0,0,dpr,0,0);
    const [x,y]=toScreen(rider.x,rider.z),a=-rider.heading;
    ctx.save();ctx.translate(x,y);ctx.rotate(a);
    ctx.fillStyle="#fff";ctx.strokeStyle="#000";ctx.lineWidth=1.5;
    ctx.beginPath();ctx.moveTo(0,-9);ctx.lineTo(6,6);ctx.lineTo(0,3);ctx.lineTo(-6,6);ctx.closePath();ctx.fill();ctx.stroke();
    ctx.restore();
    if(x<0||y<0||x>w||y>h){ctx.fillStyle="rgba(255,255,255,.8)";ctx.font="11px system-ui";ctx.fillText("rider off map · double-click to refit",8,h-8);}
  }

  function pick(sx,sy){
    let best=null;
    for(let i=0;i<course.points.length;i++){
      const [px,py]=toScreen(course.points[i][0],course.points[i][1]),d=Math.hypot(px-sx,py-sy);
      if(d<PICK_PX&&(!best||d<best.d))best={d,i};
    }
    return best?course.dists[best.i]:null;
  }

  let drag=null;
  canvas.addEventListener("pointerdown",e=>{drag={x:e.offsetX,y:e.offsetY,cx:view?.cx,cz:view?.cz,moved:false};canvas.setPointerCapture(e.pointerId);});
  canvas.addEventListener("pointermove",e=>{
    if(!drag||!view)return;
    const dx=e.offsetX-drag.x,dy=e.offsetY-drag.y;
    if(Math.hypot(dx,dy)>DRAG_PX)drag.moved=true;
    if(drag.moved){view.cx=drag.cx-dx/view.k;view.cz=drag.cz-dy/view.k;dirty=true;render();}
  });
  canvas.addEventListener("pointerup",e=>{
    if(drag&&!drag.moved&&course){const d=pick(e.offsetX,e.offsetY);if(d!=null)onPick(d);}
    drag=null;
  });
  canvas.addEventListener("wheel",e=>{
    if(!view)return;
    e.preventDefault();
    const [wx,wz]=toWorld(e.offsetX,e.offsetY),f=Math.exp(-e.deltaY*0.0015);
    view.k*=f;
    const [nx,nz]=toWorld(e.offsetX,e.offsetY);
    view.cx+=wx-nx;view.cz+=wz-nz;dirty=true;render();
  },{passive:false});
  canvas.addEventListener("dblclick",()=>{if(course){fit();render();}});
  new ResizeObserver(()=>{dirty=true;render();}).observe(canvas);

  return{
    // points: [[x,z],…] along the route, dists: route distance at each point, grades: optional gradient per point.
    setCourse(c){course=c;view=null;render();},
    setRider(r){rider=r;render();}
  };
}
