// SPDX-License-Identifier: MPL-2.0
'use strict';
// Read the simulator's fills. Never replay orders or modify the model.
const EntryStats=(()=>{
  const warmup=200;
  const names=['Все типы','Обычный','Повторный','Разворот'];

  function type(rows,i){
    const row=rows[i];
    if(!row.entry)return 0;
    // The old position can reverse at the open and the new one stop
    // on the very same bar. Classify the incoming position only.
    if(row.exits.some(e=>e.why==='Разворот'))return 3;
    const prev=rows[i-1]?.exits.at(-1);
    return prev?.d===row.entry && (prev.why==='Стоп'||prev.why==='Трейлинг')?2:1;
  }

  function metrics(values){
    const n=values.length;
    if(!n)return {n:0,wins:0,mean:null,median:null,share:null};
    const wins=values.filter(x=>x>0).length;
    const mean=values.reduce((s,x)=>s+x,0)/n;
    values.sort((a,b)=>a-b);
    const median=(values[Math.floor((n-1)/2)]+values[Math.floor(n/2)])/2;
    return {n,wins,share:100*wins/n,mean,median};
  }

  function compare(m,direction=0){
    const entries=new Map(),groups=names.map(()=>[]);
    m.rows.forEach((row,i)=>{
      if(row.entry&&(!direction||row.entry===direction))
        entries.set(i,{type:type(m.rows,i),result:null});
    });
    for(const trade of m.trades){
      const item=entries.get(trade.start);
      if(!item)continue;
      // Only a reversal at the open is final on a still-forming candle.
      if(m.live&&trade.end===m.rows.length-1&&trade.why!=='Разворот'){
        item.pending=true;continue;
      }
      const pct=(trade.close-trade.open)/trade.open*trade.d*100;
      item.result=pct===0?0:pct;
      if(trade.start<warmup)continue;
      groups[0].push(item.result);
      groups[item.type].push(item.result);
    }
    return {entries,stats:groups.map(metrics)};
  }
  return {names,warmup,compare,type,metrics};
})();
if(typeof module!=='undefined')module.exports=EntryStats;
