export function cached(read,{ttl=300000,now=()=>Date.now()}={}){
  const kept=new Map();
  return async name=>{
    const old=kept.get(name);
    if(old&&old.until>now())return old.value;
    const value=await read(name);
    kept.set(name,{value,until:now()+ttl});
    return value;
  };
}
