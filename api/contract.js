// SPDX-License-Identifier: MPL-2.0
'use strict';
// Optional, read-only USDⓈ-M snapshot. Never substitute a spot or mark price.
const Q=900000, pairs=['ETHUSDT','BTCUSDT'];
const quarter=t=>t-t%Q;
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
module.exports=async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  if(req.method!=='GET')return res.status(405).end();
  const {symbol,from,at:cursor}=req.query||{},now=Date.now(),replay=cursor!==undefined;
  const stamp=v=>typeof v==='string'&&/^[1-9]\d{12}$/.test(v);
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
