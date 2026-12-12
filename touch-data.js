// SPDX-License-Identifier: MPL-2.0
'use strict';
const TouchStudy=(()=>{
  const hour=3600000, quarter=hour/4, week=168*hour;
  function price(raw){
    const value=String(raw??'').trim();
    return /^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(value)?Number(value.replace(',','.')):NaN;
  }

  // The sources contain regular Binance candles. Verify the entire window before
  // counting even an early hit, so having a shorter future cannot bias the sample.
  function windowAt(sources,start,step,count){
    for(const source of sources){
      if(!source?.b.length)continue;
      const bars=source.b, i=(start-bars[0].t)/step;
      if(!Number.isInteger(i)||i<0||i+count>bars.length-Number(!!source.live))continue;
      if(bars[i].t!==start||bars[i+count-1].t!==start+(count-1)*step)continue;
      const window=bars.slice(i,i+count);
      if(window.every((bar,j)=>bar.t===start+j*step))return window;
    }
    return null;
  }
  function touch(bar,goal,stop,long){
    const upper=long?goal:stop,lower=long?stop:goal;
    const up=long?'target':'stop',down=long?'stop':'target';
    if(bar.o>=upper)return up;
    if(bar.o<=lower)return down;
    if(bar.h>=upper)return bar.l<=lower?'unknown':up;
    return bar.l<=lower?down:'neither';
  }
  function firstHit(bars,quarters,goal,stop,long,step=hour){
    for(const bar of bars){
      const outcome=touch(bar,goal,stop,long);
      if(outcome==='neither')continue;
      if(outcome!=='unknown')return outcome;
      if(step===quarter)return 'unknown';
      const fine=windowAt(quarters,bar.t,quarter,step/quarter);
      if(!fine||fine[0].o!==bar.o||fine.at(-1).c!==bar.c||
         Math.max(...fine.map(b=>b.h))!==bar.h||Math.min(...fine.map(b=>b.l))!==bar.l)return 'unknown';
      for(const child of fine){
        const result=touch(child,goal,stop,long);
        if(result!=='neither')return result;
      }
      return 'unknown';
    }
    return 'neither';
  }

  function compare({quote,at,target,stop,hours,hourly,quarters=[]}){
    if(![quote,at,target,stop].every(x=>Number.isFinite(x)&&x>0)||
       !(Math.min(target,stop)<quote&&quote<Math.max(target,stop))||
       !Number.isInteger(hours)||hours<1||hours>168)return null;
    const counts={target:0,stop:0,neither:0,unknown:0};
    const bucket=Math.floor(at/hour)*hour;
    let n=0,first=null,last=null;
    for(let w=1;w<=156;w++){
      const start=bucket-w*week;
      const bars=windowAt(hourly,start,hour,hours);
      if(!bars)continue;
      const open=bars[0].o;
      // Use the exchange's decimal precision to remove floating point noise at a touch.
      const level=p=>Number((open*(p/quote)).toFixed(10));
      counts[firstHit(bars,quarters,level(target),level(stop),target>quote)]++;
      first=start;
      if(!n)last=start;
      n++;
    }
    return {counts,n,first,last};
  }
  return {price,compare,firstHit,windowAt};
})();
if(typeof module!=='undefined')module.exports=TouchStudy;
