import {withoutMissingNodes} from "./osm.js";

// The sea, from OSM coastlines: every `natural=coastline` way runs with the land on its left and the water on its
// right. Ways are joined into lines, clipped to the course's rectangle and closed along its edge into sea rings.
// Courses whose terrain stays well above sea level skip it.
export const COAST_CELL=[0.1,0.1];
export const SEA_LEVEL=0;
export const coastQuery=bbox=>`[out:json][timeout:120][bbox:${bbox.join(",")}];way["natural"="coastline"];out geom;`;

// Coastline ways joined end to start into lines of [lat, lon] (OSM splits a coast into ways of ~2000 nodes).
export function joinCoastlines(elements){
  const ways=new Map(),key=p=>p.lat.toFixed(7)+","+p.lon.toFixed(7);
  for(const raw of elements){
    const e=withoutMissingNodes(raw);
    if(e.type==="way"&&e.geometry?.length>=2&&!ways.has(e.id))ways.set(e.id,e.geometry);
  }
  const byStart=new Map();
  for(const [id,g] of ways)byStart.set(key(g[0]),id);
  const used=new Set(),lines=[];
  for(const [id,g] of ways){
    if(used.has(id))continue;
    // Walk back to the start of this line (or once round a closed one), then forward.
    let first=id;
    for(const seen=new Set([id]);;){
      const prev=[...ways].find(([pid,pg])=>!used.has(pid)&&key(pg[pg.length-1])===key(ways.get(first)[0]))?.[0];
      if(prev==null||seen.has(prev))break;
      seen.add(prev);first=prev;
    }
    const line=[];
    for(let cur=first;cur!=null&&!used.has(cur);cur=byStart.get(key(ways.get(cur).at(-1)))){
      used.add(cur);
      const geom=ways.get(cur);
      line.push(...(line.length?geom.slice(1):geom));
    }
    lines.push(line.map(p=>[p.lat,p.lon]));
  }
  return lines;
}

// Position along the rectangle's edge, 0..4, in the direction that keeps its inside on the right of travel
// (x east, z south: along z0 eastwards, then x1 southwards, z1 westwards, x0 northwards).
function edgeT([x,z],[x0,z0,x1,z1]){
  const e=1e-6*Math.max(x1-x0,z1-z0);
  if(Math.abs(z-z0)<=e)return(x-x0)/(x1-x0);
  if(Math.abs(x-x1)<=e)return 1+(z-z0)/(z1-z0);
  if(Math.abs(z-z1)<=e)return 2+(x1-x)/(x1-x0);
  return 3+(z1-z)/(z1-z0);
}
// The corners with their edge position.
const CORNERS=([x0,z0,x1,z1])=>[[1,[x1,z0]],[2,[x1,z1]],[3,[x0,z1]],[0,[x0,z0]]];

// The parts of a line inside the rectangle that come in over its edge and leave over it (Liang–Barsky per segment).
// A part starting or ending inside (a coastline the data cuts short) is dropped.
function clipLine(line,[x0,z0,x1,z1]){
  const pieces=[];let cur=null;
  for(let i=0;i<line.length-1;i++){
    const [ax,az]=line[i],[bx,bz]=line[i+1],dx=bx-ax,dz=bz-az;
    let t0=0,t1=1,ok=true;
    for(const [p,q] of [[-dx,ax-x0],[dx,x1-ax],[-dz,az-z0],[dz,z1-az]]){
      if(p===0){if(q<0){ok=false;break;}continue;}
      const r=q/p;
      if(p<0){if(r>t1){ok=false;break;}if(r>t0)t0=r;}
      else{if(r<t0){ok=false;break;}if(r<t1)t1=r;}
    }
    if(!ok)continue;
    const a=[ax+dx*t0,az+dz*t0],b=[ax+dx*t1,az+dz*t1];
    if(!cur)cur={points:[a],entered:t0>0};
    cur.points.push(b);
    if(t1<1){if(cur.entered)pieces.push(cur.points);cur=null;}
  }
  return pieces;
}

// Sea rings ([x, z] local metres) inside `rect` [x0, z0, x1, z1] from coastlines given as local polylines (land on
// the left). Islands (closed coastlines inside the rectangle) are left out: the sea ring runs over them.
export function seaRings(lines,rect){
  const pieces=[];
  for(const line of lines){
    const closed=line.length>3&&line[0][0]===line.at(-1)[0]&&line[0][1]===line.at(-1)[1];
    if(closed)continue;
    for(const points of clipLine(line,rect))pieces.push({points,tin:edgeT(points[0],rect),tout:edgeT(points.at(-1),rect)});
  }
  const rings=[],used=new Set(),corners=CORNERS(rect);
  for(let s=0;s<pieces.length;s++){
    if(used.has(s))continue;
    const ring=[];let k=s;
    for(let guard=0;guard<=pieces.length;guard++){
      used.add(k);ring.push(...pieces[k].points);
      const t=pieces[k].tout,ahead=u=>((u-t)%4+4)%4;
      let next=-1;
      for(let j=0;j<pieces.length;j++)if((!used.has(j)||j===s)&&(next<0||ahead(pieces[j].tin)<ahead(pieces[next].tin)))next=j;
      const gap=ahead(pieces[next].tin);
      corners.filter(([c])=>ahead(c)>0&&ahead(c)<gap).sort((a,b)=>ahead(a[0])-ahead(b[0])).forEach(([,p])=>ring.push(p));
      if(next===s)break;
      k=next;
    }
    rings.push(dedupe(ring));
  }
  return rings.filter(r=>r.length>=3);
}

const dedupe=ring=>ring.filter((p,i)=>{const q=ring[(i+ring.length-1)%ring.length];return Math.abs(p[0]-q[0])>1e-6||Math.abs(p[1]-q[1])>1e-6;});
