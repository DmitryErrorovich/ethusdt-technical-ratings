// SPDX-License-Identifier: MPL-2.0
'use strict';
const TR=require('./core.js');

const counts={'15m':365*24*4,'1h':365*24*3,'4h':365*6*5};
const symbols=new Set(['ETHUSDT','BTCUSDT']);

async function load(query,symbol,interval){
  if(!symbols.has(symbol)||!counts[interval])throw Object.assign(Error('Некорректная пара или интервал.'),{status:400});
  const time=await query('time');
  const now=Number(time.serverTime);
  if(!Number.isSafeInteger(now)||now<=0)throw Error('Некорректное время Binance.');
  const quotes=(name,args)=>query(name,{...args,symbol});
  return TR.history(quotes,interval,now,counts[interval]);
}
const compact=archive=>({b:archive.b.map(({t,o,h,l,c,v})=>[t,o,h,l,c,v]),
  live:archive.live,updated:archive.updated});

module.exports={counts,load,compact};
