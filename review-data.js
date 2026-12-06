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

  // With a context step, group ETH trades by BTC bias. Otherwise group
  // BTC trades by the existing entry types. No re-simulation or future exits.
  function review(m,i,source,step,period){
    const d=m.rows[i]?.entry;
    if(!d||!m.scores[i-1])return null;
    const type=stats.type(m.rows,i);
    const peer=step?context(source,step,m.b[i].t,d):null;
    const category=step?(peer?.category??null):type;
    let prior=m.trades.filter(tr=>tr.d===d&&tr.start>=stats.warmup&&tr.end<i);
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
    return {d,type,peer,category,score:m.scores[i-1],signal:m.rows[i-1].signal,
      first:prior.length?m.b[prior[0].start].t:null,last:prior.length?m.b[prior.at(-1).start].t:null,
      groups:groups.map(stats.metrics)};
  }
  return {context,review};
})(typeof module==='undefined'?EntryStats:require('./entry-stats.js'));
if(typeof module!=='undefined')module.exports=ReviewData;
