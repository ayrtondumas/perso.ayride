// Ride photos: one every `every` s of riding from `first` s in (plus any taken by hand), at most `max` kept by
// thinning the automatic ones evenly. `picks(n)` suggests n spread across the ride.
export function createAlbum({first=90,every=240,max=24}={}){
  let shots=[],next=first;
  const A={
    get shots(){return shots;},
    due(t){return t>=next;},
    add(shot){
      if(!shot.manual)next=Math.max(next,shot.t)+every;
      shots.push(shot);
      if(shots.length>max){
        const auto=shots.filter(s=>!s.manual);
        const drop=auto.length>1?auto[1+((shots.length*7)%(auto.length-1))]:shots[0];
        shots=shots.filter(s=>s!==drop);
        return drop;
      }
      return null;
    },
    picks(n=2){
      const manual=shots.filter(s=>s.manual);
      if(manual.length>=n)return manual.slice(-n);
      const auto=shots.filter(s=>!s.manual),want=n-manual.length,out=[...manual];
      for(let k=0;k<want&&k<auto.length;k++)out.push(auto[Math.min(auto.length-1,Math.round((k+1)/(want+1)*auto.length-0.5))]);
      return[...new Set(out)].sort((a,b)=>a.t-b.t);
    },
    reset(){shots=[];next=first;}
  };
  return A;
}
