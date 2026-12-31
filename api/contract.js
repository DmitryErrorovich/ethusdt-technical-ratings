// SPDX-License-Identifier: MPL-2.0
'use strict';
// Optional, read-only USDⓈ-M snapshot. Never substitute a spot or mark price.
const Q=900000, pairs=['ETHUSDT','BTCUSDT'];
const quarter=t=>t-t%Q;
const stamp=v=>typeof v==='string'&&/^[1-9]\d{12}$/.test(v);
function number(value){
  if(typeof value==='string'&&!/^\d+(?:\.\d+)?$/.test(value))throw Error();
  if(!['number','string'].includes(typeof value)||!Number.isFinite(+value)||+value<=0)throw Error();
  return +value;
}
async function get(path,signal){
  const res=await fetch('https://fapi.binance.com/fapi/'+path,{
    signal,redirect:'error',cache:'no-store'
  });
  if(!res.ok)throw Object.assign(Error(),{status:res.status});
  return res.json();
}
// Cache only the contract metadata in this process, never quotes or bars.
const ticks=new Map();
async function tickFor(symbol,signal){
  const cached=ticks.get(symbol);
  if(cached?.until>Date.now())return cached.tick;
  const data=await get('v1/exchangeInfo',signal);
  const market=data.symbols.find(s=>s.symbol===symbol);
  if(market?.contractType!=='PERPETUAL'||market.status!=='TRADING'||
     market.quoteAsset!=='USDT'||market.marginAsset!=='USDT')throw Error();
  const tick=number(market.filters.find(f=>f.filterType==='PRICE_FILTER')?.tickSize);
  ticks.set(symbol,{tick,until:Date.now()+300000});
  return tick;
}
// Optional 1m path for the ETH 1h reference plan only. The plan lasts 360
// minutes and its last observation window can last another 60 minutes.
function cents(value){
  if(typeof value==='string'&&!/^\d+(?:\.\d{1,2}0*)?$/.test(value))throw Error();
  const p=number(value),c=Math.round(100*p);
  if(c<1||c>20000000||c/100!==p)throw Error();
  return c;
}
async function minuteHistory(query,res,now){
  const {symbol,from,minutes,at:cursor}=query,M=60000,replay=cursor!==undefined;
  const latest=query.latest==='1';
  if(symbol!=='ETHUSDT'||minutes!=='1'||!stamp(from)||+from%(60*M)||
     Object.keys(query).some(k=>!['symbol','from','minutes',latest?'latest':'at'].includes(k))||
     (latest&&replay)||
     (replay&&(!stamp(cursor)||+cursor%M||+cursor>now)))return res.status(400).end();
  const t=+from,at=replay?+cursor:now-now%M,count=(at-t)/M;
  if(count<0||count>420||(!replay&&count===420))return res.status(400).end();
  // At +420 the observer has finished. No next opening may be consumed.
  const limit=count===420?count:count+1;
  try{
    const signal=AbortSignal.timeout(8000);
    const params=new URLSearchParams({symbol,interval:'1m',startTime:t,endTime:t+limit*M-1,limit});
    const [tick,rows]=await Promise.all([
      tickFor(symbol,signal),get('v1/klines?'+params,signal)
    ]);
    if(tick!==.01||!Array.isArray(rows)||rows.length!==limit)throw Error();
    const bars=[],timestamps=[];
    let open=null,active=null;
    for(let i=0;i<limit;i++){
      const row=rows[i],time=t+i*M;
      if(!Array.isArray(row)||row[0]!==time)throw Error();
      const o=cents(row[1]);
      // Only the explicit live quote mode may read beyond the last opening.
      if(i===count){
        open=o;
        if(!latest)break;
      }
      if(row[6]!==time+M-1)throw Error();
      const h=cents(row[2]),l=cents(row[3]),c=cents(row[4]);
      if(h<Math.max(o,c)||l>Math.min(o,c))throw Error();
      if(i===count)active=[o,h,l,c];
      else {bars.push([o,h,l,c]);timestamps.push(time)}
    }
    // Keep the developing candle outside the closed prefix. Its scheduled
    // end time is not the time of the latest trade.
    const quote=latest?await get('v2/ticker/price?symbol='+symbol,signal):null;
    const served=Date.now();
    if(served<now||(!replay&&served>=at+M))throw Error();
    if(latest){
      if(quote.symbol!==symbol||!Number.isSafeInteger(quote.time)||quote.time<at||
         quote.time>=at+M||quote.time-served>5000||served-quote.time>=M)throw Error();
      const price=cents(quote.price);
      active[1]=Math.max(active[1],price);
      active[2]=Math.min(active[2],price);
      active[3]=price;
    }
    return res.status(200).json({symbol,market:'USD-M',interval:'1m',t,at,
      asOf:replay?at:served,served,bars,timestamps,open,...(latest?{active,quoteAt:quote.time}:{})});
  }catch(e){
    return res.status([418,429].includes(e?.status)?503:502).json({error:'Нет минутных данных Binance USD-M.'});
  }
}
module.exports=async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  if(req.method!=='GET')return res.status(405).end();
  const {symbol,from,at:cursor}=req.query||{},now=Date.now(),replay=cursor!==undefined;
  if(req.query?.minutes!==undefined)return minuteHistory(req.query,res,now);
  if(!pairs.includes(symbol)||Object.keys(req.query).some(k=>!['symbol','from','at'].includes(k))||
    (replay&&(!stamp(cursor)||+cursor%Q||+cursor>now))||
    (from!==undefined&&(!stamp(from)||+from>(replay?+cursor:now+5000))))
    return res.status(400).end();
  const last=replay?+cursor:quarter(now);
  // Two completed 4h ranges plus the current one for the pullback check.
  // Cap older plans at seven days plus a buffer; the UI detects a missing start.
  const recent=last-48*Q;
  const start=from===undefined?recent:Math.max(last-699*Q,Math.min(recent,quarter(+from)));
  const limit=1+(last-start)/Q;
  try{
    const signal=AbortSignal.timeout(8000);
    const [tick,rows]=await Promise.all([
      tickFor(symbol,signal),
      get('v1/klines?'+new URLSearchParams({symbol,interval:'15m',startTime:start,limit}),signal)
    ]);
    if(!Array.isArray(rows)||rows.length!==limit)throw Error();
    const b=rows.map((row,i)=>{
      const t=start+i*Q;
      if(!Array.isArray(row)||row[0]!==t)throw Error();
      // The replay cursor is an opening. Even if the exchange has the full
      // candle already, never consult a later high, low or close at this point.
      if(replay&&t===last){
        const o=number(row[1]);
        return {t,o,h:o,l:o,c:o};
      }
      if(row[6]!==t+Q-1)throw Error();
      const [o,h,l,c]=row.slice(1,5).map(number);
      if(h<Math.max(o,c)||l>Math.min(o,c))throw Error();
      return {t,o,h,l,c};
    });
    if(replay)return res.status(200).json({symbol,price:b.at(-1).o,at:last,tick,b});
    // Read the latest trade *after* the candles. An interval end timestamp
    // on a developing candle is in the future and cannot timestamp a quote.
    const quote=await get('v2/ticker/price?symbol='+symbol,signal);
    const price=number(quote.price),at=quote.time,served=Date.now();
    if(quote.symbol!==symbol||!Number.isSafeInteger(at)||served-at>=90000||at-served>5000||
       quarter(at)!==last||quarter(served)!==last)throw Error();
    const tail=b.at(-1);
    tail.c=price;tail.h=Math.max(price,tail.h);tail.l=Math.min(price,tail.l);
    return res.status(200).json({symbol,price,at,tick,b});
  }catch(e){
    return res.status([418,429].includes(e?.status)?503:502).json({error:'Нет свежих данных Binance USD-M.'});
  }
};
