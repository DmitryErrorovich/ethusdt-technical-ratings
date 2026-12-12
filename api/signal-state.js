// SPDX-License-Identifier: MPL-2.0
'use strict';
const TR=require('../core.js');
const {snapshot}=require('../signal-now.js');
const {binance}=require('../monitor.cjs');

// Read-only fallback for browsers that can reach the site but not Binance.
module.exports=async(req,res)=>{
  if(req.method!=='GET')return res.status(405).end();
  const {symbol,interval,group}=req.query||{};
  if(!['ETHUSDT','BTCUSDT'].includes(symbol)||!Object.hasOwn(TR.intervals,interval)||
     !['All','MAs','Oscillators'].includes(group))return res.status(400).end();
  try{
    const [clock,info]=await Promise.all([binance('time'),binance('exchangeInfo',{symbol})]);
    const now=Number(clock.serverTime);
    const tick=Number(info.symbols?.find(s=>s.symbol===symbol)?.filters.find(f=>f.filterType==='PRICE_FILTER')?.tickSize);
    if(!Number.isSafeInteger(now)||now<=0||!Number.isFinite(tick)||tick<=0)throw Error();
    const series=await TR.sync((name,args)=>binance(name,{...args,symbol}),interval,null,now);
    const state=snapshot(TR.analyze(series,group,tick),TR.intervals[interval]);
    res.setHeader('Cache-Control','public, s-maxage=12');
    return res.status(200).json(state);
  }catch{return res.status(502).json({error:'Не удалось обновить состояние стратегии.'})}
};
