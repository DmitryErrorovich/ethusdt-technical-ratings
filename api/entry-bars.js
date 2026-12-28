// SPDX-License-Identifier: MPL-2.0
'use strict';
// Optional detail for the selected cursor. Only closed 5m trade candles.
const F=300000, count=96;
function price(v){
  if(typeof v==='string'&&!/^\d+(?:\.\d+)?$/.test(v))throw Error();
  if(!['number','string'].includes(typeof v)||!Number.isFinite(+v)||+v<=0)throw Error();
  return +v;
}
module.exports=async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  if(req.method!=='GET')return res.status(405).end();
  const {symbol,market,at:cursor}=req.query||{};
  if(symbol!=='ETHUSDT'||!['spot','perp'].includes(market)||
     typeof cursor!=='string'||!/^[1-9]\d{12}$/.test(cursor)||
     Object.keys(req.query).some(k=>!['symbol','market','at'].includes(k)))
    return res.status(400).end();
  const at=+cursor,now=Date.now(),end=at-at%F,start=end-count*F;
  // A small live clock skew is harmless only within the same open candle.
  if(at>now+5000||end>now)return res.status(400).end();
  const base=market==='spot'?'https://data-api.binance.vision/api/v3/klines':
    'https://fapi.binance.com/fapi/v1/klines';
  const query=new URLSearchParams({symbol,interval:'5m',startTime:start,endTime:end-1,limit:count});
  try{
    const reply=await fetch(base+'?'+query,{signal:AbortSignal.timeout(8000),redirect:'error',cache:'no-store'});
    if(!reply.ok)throw Error();
    const rows=await reply.json();
    if(!Array.isArray(rows)||rows.length!==count)throw Error();
    const b=rows.map((row,i)=>{
      const t=start+i*F;
      if(!Array.isArray(row)||row[0]!==t||row[6]!==t+F-1)throw Error();
      const [o,h,l,c]=row.slice(1,5).map(price);
      if(h<Math.max(o,c)||l>Math.min(o,c))throw Error();
      return {t,o,h,l,c};
    });
    return res.status(200).json({symbol,market,at,b});
  }catch{return res.status(502).end()}
};
