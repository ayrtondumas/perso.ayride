import {segmentIndex,resample,polylineLength} from "./gpx.js";

// A course is baked in sections of about this much route, the ones around the rider first, so the ride starts once
// the first few are done and the rest are baked while riding.
export const SECTION_LENGTH=2000;
// The farthest anything placed on the ground reaches from the route (rails along a water course, 800 m) plus half a
// detail tile's diagonal: a detail tile goes with the first section any such thing can reach it from, so whatever a
// section places on the ground stands on tiles of that section or earlier ones.
export const TILE_CLAIM=1100;

// Route index ranges [from, to] of about `length` m each; neighbouring sections share their end point.
export function routeSections(line,length=SECTION_LENGTH){
  const cum=[0];
  for(let i=1;i<line.length;i++)cum.push(cum[i-1]+Math.hypot(line[i][0]-line[i-1][0],line[i][1]-line[i-1][1]));
  const total=cum[cum.length-1],n=Math.max(1,Math.round(total/length)),out=[];
  let from=0;
  for(let i=1;i<line.length-1&&out.length<n-1;i++)if(cum[i]>=total*(out.length+1)/n){out.push([from,i]);from=i;}
  out.push([from,Math.max(from,line.length-1)]);
  return out;
}

// Which section a place belongs to: the first one whose stretch of route comes within `reach` of it. Everything a
// stage keeps near the route is kept by exactly one section that way, and a section's own things are all near it.
export function sectionIndex(line,ranges){
  const parts=ranges.map(([a,b])=>{
    const sub=line.slice(a,b+1);
    let x0=Infinity,z0=Infinity,x1=-Infinity,z1=-Infinity;
    for(const [x,z] of sub){x0=Math.min(x0,x);x1=Math.max(x1,x);z0=Math.min(z0,z);z1=Math.max(z1,z);}
    return{sub:sub.length>1?sub:[sub[0],sub[0]],box:[x0,z0,x1,z1],index:segmentIndex(sub.length>1?sub:[sub[0],sub[0]],100)};
  });
  const owner=([x,z],reach,below=parts.length)=>{
    for(let k=0;k<below;k++){
      const [x0,z0,x1,z1]=parts[k].box;
      if(x<x0-reach||x>x1+reach||z<z0-reach||z>z1+reach)continue;
      if(parts[k].index.distance([x,z],reach)<=reach)return k;
    }
    return-1;
  };
  // Lowest section any of `points` belongs to (every `stride`-th point, and the last).
  const ownerOf=(points,reach,stride=1)=>{
    let best=-1;
    const take=p=>{const o=owner(p,reach,best<0?parts.length:best);if(o>=0)best=o;};
    for(let i=0;i<points.length&&best!==0;i+=stride)take(points[i]);
    if(points.length&&best!==0)take(points[points.length-1]);
    return best;
  };
  // Earlier sections whose route passes within `reach` of section k's.
  const near=(k,reach)=>{
    const pts=resample(parts[k].sub,50),out=[];
    for(let j=0;j<k;j++)if(pts.some(p=>parts[j].index.distance(p,reach)<=reach))out.push(j);
    return out;
  };
  return{count:parts.length,sub:k=>parts[k].sub,owner,ownerOf,near};
}

// The section a bake stage works on: its stretch of route and what it owns. Without `k` the whole route is one
// section (a course baked in one go, as before sections).
export function bakeSection(line,ranges=null,k=null){
  const whole=k==null,idx=sectionIndex(line,whole?[[0,line.length-1]]:ranges),own=whole?0:k;
  return{
    k:own,whole,sub:idx.sub(own),range:whole?[0,line.length-1]:ranges[own],
    owns:(p,reach)=>idx.owner(p,reach,own+1)===own,
    // Whether the lowest section any of `points` belongs to is this one.
    ownsAny:(points,reach,stride=1)=>{
      let mine=false;
      const take=p=>{const o=idx.owner(p,reach,own+1);if(o>=0&&o<own)return false;if(o===own)mine=true;return true;};
      for(let i=0;i<points.length;i+=stride)if(!take(points[i]))return false;
      return points.length>0&&take(points[points.length-1])&&mine;
    },
    // Share of the route this section covers (caps on counts are shared out by it).
    share:whole?1:polylineLength(idx.sub(own))/Math.max(1,polylineLength(line)),
    file:name=>whole?name:sectionFile(name,own)
  };
}

// `streets.f32` of section 3 is `streets.s3.f32`.
export const sectionFile=(name,k)=>k==null?name:name.replace(/(\.[^.]+)$/,`.s${k}$1`);
