// Same-origin, read-only snapshot. No database tokens or caller-provided URLs.
'use strict';
const endpoint='https://jgxsobezqhqxcbcpzbrj.supabase.co/functions/v1/eth-structure';
module.exports=async function market(req,res){
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  if(req.method!=='GET')return res.status(405).end();
  try{
    const reply=await fetch(endpoint,{headers:{'x-region':'eu-west-1'},signal:AbortSignal.timeout(10500),redirect:'error'});
    if(!reply.ok)throw Error();
    const {asOf,symbol,version,prices,frames,journal}=await reply.json();
    const now=Date.now();
    if(symbol!=='ETHUSDT'||version!=='mi-stage10-v1'||!Number.isSafeInteger(asOf)||asOf%900000!==0||asOf>now+3000||
       !Array.isArray(prices)||prices.length!==672||prices.some(p=>!Number.isSafeInteger(p)||p<=0)||
       ![1,4,16].every(n=>frames?.[n]?.confirmed?.t===asOf-asOf%(n*900000))||!Array.isArray(journal))throw Error();
    const ttl=asOf<now-now%900000?10:Math.max(1,Math.min(120,Math.floor((asOf+900000-now)/1000)));
    res.setHeader('Cache-Control','public, max-age=0, s-maxage='+ttl+', must-revalidate');
    return res.status(200).json({asOf,symbol,version,prices,frames,journal,servedAt:now});
  }catch{return res.status(503).json({error:'Снимок пока недоступен'})}
};
