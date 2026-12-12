// SPDX-License-Identifier: MPL-2.0
'use strict';
// A fresh spot quote for the optional study when browser-to-exchange requests fail.
module.exports=async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='GET')return res.status(405).end();
  const symbol=req.query?.symbol;
  if(!['ETHUSDT','BTCUSDT'].includes(symbol))return res.status(400).end();
  try{
    const reply=await fetch('https://data-api.binance.vision/api/v3/ticker/24hr?symbol='+symbol,{
      signal:AbortSignal.timeout(8000),redirect:'error',cache:'no-store'
    });
    if(!reply.ok)throw Error();
    const tick=await reply.json(),price=Number(tick.lastPrice),at=Number(tick.closeTime);
    if(tick.symbol!==symbol||!Number.isFinite(price)||price<=0||!Number.isSafeInteger(at)||at<=0)throw Error();
    return res.status(200).json({price,at});
  }catch{return res.status(502).json({error:'Нет свежей котировки Binance.'})}
};
