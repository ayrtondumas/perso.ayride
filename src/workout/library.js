import {WORKOUTS,BUILTIN_ORDER} from "./blocks.js";
import {parseZwo} from "./zwo.js";
import {toBlocks,blockText} from "./custom.js";

const KEY="windward.zwos",LEGACY="windward.zwo",CUSTOM="windward.customWorkouts";
const fmtMin=sec=>Math.round(sec/60)+"′";
const hash=text=>{let h=2166136261;for(let i=0;i<text.length;i++){h^=text.charCodeAt(i);h=Math.imul(h,16777619);}return(h>>>0).toString(36);};

// The built-in workouts, the ones built in the app (their blocks kept as JSON) and the imported .zwo files (kept as
// their text), free ride last.
export function createLibrary({store,parser,now=()=>Date.now()}){
  const read=()=>{
    let texts=[];
    try{texts=JSON.parse(store.get(KEY)||"[]");}catch{}
    const legacy=store.get(LEGACY);
    if(legacy&&!texts.includes(legacy)){texts.push(legacy);store.set(KEY,JSON.stringify(texts));}
    return texts;
  };
  const imported=()=>read().flatMap(text=>{
    try{const w=parseZwo(text,parser);return[{id:"zwo:"+hash(text),name:w.name,about:w.description,blocks:w.blocks,imported:true}];}
    catch{return[];}
  });
  const readCustom=()=>{try{return JSON.parse(store.get(CUSTOM)||"[]");}catch{return[];}};
  const custom=()=>readCustom().map(c=>({id:c.id,name:c.name,about:c.blocks.map(b=>fmtMin(b.sec)+" "+blockText(b)).join(" · "),
    blocks:toBlocks(c),custom:true,source:c}));
  const builtin=id=>({id,...WORKOUTS[id]});
  const L={
    list:()=>[...BUILTIN_ORDER.map(builtin),...custom(),...imported(),builtin("free")],
    get:id=>L.list().find(w=>w.id===id)??null,
    add(text){
      const w=parseZwo(text,parser),id="zwo:"+hash(text),texts=read();
      if(!texts.includes(text))store.set(KEY,JSON.stringify([...texts,text]));
      return{id,name:w.name,about:w.description,blocks:w.blocks,imported:true};
    },
    // Saves a built workout, replacing the one with the same id; a new one gets an id.
    saveCustom({id,name,blocks}){
      const list=readCustom(),entry={id:id||"custom:"+now().toString(36),name:String(name||"").trim()||"My workout",blocks};
      const i=list.findIndex(c=>c.id===entry.id);
      if(i>=0)list[i]=entry;else list.push(entry);
      store.set(CUSTOM,JSON.stringify(list));
      return L.get(entry.id);
    },
    remove(id){
      if(id.startsWith("custom:")){store.set(CUSTOM,JSON.stringify(readCustom().filter(c=>c.id!==id)));return;}
      const texts=read().filter(t=>"zwo:"+hash(t)!==id);
      store.set(KEY,JSON.stringify(texts));
      if(store.get(LEGACY)&&!texts.includes(store.get(LEGACY)))store.set(LEGACY,"");
    }
  };
  return L;
}
