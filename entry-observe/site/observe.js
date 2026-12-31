(function(root){
'use strict';
const common=typeof module!=='undefined' && module.exports;
// Isolated display-only adapter for the Entry 08–11 observation modules and the Entry 13 post-target window.
// No timers, file access, orders, ranking or messaging.
// The host verifies exchange identity, closed bars and signal id at ingestion.
// The host also owns the definitive plan record. Rehydrate its saved outcome
// when constructing a monitor after an app reload or change of tariff.
const lab = common ? require('../engine.js') : root.EntryLab;
const retest08 = common ? require('../retest08.js') : root.Retest08;
const minute09 = common ? require('../minute09.js') : root.Minute09;
const after11 = common ? require('../after11.js') : root.After11;
const M = 60000;
// Pass only the validated history and the current opening. The target
// remains the original plan's level. Entry 13 never changes that outcome.
// Window includes six openings but the range uses only five *closed* bars.
function postTarget({bars,open,d},level,start) {
  const cutoff=start+5, last=Math.min(bars.length,cutoff);
  let firstOpenBackAt=null,firstTouchAt=null,firstTouchBar=null,firstTouchVia=null;
  let high=null,low=null;
  const crossed=p=>d*(p-level)<=0;
  function see(i,kind){
    if(firstTouchAt!==null)return;
    firstTouchAt=kind==='open'?i:i+1;
    firstTouchBar=i;
    firstTouchVia=kind;
  }
  for(let i=start;i<=last;i++){
    const p=i===bars.length?open:bars[i][0];
    if(crossed(p)){
      if(firstOpenBackAt===null)firstOpenBackAt=i;
      see(i,'open');
    }
    if(i===last)break;
    const [,h,l]=bars[i];
    high=high===null?h:Math.max(high,h);
    low=low===null?l:Math.min(low,l);
    if(crossed(d===1?l:h))see(i,'bar');
  }
  const complete=last===cutoff;
  // A value at x is already a return if it opens at or behind the
  // former target. Never assert a fill from a gap or a candle range.
  const before=firstOpenBackAt!==null;
  const during=firstTouchAt!==null;
  const relation=d===1?'выше':'ниже';
  const elapsed=last-start;
  const message=before?'было открытие на уровне цели или за ним в обратную сторону':
    during?'открытия '+relation+' цели, внутри минуты цена достигла уровня или прошла его':
    'все наблюдаемые цены '+relation+' цели';
  const label=complete?'Первые 5 мин после цели':elapsed===0?'При фиксации цели':'После цели, '+elapsed+' из 5 мин';
  return Object.freeze({start,cutoff,level,d,opensSeen:elapsed+1,complete,
    firstOpenBackAt,firstTouchAt,firstTouchBar,firstTouchVia,
    opensHeld:complete?!before:null,rangeHeld:complete?!during:null,
    high:complete?high:null,low:complete?low:null,text:label+' · '+message});
}
const positive = p => Number.isSafeInteger(p) && p > 0 && p <= 20000000;
function createMonitor(plan, flags = {}, costs = {}, saved = null) {
  const trend = flags?.repeat09 === true;
  const price = flags?.price10 === true;
  const retest = flags?.retest11 === true;
  const post = flags?.post11 === true;
  const hold = flags?.hold13 === true;
  if (hold && !post) return () => ({status:'unknown',reason:'needs_post11'});
  const minute = trend || price || retest || post;
  const slow = flags?.repeat08 === true;
  if (!minute && !slow) return () => ({status:'off'});
  if (minute && slow) return () => ({status:'unknown',reason:'choose_one_clock'});
  const config = costs && typeof costs === 'object' && !Array.isArray(costs) ? {...costs} : null;
  const {id,t,d,C,tp,stop,signalMarket,symbol,kind,interval,ttl} = plan || {};
  const identity = {id,t,d,C,tp,stop};
  const isPlan = typeof id === 'string' && id.trim().length && signalMarket === 'Spot'
    && symbol === 'ETHUSDT' && kind === 'all' && interval === '1h' && ttl === 360
    && Number.isSafeInteger(t) && t>0 && t%(60*M)===0 && (d===1 || d===-1)
    && [C,tp,stop].every(positive) && d*(tp-C)>0 && d*(C-stop)>0
    && tp===Math.floor((C*(100+d)+50)/100) && stop===Math.floor((C*(100-d)+50)/100);
  if (!isPlan) return () => ({status:'unknown',reason:'plan'});
  const step = minute ? M : 15*M;
  let locked = null;
  if (saved !== null) {
    if (!saved || !Object.keys(identity).every(k => saved[k]===identity[k])
       || !['tp','sl','time','both'].includes(saved.final)
       || !Number.isInteger(saved.finalAt) || saved.finalAt<1 || saved.finalAt>360
       || (saved.final==='time' && saved.finalAt!==360))
      return () => ({status:'unknown',reason:'saved_result'});
    locked = Object.freeze({...identity,final:saved.final,finalAt:saved.finalAt});
  }
  const empty = reason => ({status:'unknown',reason,locked});
  let previous = null;
  function tick(f,asOf) {
    if (!f || f.id!==id || f.t!==t || f.d!==d || f.symbol!==symbol ||
        f.market!=='USD-M' || f.interval!==(minute?'1m':'15m')) return empty('source');
    if (['C','tp','stop'].some(k=>f[k]!==undefined && f[k]!==identity[k])) return empty('plan');
    const {bars,timestamps,at,open} = f;
    if (!Array.isArray(bars) || !Array.isArray(timestamps) || timestamps.length!==bars.length
        || bars.length>(minute?420:24)) return empty('history');
    if (!Number.isSafeInteger(at) || !Number.isSafeInteger(asOf)
        || at!==t+step*bars.length || asOf<at) return empty('clock');
    if (asOf>=at+step) return empty('stale');
    if (bars.length===(minute?420:24) ? open!==null : !positive(open)) return empty('open');
    if ((bars.length?bars[0]?.[0]:open)!==C) return empty('plan');
    for (let i=0;i<bars.length;i++) {
      const b=bars[i];
      if (timestamps[i]!==t+i*step) return empty('gap');
      if (!Array.isArray(b) || b.length!==4 || ![b[0],b[1],b[2],b[3]].every(positive)
          || b[1]<Math.max(b[0],b[3]) || b[2]>Math.min(b[0],b[3])) return empty('bar');
    }
    if (previous) {
      if (previous.at>at) return empty('older');
      const p=previous.bars;
      if ((p.length===bars.length ? open : bars[p.length][0])!==previous.open ||
          p.some((b,i)=>b.some((v,j)=>v!==bars[i][j]))) return empty('revision');
    }
    const meta={id,asOf,at,delayMs:asOf-at,validUntil:at+step,interval:f.interval};
    const feed={t,d,C,tp,stop,symbol,market:'USD-M',interval:f.interval,at,bars,open,timestamps};
    const remember=()=>{previous={at,open,bars:bars.map(b=>b.slice())}};
    if (slow) {
      if (locked) return {...meta,status:'ended',locked};
      const s=lab.evaluate(feed,{entryAt:null});
      remember();
      // Leave the plan's result to the host. A 15m bar can hide the order
      // of touches. Do not copy a 15m-derived result into the 1m monitor.
      if (s.terminal) return {...meta,status:'ended',locked:null};
      return {...meta,status:'snapshot',repeat:retest08.readForDisplay(feed,s)};
    }
    const v=after11.evaluate(feed,asOf,config);
    const s=v.state;
    if (s.status==='unknown') return empty(s.reason);
    if (locked && (s.final!==locked.final || s.finalAt!==locked.finalAt)) return empty('result_conflict');
    remember();
    if (s.final!==null) {
      if (!locked) locked=Object.freeze({...identity,final:s.final,finalAt:s.finalAt});
      const view={...meta,status:'ended',locked};
      if (post) view.after=v.post;
      if (hold && s.final==='tp') view.hold13=postTarget(feed,tp,v.post.start);
      return view;
    }
    const out={...meta,status:'snapshot',minute:s.minute,opening:s.price};
    if (trend) {
      const r=minute09.read(feed,asOf);
      const {status,reason,side,seen,age,distanceCents,wickBack,firstReturn}=r;
      out.repeat={status,reason,side,seen,age,distanceCents,wickBack,firstReturn};
    }
    if (price) {
      out.price={status:v.priceStatus,quote:v.quote,cost:v.cost,seen:s.seen};
      if (s.seen!==null) {
        out.price.levels=Object.fromEntries(['cent','ten','prior','fair'].map(k=>[k,{
          limit:s.level[k],first:s.found[k],atOpening:d*(s.price-s.level[k])<=0
        }]));
      }
    }
    if (retest) out.retest=v.retest;
    return out;
  }
  return (f,asOf) => {
    try { return tick(f,asOf); }
    catch { return empty('invalid_snapshot'); }
  };
}
// For a live host require a fresh authoritative status on every render,
// including intra-bar updates. Never let a slower snapshot reopen the plan.
function createLiveMonitor(plan, flags, costs, saved = null) {
  const read=createMonitor(plan,flags,costs,saved);
  const id=plan?.id;
  let closed=saved?.final || null;
  return function live(feed,asOf,host) {
    if (!host || host.id!==id || !['open','tp','sl','time','both','ended'].includes(host.status))
      return {status:'unknown',reason:'host'};
    if (closed && closed!==host.status)
      return {status:'unknown',reason:'result_conflict'};
    if (host.status!=='open') closed=host.status;
    const result=read(feed,asOf);
    if (result.status==='off' || result.status==='unknown') return result;
    if (closed && result.status==='snapshot')
      return {status:'ended',reason:'awaiting_bar'};
    if (result.status==='ended') {
      if (!closed || (result.locked && closed!==result.locked.final))
        return {status:'unknown',reason:'result_conflict'};
    }
    if (result.locked && host.finalAt!==undefined && host.finalAt!==result.locked.finalAt)
      return {status:'unknown',reason:'result_conflict'};
    return result;
  };
}
const api=Object.freeze({createMonitor,createLiveMonitor});
if(common)module.exports=api;
else root.EntryObserver=api;
})(globalThis);
