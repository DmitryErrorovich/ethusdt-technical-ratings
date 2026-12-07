// SPDX-License-Identifier: MPL-2.0
'use strict';
const ReviewData=((stats)=>{
  // Binance spot bars align to UTC. Require the exact last closed bar,
  // not merely the newest score in the cache or a neighbouring timestamp.
  function context(source,step,time,d){
    const t=time-time%step-step;
    const i=(t-source?.b[0]?.t)/step;
    if(!Number.isInteger(i)||i+1<stats.warmup||source.b[i]?.t!==t||
       (source.live&&i===source.b.length-1))return null;
    const s=source.scores[i];
    if(s?.t!==t||!Number.isFinite(s.All))return null;
    const bias=s.All>.1?1:s.All<-.1?-1:0;
    return {closeTime:t+step,value:s.All,category:!bias?2:bias===d?1:3};
  }

  const targetsByMinutes={15:5,60:15,240:25};
  const defaultTarget=barMs=>targetsByMinutes[barMs/60000];
  const targetPrice=(entry,d,pct)=>entry*(1+d*pct/100);

  // A candle identifies a time window for a wick. Only the open is timed exactly.
  function firstTouch(m,trade,pct,barMs){
    const {start,end,d,why}=trade;
    const level=targetPrice(trade.open,d,pct);
    if(!Number.isFinite(level))return null;
    const epsilon=Number.EPSILON*level*8;
    const reached=price=>d*(price-trade.open)>0&&d*(price-level)>=-epsilon;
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
  function targetFromArchive(m,before,d,entry,barMs,pct){
    const prior=m.trades.filter(tr=>tr.d===d&&tr.start>=stats.warmup&&m.b[tr.end].t<before);
    const target=targetSummary(m,prior,barMs,entry,d,pct);
    if(!target)return null;
    return {...target,sourceFirst:prior.length?m.b[prior[0].start].t:null,
      sourceLast:prior.length?m.b[prior.at(-1).start].t:null};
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
  return {context,review,targetSummary,targetForEntry,targetFromArchive,entryPrice,defaultTarget};
})(typeof module==='undefined'?EntryStats:require('./entry-stats.js'));
if(typeof module!=='undefined')module.exports=ReviewData;
