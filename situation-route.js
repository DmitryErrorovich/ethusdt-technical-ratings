// SPDX-License-Identifier: MPL-2.0
'use strict';
// Read-only observations at one chart timestamp. All prices are in USDT.
// Bars are labelled by OPEN. Never infer a previous contact before a level was known.
const SituationRoute=((zones)=>{
  const Q=900000,H=4*Q;
  const price=n=>Number.isFinite(n)&&n>0;
  const aligned=(n,step)=>Number.isSafeInteger(n)&&n>=0&&n%step===0;
  const clean=x=>Number(x.toFixed(8));
  const round=(n,tick)=>clean(Math.round(n/tick)*tick);
  const good=b=>b&&[b.o,b.h,b.l,b.c].every(price)&&
    b.h>=Math.max(b.o,b.c)&&b.l<=Math.min(b.o,b.c);
  const sign=(d,x,l)=>Math.sign(d*clean(x-l));
  const gap=(d,x,l)=>100*d*(l-x)/x;

  // Fractions used by the chart and strategy can differ by a few binary ulps.
  function farther(d,x,target,stop){
    return d*((x-stop)-(target-x))>8*Number.EPSILON*Math.max(x,stop,target);
  }
  function goals(p,pct,tick){
    const {open,price:x,d,high,low}=p;
    if(![open,x,pct,tick,high,low].every(price)||![1,-1].includes(d))return null;
    const project=y=>round(y*(1+d*pct/100),tick);
    const old=project(open),fresh=project(x),extreme=d>0?high:low;
    if(!price(old)||sign(d,old,open)<=0)return null;
    return {old,pct,fresh:price(fresh)&&sign(d,fresh,x)>0?fresh:null,
      seen:sign(d,extreme,old)>=0,left:gap(d,x,old),now:100*(x-open)/(old-open),
      best:100*(extreme-open)/(old-open)};
  }

  // Return a contiguous slice from ONE source. No piecing together stale candles.
  function windowAt(sources,end,step,need,limit=need){
    if(!need)return [];
    let best=null;
    for(const src of sources){
      const b=src?.b;
      if(!b?.length)continue;
      const i=(end-b[0].t)/step;
      if(!Number.isInteger(i)||i<need||i>b.length-Number(!!src.live)||
         (Number.isFinite(src.updated)&&src.updated<end))continue;
      const slice=b.slice(Math.max(0,i-limit),i);
      if(!slice.every((bar,j)=>bar?.t===end-(slice.length-j)*step&&good(bar)))continue;
      if(!best||slice.length>best.length)best=slice;
      if(slice.length===limit)break;
    }
    return best;
  }

  // A contact can recur on the very next bar after a return. Merely staying
  // past the level for several closes never creates a new attempt.
  function reactions({d,level,known,at,quarters}){
    if(!aligned(known,Q)||!(at>=known)||!price(level)||![1,-1].includes(d))return null;
    const end=at-at%Q, bars=windowAt(quarters,end,Q,(end-known)/Q);
    if(!bars)return null;
    let n=0,streak=0,first=null,last=null,prev=null,previousPass=false;
    for(const b of bars){
      const edge=sign(d,d>0?b.h:b.l,level),close=sign(d,b.c,level);
      const near=sign(d,d>0?b.l:b.h,level)<=0;
      const touched=near&&edge>=0;
      const approach=prev===null?sign(d,b.o,level)<=0:prev<0;
      if(touched&&approach){n++;first??=b.t}
      const returned=previousPass&&close<=0;
      if(touched||returned||(close>0&&!previousPass)){
        let kind=close===0?'equal':close>0?(touched?'close':'gap'):
          returned?'return':edge>0?'wick':'touch';
        last={t:b.t,kind};
      }
      streak=close>0?streak+1:0;
      previousPass=close>0;prev=close;
    }
    return {n,first,last,streak,prev,end,bars};
  }

  function inspect({p,tick,hourly,quarters}){
    const {start,at,d,open,price:x,target}=p, levels=new Map();
    if(!aligned(start,Q)||!Number.isSafeInteger(at)||at<start||
       ![open,x,tick].every(price)||![1,-1].includes(d))return null;
    const valid=price(target)&&sign(d,target,x)>0;
    const snap=at-at%H, initial=start-start%H;
    function add(level,known,tag,ref,original){
      if(!price(level))return;
      // Original references were in the direction of the trade when it opened.
      if(original&&sign(d,level,ref)<0)return;
      const key=clean(level);
      const a=levels.get(key)??{level:key,known,tags:[],fromStart:false};
      if(!a.tags.includes(tag))a.tags.push(tag);
      a.known=Math.min(known,a.known);
      a.fromStart||=original;
      levels.set(key,a);
    }
    function collect(end,ref,original){
      const b=windowAt(hourly,end,H,2,300);
      if(!b)return {hours:false,zones:false};
      for(const h of b.slice(-2)){
        add(d>0?h.h:h.l,Math.max(h.t+H,start),original?'anchor':'recent',ref,original);
      }
      // Do not present an incompletely seeded cluster as the site's full 1h zone.
      if(b.length===300){
        const z=zones(b,b.length-1,ref,tick,1).find(v=>v.side===(d>0?'resistance':'support'));
        if(z)add(d>0?z.low:z.high,Math.max(start,end),'zone',ref,original);
      }
      return {hours:true,zones:b.length===300};
    }
    const before=collect(initial,open,true),now=collect(snap,x,false);
    const entries=[];
    for(const item of levels.values()){
      const {level,known}=item;
      const forward=sign(d,level,x);
      if(valid&&sign(d,level,target)>0)continue;
      const r=reactions({d,level,known,at,quarters});
      const here=forward===0,atGoal=valid&&sign(d,level,target)===0;
      // An extreme formed behind price only matters if it was encountered
      // since becoming observable. Keep original levels already crossed.
      if(forward<0&&!item.fromStart&&!r?.n)continue;
      entries.push({...item,r,here,atGoal,gap:gap(d,x,level),
        ahead:forward>0,obstacle:valid&&forward>0&&!atGoal});
    }
    const rank=a=>a.here?0:a.obstacle?1:a.atGoal?2:a.ahead?3:4;
    entries.sort((a,b)=>rank(a)-rank(b)||Math.abs(a.gap)-Math.abs(b.gap));
    return {entries,valid,before,now,count:entries.filter(a=>a.obstacle).length};
  }

  // A quote can lie beyond the last close. Keep it separate from the record
  // of completed contacts and never treat it as a new confirmed close.
  function windows(p,item){
    const r=item?.r;
    if(!r)return [];
    const out=[],t=r.end,cut=p.at-p.at%60000;
    if(p.current&&cut>t)out.push({start:t,end:cut,quarter:null,kind:'live'});
    const recent=r.bars.at(-1),last=r.last;
    if(last){
      const q=r.bars[(last.t-item.known)/Q];
      if(q)out.push({start:q.t,end:q.t+Q,quarter:q,kind:'event'});
    }
    if(recent&&recent.t!==last?.t)out.push({start:recent.t,end:t,quarter:recent,kind:'closed'});
    return out;
  }
  return {inspect,goals,windows,farther,reactions};
})(typeof module==='undefined'?priceZones:require('./levels.js'));
if(typeof module!=='undefined')module.exports=SituationRoute;
