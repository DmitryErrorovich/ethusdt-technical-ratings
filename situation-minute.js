// SPDX-License-Identifier: MPL-2.0
'use strict';
// One UTC quarter at most. Only the caller sets the exclusive end of the last
// complete minute. No timers between requests, storage, signals or model writes.
const SituationMinute=(()=>{
  const M=60000,Q=15*M;
  const windowOK=(start,end)=>Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&
    start>=0&&end<8e15&&start%Q===0&&end%M===0&&end>start&&end<=start+Q;
  const units=v=>Math.round(v*1e8);
  const decimal=v=>Number.isFinite(v)&&v>=0&&Number.isSafeInteger(units(v))&&units(v)/1e8===v;
  const price=v=>decimal(v)&&v>0;
  const valid=(b,t)=>b?.t===t&&[b.o,b.h,b.l,b.c].every(price)&&decimal(b.v)&&
    b.h>=Math.max(b.o,b.c)&&b.l<=Math.min(b.o,b.c);

  function read({bars,start,end,level,d,quarter=null}={}){
    if(!windowOK(start,end)||!Array.isArray(bars)||bars.length!==(end-start)/M||
        !price(level)||(d!==1&&d!==-1))return null;
    let high=-Infinity,low=Infinity,volume=0,beyond=0,firstAt=null;
    for(let i=0;i<bars.length;i++){
      const b=bars[i];
      if(!valid(b,start+i*M))return null;
      high=Math.max(high,b.h);low=Math.min(low,b.l);volume+=units(b.v);
      if(d*(b.c-level)>0){beyond++;firstAt??=b.t+M}
    }
    const complete=end===start+Q,last=bars.at(-1).c,passed=d*(last-level)>0;
    // Never use the wick of an unfinished quarter. A closed quarter must agree
    // on all four prices and on the sum of the base volumes in 10^-8 units.
    if(complete){
      if(!valid(quarter,start)||bars[0].o!==quarter.o||last!==quarter.c||
          high!==quarter.h||low!==quarter.l||volume!==units(quarter.v))return null;
    }else if(quarter!==null)return null;
    const gap=d*((d===1?high:low)-level);
    return {count:bars.length,beyond,firstAt,last,passed,confirmed:complete?passed:null,
      touch:gap>=0,pierce:gap>0};
  }

  const unavailable=()=>Error('Нет проверенных минутных свечей.');
  function number(x){
    if(typeof x==='number')return x;
    if(typeof x!=='string'||!/^\d{1,8}(?:\.\d{1,8})?$/.test(x))throw unavailable();
    return Number(x);
  }
  function parse(rows,start,end){
    if(!Array.isArray(rows)||rows.length!==(end-start)/M)throw unavailable();
    return Array.from(rows,(r,i)=>{
      const t=start+i*M;
      if(!Array.isArray(r)||r.length!==12||r[0]!==t||r[6]!==t+M-1)throw unavailable();
      const [o,h,l,c,v]=r.slice(1,6).map(number),bar={t,o,h,l,c,v};
      if(!valid(bar,t))throw unavailable();
      return bar;
    });
  }
  let retryAt=0;
  const limited=()=>Object.assign(unavailable(),{retryAt});
  async function load({symbol,start,end,hosts,signal}={}){
    if(!windowOK(start,end)||!['ETHUSDT','BTCUSDT'].includes(symbol)||
        !Array.isArray(hosts)||!hosts.length||hosts.length>2||
        !Array.from(hosts).every(h=>['','https://data-api.binance.vision','https://api.binance.com'].includes(h)))
      throw unavailable();
    const params=new URLSearchParams({symbol,interval:'1m',endTime:end-1,limit:(end-start)/M});
    for(const host of new Set(hosts)){
      if(signal?.aborted)throw signal.reason;
      if(Date.now()<retryAt)throw limited();
      const ctrl=new AbortController(),abort=()=>ctrl.abort();
      signal?.addEventListener('abort',abort,{once:true});
      const timer=setTimeout(abort,13000);
      try{
        const res=await fetch(host+'/api/v3/klines?'+params,{
          credentials:'omit',cache:'no-store',signal:ctrl.signal});
        if(res.status===429||res.status===418){
          const wait=Number(res.headers?.get('Retry-After'));
          retryAt=Math.max(retryAt,Date.now()+1000*(Number.isFinite(wait)&&wait>0?wait:300));
          throw limited();
        }
        if(!res.ok)throw unavailable();
        const rows=await res.json();
        if(ctrl.signal.aborted)throw unavailable();
        return parse(rows,start,end);
      }catch(e){
        if(signal?.aborted)throw signal.reason;
        if(e?.retryAt)throw e;
      }finally{
        clearTimeout(timer);
        signal?.removeEventListener('abort',abort);
      }
    }
    throw unavailable();
  }
  return {read,load};
})();
if(typeof module!=='undefined')module.exports=SituationMinute;
