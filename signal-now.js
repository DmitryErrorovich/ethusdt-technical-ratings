// SPDX-License-Identifier: MPL-2.0
'use strict';
const SignalNow=((touch,stats)=>{
  const quarter=900000,hour=4*quarter;
  const tolerance=.5;

  // Keep the most recent fill for each side, even after a reversal or an exit.
  // Stop/trailing exits are only timed to a bar. A reversal fills at its open.
  function snapshot(m,step){
    const signals=[];
    for(const d of [1,-1]){
      const trade=m.pos?.d===d?m.pos:m.trades.findLast(t=>t.d===d);
      if(!trade)continue;
      const signal={d,entryAt:m.b[trade.start].t,open:trade.open};
      if(trade.end!=null){
        signal.exitAt=m.b[trade.end].t;
        signal.exitPrice=trade.close;
        signal.reason=trade.why;
        signal.provisional=!!m.live&&trade.end===m.b.length-1&&trade.why!=='Разворот';
        signal.exitUntil=signal.exitAt+(trade.why==='Разворот'?0:step);
      }
      signals.push(signal);
    }
    return {updated:m.updated,signals:signals.sort((a,b)=>b.entryAt-a.entryAt)};
  }

  // At the delayed checkpoint we need the position state at that instant,
  // not its eventual result. Do not infer the time of an intrabar exit.
  function survival(model,trade,at,step){
    if(at===model.b[trade.start].t)return 'open';
    if(at>=model.b.at(-1).t+step||(Number.isFinite(model.updated)&&at>model.updated))return 'uncovered';
    if(trade.end==null)return 'open';
    const exit=model.b[trade.end];
    if(at<exit.t)return 'open';
    if(at>=exit.t+step||trade.why==='Разворот')return 'closed';
    const carried=model.rows[trade.end-1]?.stop;
    if(trade.start<trade.end&&Number.isFinite(carried)&&trade.d*(exit.o-carried)<=1e-8)return 'closed';
    return at===exit.t?'open':'unknown';
  }

  function compare({signal,quote,at,target,stop,hours,model,step,sources,observeDelayed}){
    if(!model||!signal||signal.reason||!(signal.entryAt<=at)||
       ![quote,target,stop,signal.open].every(x=>Number.isFinite(x)&&x>0)||
       !Number.isInteger(hours)||hours<1||hours>168||
       !(signal.d*(target-quote)>0&&signal.d*(stop-quote)<0))return null;
    const age=Math.floor((at-signal.entryAt)/quarter)*quarter,span=hours*hour;
    const move=100*signal.d*(quote/signal.open-1);
    const bucket=()=>({target:0,stop:0,neither:0,unknown:0,n:0});
    const immediate=bucket(),delayed=bucket();
    let alive=0,uncertain=0,first=null,last=null;
    const quarters=sources[quarter]||[];
    function window(start){
      if(start+span>signal.entryAt)return null;
      // Prefer hourly bars as in the weekly study. Use the strategy's longer
      // archive or quarter-hour bars for other alignments and horizons.
      for(const size of [hour,4*hour,quarter]){
        if(start%size||span%size)continue;
        const bars=touch.windowAt(sources[size]||[],start,size,span/size);
        if(bars)return {bars,size};
      }
      return null;
    }
    function record(sample,data,open){
      const level=p=>Number((open*(p/quote)).toFixed(10));
      sample[touch.firstHit(data.bars,quarters,level(target),level(stop),signal.d>0,data.size)]++;
      sample.n++;
    }
    const trades=model.pos?[...model.trades,model.pos]:model.trades;
    for(const trade of trades){
      if(trade.d!==signal.d||trade.start<stats.warmup)continue;
      const start=model.b[trade.start].t;
      if(start>=signal.entryAt)continue;
      const fromEntry=window(start);
      if(fromEntry){
        record(immediate,fromEntry,trade.open);
        first??=start;last=start;
      }
      const checkpoint=start+age;
      if(checkpoint+span>signal.entryAt)continue;
      const state=survival(model,trade,checkpoint,step);
      if(state==='closed'||state==='uncovered')continue;
      const later=age===0?fromEntry:window(checkpoint);
      if(!later)continue;
      const anchor=age===0?trade.open:later.bars[0].o;
      const then=100*signal.d*(anchor/trade.open-1);
      const similar=Math.abs(then-move)<=tolerance+1e-10;
      if(state==='unknown'){if(similar)uncertain++;continue}
      alive++;
      if(similar){
        record(delayed,later,anchor);
        if(observeDelayed)observeDelayed(later.bars,anchor);
      }
    }
    return {age,move,immediate,delayed,alive,uncertain,tolerance,first,last};
  }
  return {snapshot,compare};
})(typeof module==='undefined'?TouchStudy:require('./touch-data.js'),
   typeof module==='undefined'?EntryStats:require('./entry-stats.js'));
if(typeof module!=='undefined')module.exports=SignalNow;
