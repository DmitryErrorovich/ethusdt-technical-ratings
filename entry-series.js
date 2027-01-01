// SPDX-License-Identifier: MPL-2.0
// One ETHUSDT USD-M minute series per signal and cursor. Only completed
// pages survive a refresh. The developing minute is never in the closed path.
;(function(root){
  'use strict';
  const M=60000,H=60*M,PAGE=360*M,WEEK=7*24*H;
  // Only fully closed six-hour blocks for a single long 4h signal. Never reuse
  // a live range or price. Each snapshot still checks every page boundary.
  let archive=null;
  const cents=p=>Number.isSafeInteger(p)&&p>0&&p<=20000000;
  function check(ok){
    if(!ok)throw Error('Не удалось сверить минутную историю ETHUSDT USD-M.');
  }
  function bar(row){
    check(Array.isArray(row)&&row.length===4);
    const [o,h,l,c]=row;
    check(cents(o)&&cents(h)&&cents(l)&&cents(c)&&h>=Math.max(o,c)&&l<=Math.min(o,c));
    return Object.freeze([o,h,l,c]);
  }
  function validate(raw,from,until){
    const received=Date.now();
    check(raw?.symbol==='ETHUSDT'&&raw.market==='USD-M'&&raw.interval==='1m'&&raw.t===from&&
      Number.isSafeInteger(raw.served)&&raw.served<=received+5000&&raw.served>=raw.at&&
      Array.isArray(raw.bars)&&Array.isArray(raw.timestamps)&&raw.bars.length===raw.timestamps.length&&
      raw.at===from+raw.bars.length*M&&raw.at<=from+PAGE&&cents(raw.open));
    const {at,open}=raw,bars=[];
    for(let i=0;i<raw.bars.length;i++){
      check(raw.timestamps[i]===from+i*M);
      bars.push(bar(raw.bars[i]));
    }
    if(until!==null){
      check(at===until&&raw.asOf===at&&!('active' in raw)&&!('quoteAt' in raw));
      return Object.freeze({from,at,bars:Object.freeze(bars),open});
    }
    const active=bar(raw.active),quoteAt=raw.quoteAt;
    check(active[0]===open&&raw.asOf===raw.served&&raw.served<at+M&&received>=at&&received<at+M&&
      Number.isSafeInteger(quoteAt)&&quoteAt>=at&&quoteAt<at+M&&
      quoteAt<=Math.min(raw.served,received)+5000&&received-quoteAt<M);
    return {from,at,bars,open,active,quoteAt};
  }
  async function load(ctx,signal,progress){
    const {t,cursor,pages:cached,last}=ctx,live=cursor===null,now=Date.now();
    const end=live?now-now%M:cursor,from=t-t%H;
    check(Number.isSafeInteger(t)&&t>0&&t%(15*M)===0&&
      Number.isSafeInteger(end)&&end%M===0&&end>=t&&end<=now&&Array.isArray(cached));
    const long=ctx.tf==='4h'&&t%(4*H)===0,limit=long?4*WEEK:WEEK;
    if(end-t>limit)throw Object.assign(Error('От старта сигнала прошло больше '+(long?28:7)+' дней. Минутная оценка недоступна.'),
      {code:'history-limit'});
    const count=Math.floor((end-from)/PAGE);
    check(cached.length<=count&&(last?last.t===t&&last.cursor===cursor&&last.pages===cached:!cached.length));
    const pages=cached.slice(),job=new AbortController(),cancel=()=>job.abort();
    function current(){
      if(signal?.aborted||job.signal.aborted)throw new DOMException('Запрос отменён','AbortError');
      check(ctx.t===t&&ctx.cursor===cursor&&ctx.pages===cached&&ctx.last===last);
    }
    async function read(index,until){
      current();
      const start=from+index*PAGE;
      const params=new URLSearchParams({symbol:'ETHUSDT',minutes:1,from:start});
      if(until===null)params.set('latest',1);
      else params.set('at',until);
      const res=await fetch('/api/contract?'+params,{signal:job.signal,cache:'no-store'});
      check(res.ok);
      const raw=await res.json();
      current();
      return validate(raw,start,until);
    }
    if(long&&archive?.t===t){
      for(let k=pages.length;k<Math.min(count,archive.pages.length);k++)pages.push(archive.pages[k]);
    }
    let i=pages.length,completed=i;
    async function worker(){
      while(i<count){
        const index=i++;
        pages[index]=await read(index,from+(index+1)*PAGE);
        current();
        if(long&&progress)progress(++completed,count);
      }
    }
    signal?.addEventListener('abort',cancel,{once:true});
    try{
      await Promise.all([worker(),worker(),worker()]);
      // At an exact historical page boundary its opening is already available.
      // In live mode always fetch the last trade after the closed prefix.
      const parts=pages.slice();
      if(live||!count||from+count*PAGE<end)parts.push(await read(count,cursor));
      current();
      const tail=parts.at(-1),at=tail.at,all=[];
      let seam;
      for(const part of parts){
        check(part.from===from+all.length*M&&
          (seam===undefined||seam===(part.bars[0]?.[0]??part.open)));
        all.push(...part.bars);seam=part.open;
      }
      const bars=all.slice((t-from)/M);
      check(at===t+bars.length*M&&at-t<=limit);
      const active=live?tail.active:Object.freeze(Array(4).fill(tail.open));
      const quoteAt=live?tail.quoteAt:cursor;
      if(last){
        check(quoteAt>=last.quoteAt&&bars.length>=last.bars.length&&
          last.bars.every((row,k)=>row===bars[k]||row.every((v,j)=>v===bars[k][j])));
        const next=bars[last.bars.length]??active;
        check(next[0]===last.active[0]&&next[1]>=last.active[1]&&next[2]<=last.active[2]);
      }
      if(live){
        const received=Date.now();
        check(received>=at&&received<at+M&&received-quoteAt<M&&quoteAt<=received+5000);
      }
      const result={bars:Object.freeze(bars),active,at,quoteAt};
      ctx.pages=Object.freeze(pages);
      if(long&&(!archive||archive.t!==t||pages.length>archive.pages.length))archive={t,pages:ctx.pages};
      ctx.last=Object.freeze({t,cursor,pages:ctx.pages,...result});
      return result;
    }catch(error){
      if(long&&archive?.t===t&&!signal?.aborted)archive=null;
      cancel();throw error;
    }finally{
      signal?.removeEventListener('abort',cancel);
    }
  }
  const api=Object.freeze({load});
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  else root.EntrySeries=api;
})(globalThis);
