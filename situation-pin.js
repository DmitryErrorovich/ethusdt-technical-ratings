// SPDX-License-Identifier: MPL-2.0
'use strict';
// A user snapshot, independent of the order simulator. All times are milliseconds.
// Prices are compared at the precision of the chart and the user input.
const SituationPin=((situation,path)=>{
  const Q=900000,H=4*Q;
  const goodPrice=x=>Number.isFinite(x)&&x>0;
  const time=t=>Number.isSafeInteger(t)&&t>=0&&t<8e15;
  const cost=x=>Number.isFinite(x)&&x>=0&&x<10000;
  const validBar=b=>b&&[b.o,b.h,b.l,b.c].every(goodPrice)&&
    b.l<=Math.min(b.o,b.c)&&b.h>=Math.max(b.o,b.c);
  function valid(p,key,d,open,start){
    return !!p&&p.key===key&&p.d===d&&p.open===open&&p.start===start&&goodPrice(open)&&
      time(start)&&time(p.at)&&p.at>=start&&[3,6,12,24,48,72,168].includes(p.hours)&&
      p.until===p.at+p.hours*H&&[p.high,p.low].every(goodPrice)&&p.high>=p.price&&p.low<=p.price&&
      !!situation.geometry(p.price,d,p.target,p.stop)&&
      ((p.fee===null&&p.slip===null)||(cost(p.fee)&&cost(p.slip)));
  }
  function capture(key,point,hours,fee,slip,quarter){
    if(!point||point.stale)return null;
    const {at,start,d,open,price,target,risk:stop}=point;
    // In a developing quarter some wicks may already predate the snapshot.
    // Use the narrowest known bounds, otherwise fall back to the whole move.
    const bar=quarter?.b?.at(-1);
    const exact=at%Q&&quarter?.live&&quarter.updated===at&&bar?.t===at-at%Q&&validBar(bar);
    const high=exact?Math.max(price,bar.h):point.high,low=exact?Math.min(price,bar.l):point.low;
    const p={key,d,open,start,at,until:at+hours*H,hours,price,target,stop,fee,slip,high,low,
      best:d>0?point.high:point.low};
    return valid(p,key,d,open,start)&&goodPrice(p.best)?Object.freeze(p):null;
  }
  function compare(p,price){
    const geometry=situation.geometry(price,p.d,p.target,p.stop);
    const net=p.fee===null?null:path.net(p.d,price,p.target,p.stop,p.fee,p.slip);
    return {price,geometry,net};
  }
  function quarterAt(sources,t,at,live,openOnly){
    for(const src of sources){
      const bars=src?.b;
      if(!bars?.length)continue;
      const i=(t-bars[0].t)/Q;
      if(!Number.isInteger(i)||i<0||i>=bars.length)continue;
      if(openOnly&&bars[i].t===t&&goodPrice(bars[i].o))return {o:bars[i].o};
      const developing=src.live&&i===bars.length-1;
      if(developing?(!live||src.updated!==at||at>=t+Q):t+Q>at)continue;
      const b=bars[i];
      if(b.t===t&&validBar(b))return b;
    }
    return null;
  }
  // Keep the first conclusive observation in this tab. Once a later price
  // reaches the other side in the same candle its final OHLC alone cannot
  // reconstruct which side was first. Never apply evidence to an earlier view.
  function remember(p,r,at){
    if(p.evidence||!r.hit||r.gap||at>=p.until)return p;
    return {...p,evidence:{at,hit:r.hit,back:r.back}};
  }
  function known(e,p,at){
    if(!e||!time(e.at)||e.at<=p.at||e.at>=p.until||e.at>at)return false;
    const interval=x=>x&&time(x.from)&&time(x.to)&&p.at<=x.from&&
      x.from<=x.to&&x.to<=e.at&&x.to-x.from<=Q;
    return interval(e.hit)&&['target','stop','unknown'].includes(e.hit.kind)&&
      (!e.back||e.back.unclear===true||(interval(e.back)&&e.back.to<=e.hit.from));
  }
  // Inspect [S,T). The replay cursor is a bar OPEN, never its future wick.
  // Never reuse a previous extreme as a new touch. A missing interval can
  // invalidate the order even when a later touch is certain.
  function inspect(p,{at,price:x,current:live},sources){
    if(at<p.at)return {state:'before'};
    const {at:start,until,d,best}=p;
    const expired=at>=until,end=Math.min(at,until);
    const goal=d*p.target,stop=d*p.stop;
    const track=d*best>d*p.price&&d*best<goal;
    if(known(p.evidence,p,at))return {state:'hit',hit:p.evidence.hit,gap:false,
      back:p.evidence.back,track,remaining:Math.max(0,until-at)};
    let gap=false,hit=null,back=null;
    for(let t=start-start%Q;t<end;t+=Q){
      const from=Math.max(t,start),to=Math.min(t+Q,end);
      // A candle straddling a non-aligned deadline can prove its open only.
      const cut=t+Q>until&&expired;
      const b=quarterAt(sources,t,at,live,cut);
      if(!b){gap=true;continue}
      const first=t<start;
      const open=d*(first?p.price:b.o);
      if(open>=goal||open<=stop){
        hit={kind:open>=goal?'target':'stop',from,to:from};break;
      }
      if(cut){gap=true;break}
      const top=d>0?b.h:-b.l,bottom=d>0?b.l:-b.h;
      const oldTop=d>0?p.high:-p.low,oldBottom=d>0?p.low:-p.high;
      const close=d*b.c;
      const up=top>=goal&&(!first||top>oldTop||close>=goal);
      const down=bottom<=stop&&(!first||bottom<oldBottom||close<=stop);
      if((top>=goal&&!up)||(bottom<=stop&&!down))gap=true;
      if(up||down){
        hit={kind:up&&down?'unknown':up?'target':'stop',from,to};break;
      }
      // A return is attributed to the first *closed* 15m candle, including
      // its wick. Never infer the order of a return and a stop in one bar.
      if(track&&!back&&!gap&&t+Q<=end&&top>=d*best){
        back=first&&top<=oldTop&&close<d*best?{unclear:true}:{from,to};
      }
    }
    if(!hit&&!expired&&at>start&&(d*x>=goal||d*x<=stop)){
      hit={kind:d*x>=goal?'target':'stop',from:at,to:at};
    }
    return {state:hit?'hit':expired?'expired':'open',remaining:Math.max(0,until-at),
      hit,gap,back,track};
  }
  // Session storage is optional. No server, site-wide preferences or simulator writes.
  function store(getStorage){
    const memory=new Map();
    function slot(key){return 'eth3_scenario_v1/'+key}
    function read(key,{d,open,start}){
      if(!memory.has(key)){
        try{memory.set(key,JSON.parse(getStorage().getItem(slot(key))))}
        catch{memory.set(key,null)}
      }
      const p=memory.get(key);
      return valid(p,key,d,open,start)&&goodPrice(p.best)&&d*(p.best-p.price)>=0?p:null;
    }
    function write(key,p){
      memory.set(key,p);
      try{
        const storage=getStorage();
        if(p)storage.setItem(slot(key),JSON.stringify(p));
        else storage.removeItem(slot(key));
        return true;
      }catch{return false}
    }
    return {read,write};
  }
  return {capture,compare,inspect,remember,store};
})(typeof module==='undefined'?Situation:require('./situation.js'),
   typeof module==='undefined'?SituationPath:require('./situation-path.js'));
if(typeof module!=='undefined')module.exports=SituationPin;
