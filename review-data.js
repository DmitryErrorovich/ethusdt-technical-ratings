// SPDX-License-Identifier: MPL-2.0
'use strict';
const ReviewData=((stats,tr)=>{
  const dayMs=86400000;
  // Binance spot bars align to UTC. Require the exact last closed bar,
  // not merely the newest score in the cache or a neighbouring timestamp.
  function context(source,step,time,d){
    const reading=closedRating(source,step,time,'All');
    if(!reading)return null;
    const {closeTime,value,direction}=reading;
    return {closeTime,value,category:!direction?2:direction===d?1:3};
  }

  const targetsByMinutes={15:5,60:15,240:25};
  const defaultTarget=barMs=>targetsByMinutes[barMs/60000];
  const targetPrice=(entry,d,pct)=>entry*(1+d*pct/100);
  const reachedLevel=(price,open,d,level)=>d*(price-open)>0&&d*(price-level)>=-Number.EPSILON*level*8;

  // A candle identifies a time window for a wick. Only the open is timed exactly.
  function firstTouch(m,trade,pct,barMs){
    const {start,end,d,why}=trade;
    const level=targetPrice(trade.open,d,pct);
    if(!Number.isFinite(level))return null;
    const epsilon=Number.EPSILON*level*8;
    const reached=price=>reachedLevel(price,trade.open,d,level);
    for(let i=start;i<=end;i++){
      const bar=m.b[i],from=bar.t-m.b[start].t;
      if(reached(bar.o))return {from,to:from};
      const extreme=d>0?bar.h:bar.l;
      if(i===end){
        if(why==='Разворот')return null; // filled at the open
        const carried=i>start?m.rows[i-1]:null;
        const openingStop=carried?carried.stop:why==='Стоп'?trade.stop:undefined;
        if(Number.isFinite(openingStop)&&d*(bar.o-openingStop)<=epsilon)return null;
        // A trailing exit that required a fresh activation beyond the target
        // proves a touch, even when the eventual exit fill is below the target.
        const activatedBeyond=why==='Трейлинг'&&!carried?.active&&reached(trade.activation);
        if(reached(trade.close)||activatedBeyond)return {from,to:from+barMs};
        return reached(extreme)?{ambiguous:true}:null;
      }
      if(reached(extreme))return {from,to:from+barMs};
    }
    return null;
  }

  function targetSummary(m,trades,barMs,entry,d,pct=defaultTarget(barMs)){
    const price=targetPrice(entry,d,pct);
    if(!Number.isFinite(pct)||pct<=0||!Number.isFinite(price)||price<0)return null;
    let ambiguous=0;
    const earliest=[],latest=[];
    for(const trade of trades){
      const touch=firstTouch(m,trade,pct,barMs);
      if(touch?.ambiguous)ambiguous++;
      else if(touch){earliest.push(touch.from);latest.push(touch.to)}
    }
    const n=trades.length,hits=earliest.length;
    return {pct,price,n,hits,ambiguous,
      low:n?100*hits/n:null,high:n?100*(hits+ambiguous)/n:null,
      medianFrom:stats.metrics(earliest).median,medianTo:stats.metrics(latest).median};
  }

  function priorTrades(m,i){
    return m.trades.filter(tr=>tr.d===m.rows[i].entry&&tr.start>=stats.warmup&&tr.end<i);
  }
  function entryPrice(m,i){
    const row=m.rows[i];
    return row.open??row.exits.find(tr=>tr.start===i)?.open??m.b[i].o;
  }
  function targetForEntry(m,i,barMs,pct,prior=priorTrades(m,i)){
    return targetSummary(m,prior,barMs,entryPrice(m,i),m.rows[i].entry,pct);
  }
  function completedBefore(m,before,d){
    return m.trades.filter(tr=>tr.d===d&&tr.start>=stats.warmup&&m.b[tr.end].t<before);
  }
  function targetFromArchive(m,before,d,entry,barMs,pct){
    const prior=completedBefore(m,before,d);
    const target=targetSummary(m,prior,barMs,entry,d,pct);
    if(!target)return null;
    return {...target,sourceFirst:prior.length?m.b[prior[0].start].t:null,
      sourceLast:prior.length?m.b[prior.at(-1).start].t:null};
  }

  // The lookup is anchored to the entry's UTC timestamp on each independent series.
  function closedRating(src,step,time,group){
    if(!src?.b.length)return null;
    const open=time-time%step-step;
    const i=(open-src.b[0].t)/step;
    if(!Number.isInteger(i)||i+1<stats.warmup||src.b[i]?.t!==open||
       (src.live&&i===src.b.length-1))return null;
    const score=src.scores[i],value=score?.[group];
    if(score?.t!==open||!Number.isFinite(value))return null;
    return {value,direction:value>.1?1:value<-.1?-1:0,closeTime:open+step};
  }

  // Six consecutive closed 4h candles make one UTC day. A gap restarts the warmup.
  function dailyRatingSeries(source){
    const step=tr.intervals['4h'],bars=source.b,closed=bars.length-Number(!!source.live);
    const segments=[];
    let days;
    for(let i=0;i+6<=closed;i++){
      const {t,o}=bars[i];
      if(t%dayMs!==0)continue;
      const candles=bars.slice(i,i+6);
      if(!candles.every((bar,j)=>bar.t===t+j*step))continue;
      if(!days||days.at(-1).t+dayMs!==t){days=[];segments.push(days)}
      days.push({t,o,h:Math.max(...candles.map(x=>x.h)),l:Math.min(...candles.map(x=>x.l)),
        c:candles[5].c,v:candles.reduce((sum,x)=>sum+x.v,0)});
      i+=5;
    }
    return segments.filter(b=>b.length>=stats.warmup).map(b=>({b,scores:tr.ratings(b),live:false}));
  }

  function dailyBreakdown(history,matches,daily,before,entry,d,barMs,pct){
    const at=time=>{
      for(const src of daily.sources){
        const reading=closedRating(src,dayMs,time,daily.group);
        if(reading)return reading;
      }
      return null;
    };
    const reading=at(before);
    if(!matches)return {reading,groups:null,missing:0};
    const buckets={aligned:[],neutral:[],opposed:[]};
    let missing=0;
    for(const trade of matches){
      const past=at(history.b[trade.start].t);
      if(!past){missing++;continue}
      const key=past.direction===0?'neutral':past.direction===trade.d?'aligned':'opposed';
      buckets[key].push(trade);
    }
    const groups=Object.fromEntries(Object.entries(buckets).map(([key,trades])=>
      [key,targetSummary(history,trades,barMs,entry,d,pct)]));
    return {reading,groups,missing};
  }

  function alignment(current,i,history,columns,barMs,pct,daily=null){
    const before=current.b[i].t,d=current.rows[i].entry;
    // On the entry timeframe use the exact model that generated that fill.
    const snapshot=(t,model)=>columns.map(col=>{
      for(const src of col.primary?[model]:col.sources){
        const reading=closedRating(src,col.step,t,col.group);
        if(reading)return reading;
      }
      return null;
    });
    const readings=snapshot(before,current),complete=readings.every(Boolean),matches=[];
    let eligible=0,covered=0,first=null,last=null;
    for(const trade of completedBefore(history,before,d)){
      if(history.live&&trade.end===history.b.length-1&&trade.why!=='Разворот')continue;
      eligible++;
      const time=history.b[trade.start].t,past=snapshot(time,history);
      if(!past.every(Boolean))continue;
      covered++;
      first??=time;last=time;
      if(complete&&past.every((r,j)=>r.direction===readings[j].direction))matches.push(trade);
    }
    const entry=complete?entryPrice(current,i):null;
    const result={readings,eligible,covered,first,last,
      target:complete?targetSummary(history,matches,barMs,entry,d,pct):null};
    if(daily)result.daily=dailyBreakdown(history,complete?matches:null,daily,before,entry,d,barMs,pct);
    return result;
  }

  function tradeAt(m,i){
    return m.pos?.start===i?m.pos:m.trades.find(tr=>tr.start===i);
  }
  function entryZones(m,i,price,tick){
    const trade=tradeAt(m,i);
    if(!trade||!Number.isFinite(price))return null;
    const {open,d,start,end}=trade;
    // At the fill only the previous ATR is available. The row stop already
    // includes the entry candle's subsequent ratchet and ATR update.
    const atr=m.vol[i-1];
    const level=factor=>Number.isFinite(atr)?Math.round((open+d*factor*atr)/tick)*tick:null;
    return {start,end,exitAtOpen:trade.why==='Разворот',open,target:price,stop:level(-3),activation:level(5)};
  }

  // Sample exactly the first n complete candles, without the next open or
  // any part of the exit candle. A negative move is adverse for either side.
  function checkpoint(m,trade,n,pct){
    const {start,open,d}=trade,level=targetPrice(open,d,pct);
    const move=price=>100*d*(price-open)/open;
    let worst=0;
    for(let i=start;i<start+n;i++){
      const bar=m.b[i];
      if(reachedLevel(d>0?bar.h:bar.l,open,d,level))return null;
      worst=Math.min(worst,move(d>0?bar.l:bar.h));
    }
    return {move:move(m.b[start+n-1].c),worst};
  }
  // A reversal closes at the next open, at the same timestamp as the
  // preceding close. For other exits the candle close confirms the outcome.
  const barsToExit=trade=>trade.end-trade.start+Number(trade.why!=='Разворот');
  function afterEntry(m,i,source,barMs,pct,requested=null){
    const trade=tradeAt(m,i);
    if(!trade||!Number.isFinite(pct)||pct<=0||targetPrice(trade.open,trade.d,pct)<0)return null;
    const lastClosed=m.b.length-1-Number(!!m.live);
    const closed=trade.end!=null&&(trade.end<=lastClosed||trade.why==='Разворот');
    const max=closed?barsToExit(trade):lastClosed-i+1;
    const n=Math.min(max,Math.max(1,requested??max));
    const state={n,max};
    if(closed&&n===max){
      const touch=firstTouch(m,trade,pct,barMs);
      return {...state,status:touch?.ambiguous?'uncertain':touch?'closedHit':'closedMiss'};
    }
    if(!n)return {...state,status:'waiting'};
    const now=checkpoint(m,trade,n,pct);
    if(!now)return {...state,status:'hit'};
    const eligible=[],similar=[],tolerance=.5;
    const prior=completedBefore(source,m.b[i].t,trade.d);
    for(const past of prior){
      if(barsToExit(past)<=n)continue;
      const then=checkpoint(source,past,n,pct);
      if(!then)continue;
      eligible.push(past);
      if(Math.abs(then.move-now.move)<=tolerance+1e-10&&
         Math.abs(then.worst-now.worst)<=tolerance+1e-10)similar.push(past);
    }
    const summarize=rows=>targetSummary(source,rows,barMs,trade.open,trade.d,pct);
    return {...state,...now,status:'open',tolerance,at:m.b[i+n-1].t+barMs,
      sameAge:summarize(eligible),similar:summarize(similar)};
  }

  // With a context step, group ETH trades by BTC bias. Otherwise group
  // BTC trades by the existing entry types. No re-simulation or future exits.
  function review(m,i,source,step,period,barMs,pct){
    const d=m.rows[i]?.entry;
    if(!d||!m.scores[i-1])return null;
    const type=stats.type(m.rows,i);
    const peer=step?context(source,step,m.b[i].t,d):null;
    const category=step?(peer?.category??null):type;
    let prior=priorTrades(m,i);
    const target=targetForEntry(m,i,barMs,pct,prior);
    const cut=Math.floor(prior.length/2);
    if(period==='early')prior=prior.slice(0,cut);
    if(period==='recent')prior=prior.slice(cut);
    // 0 = all prior trades, 4 = the comparable subset with BTC history.
    const groups=[[],[],[],[],[]];
    for(const tr of prior){
      const id=step?context(source,step,m.b[tr.start].t,d)?.category:stats.type(m.rows,tr.start);
      const pct=(tr.close-tr.open)/tr.open*tr.d*100||0;
      groups[0].push(pct);
      if(id){groups[id].push(pct);groups[4].push(pct)}
    }
    return {d,type,peer,category,target,score:m.scores[i-1],signal:m.rows[i-1].signal,
      first:prior.length?m.b[prior[0].start].t:null,last:prior.length?m.b[prior.at(-1).start].t:null,
      groups:groups.map(stats.metrics)};
  }
  return {context,closedRating,review,targetSummary,targetForEntry,targetFromArchive,entryPrice,defaultTarget,entryZones,afterEntry,alignment,dailyRatingSeries};
})(typeof module==='undefined'?EntryStats:require('./entry-stats.js'),typeof module==='undefined'?TR:require('./core.js'));
if(typeof module!=='undefined')module.exports=ReviewData;
