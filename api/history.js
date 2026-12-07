// SPDX-License-Identifier: MPL-2.0
'use strict';
const archive=require('../history.cjs');

async function binance(name,params={}){
  const response=await fetch('https://data-api.binance.vision/api/v3/'+name+'?'+new URLSearchParams(params),{
    signal:AbortSignal.timeout(20000),redirect:'error'
  });
  if(!response.ok)throw Object.assign(Error('Binance HTTP '+response.status),{status:response.status});
  return response.json();
}

module.exports=async(req,res)=>{
  try{
    if(req.method!=='GET')return res.status(405).end();
    const symbol=String(req.query?.symbol||''),interval=String(req.query?.interval||'');
    const result=await archive.load(binance,symbol,interval);
    res.setHeader('Cache-Control','public, s-maxage=900, stale-while-revalidate=3600');
    res.setHeader('X-Content-Type-Options','nosniff');
    return res.status(200).json(archive.compact(result));
  }catch(error){
    if(error.status===400)return res.status(400).json({error:error.message});
    const status=[418,429].includes(error.status)?503:502;
    return res.status(status).json({error:'Не удалось загрузить расширенную историю.'});
  }
};
