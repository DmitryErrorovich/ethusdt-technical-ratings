// SPDX-License-Identifier: MPL-2.0
// Rating rules based on TradingView/TechnicalRating/3 © TradingView.
// https://www.tradingview.com/script/jDWyb5PG-TechnicalRating/
// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
// https://mozilla.org/MPL/2.0/
"use strict";
const TR = (() => {
  const periods = [10,20,30,50,100,200];
  const names = [...periods.map(n=>'SMA '+n), ...periods.map(n=>'EMA '+n),'HMA 9','VWMA 20','Ichimoku',
    'RSI 14','Stoch 14, 3, 3','CCI 20','ADX 14','AO','Momentum 10','MACD 12, 26, 9','Stoch RSI','Williams %R','Bull/Bear Power','Ultimate Osc.'];
  const ok = Number.isFinite;
  function mean(a) {
    const v = a.filter(ok);
    return v.reduce((s,x)=>s+x,0)/v.length;
  }
  function smooth(a,n,wilder=false) {
    const alpha = wilder ? 1/n : 2/(n+1);
    let seed=0, count=0, result=NaN;
    return a.map(x=>{
      if(ok(x)){
        if(ok(result)) result += alpha*(x-result);
        else if(!wilder) result=x;
        else { seed+=x; if(++count===n) result=seed/n; }
      }
      return result;
    });
  }
  const rma=(a,n)=>smooth(a,n,true);
  // Ignore na samples in moving averages. Using differences preserves exact flat prices.
  function ma(a,n,weighted=false) {
    const q=[];
    let v=NaN;
    return a.map(x=>{
      if(!ok(x)) return v;
      if(q.length===n) q.shift();
      q.push(x);
      if(q.length<n) return NaN;
      let sum=0;
      for(let j=0;j<n;j++) sum+=(q[j]-x)*(weighted?j+1:1);
      return v=x+sum/(weighted?n*(n+1)/2:n);
    });
  }
  function extreme(a,i,n,sign) {
    let z=-Infinity;
    for(let j=Math.max(0,i+1-n); j<=i;j++) if(ok(a[j])) z=Math.max(z,a[j]*sign);
    return ok(z)?z*sign:NaN;
  }
  function stoch(c,h,l) {
    const raw=c.map((x,i)=>{
      const lo=extreme(l,i,14,-1),hi=extreme(h,i,14,1);
      return 100*(x-lo)/(hi-lo);
    });
    const k=ma(raw,3);
    return {k,d:ma(k,3),raw};
  }
  function ranges(b) {
    return b.map(({h,l},i)=>i?Math.max(h,b[i-1].c)-Math.min(l,b[i-1].c):h-l);
  }
  const atr=b=>rma(ranges(b),14);
  function ratings(b) {
    const c=b.map(a=>a.c), h=b.map(a=>a.h), l=b.map(a=>a.l), v=b.map(a=>a.v);
    const sma=periods.map(n=>ma(c,n)), ema=periods.map(n=>smooth(c,n));
    const half=ma(c,4,true), full=ma(c,9,true);
    const hull=ma(half.map((x,i)=>2*x-full[i]),3,true);
    const pv=ma(c.map((x,i)=>x*v[i]),20), mv=ma(v,20);
    const mid=n=>c.map((_,i)=>(extreme(h,i,n,1)+extreme(l,i,n,-1))/2);
    const conv=mid(9), base=mid(26), span=mid(52);
    const delta=c.map((x,i)=>x-c[i-1]);
    const gains=rma(delta.map(x=>Math.max(x,0)),14), losses=rma(delta.map(x=>Math.max(-x,0)),14);
    const rsi=gains.map((x,i)=>losses[i]===0?100:100-100/(1+x/losses[i]));
    const st=stoch(c,h,l), sr=stoch(rsi,rsi,rsi);
    const cci=c.map((x,i)=>{
      const center=sma[1][i];
      if(!ok(center)) return NaN;
      let dev=0;
      for(let j=i-19;j<=i;j++) dev+=Math.abs(c[j]-center);
      return (x-center)/(.015*dev/20);
    });
    const up=h.map((x,i)=>x-h[i-1]), down=l.map((x,i)=>l[i-1]-x);
    const tr=ranges(b);
    const dtr=rma(tr.map((t,i)=>i?t:NaN),14);
    function directional(a,b) {
      let last=NaN;
      return rma(a.map((x,i)=>!i?NaN:x>b[i] && x>0?x:0),14)
        .map((x,i)=>dtr[i]>0?(last=100*x/dtr[i]):last);
    }
    const plus=directional(up,down),minus=directional(down,up);
    const adx=rma(plus.map((p,i)=>100*Math.abs(p-minus[i])/((p+minus[i])||1)),14);
    const hl2=h.map((x,i)=>(x+l[i])/2), slowAO=ma(hl2,34);
    const ao=ma(hl2,5).map((x,i)=>x-slowAO[i]), mom=c.map((x,i)=>x-c[i-10]);
    const slowMacd=smooth(c,26), macd=smooth(c,12).map((x,i)=>x-slowMacd[i]);
    const macdSignal=smooth(macd,9), power=smooth(c,13);
    const bear=l.map((x,i)=>x-power[i]), bull=h.map((x,i)=>x-power[i]);
    const bp=c.map((x,i)=>x-Math.min(l[i],c[i-1]));
    const u=[7,14,28].map(n=>{
      const denom=ma(tr,n);
      return ma(bp,n).map((x,i)=>x/denom[i]);
    });
    const vote=(guard,buy,sell)=>!ok(guard)?NaN:buy?1:sell?-1:0;
    const low=(a,i)=>a.k[i]<20&&a.d[i]<20&&a.k[i]>a.d[i];
    const high=(a,i)=>a.k[i]>80&&a.d[i]>80&&a.k[i]<a.d[i];
    return c.map((x,i)=>{
      const p=i-1, j=i-26, a=(conv[j]+base[j])/2, z=span[j];
      const maVote=y=>Math.abs(x-y)<=2*Number.EPSILON*Math.abs(x)?0:Math.sign(x-y);
      const m=[...sma.map(s=>maVote(s[i])),...ema.map(s=>maVote(s[i])),maVote(hull[i]),
        maVote(mv[i]>0?pv[i]/mv[i]:NaN),
        vote(span[i],a>z&&base[i]>a&&conv[i]>base[i]&&x>conv[i],
          a<z&&base[i]<a&&conv[i]<base[i]&&x<conv[i])];
      const trend=ema[3][i],uval=100*(4*u[0][i]+2*u[1][i]+u[2][i])/7;
      const turn=(d)=>ao[i]*d>0&&(ao[p]*d<=0||
        (ao[p]*d>0 && (ao[i]-ao[p])*d>0 && (ao[i-2]-ao[p])*d>0));
      const rising=adx[i]>20&&adx[i]>adx[p];
      const o=[
        vote(rsi[p],rsi[i]<30&&rsi[i]>rsi[p],rsi[i]>70&&rsi[i]<rsi[p]),
        vote(st.d[p],low(st,i),high(st,i)),
        vote(cci[p],cci[i]<-100&&cci[i]>cci[p],cci[i]>100&&cci[i]<cci[p]),
        vote(adx[i],rising&&plus[i]>minus[i],rising&&plus[i]<minus[i]),
        vote(ao[p],turn(1),turn(-1)),
        vote(mom[p],mom[i]>mom[p],mom[i]<mom[p]),
        vote(macdSignal[i],macd[i]>macdSignal[i],macd[i]<macdSignal[i]),
        vote(trend,x<trend&&low(sr,i),x>trend&&high(sr,i)),
        // Williams %R is raw stochastic minus 100.
        vote(st.raw[p],st.raw[i]<20&&st.raw[i]>st.raw[p],st.raw[i]>80&&st.raw[i]<st.raw[p]),
        vote(trend,x>trend&&bear[i]<0&&bear[i]>bear[p],x<trend&&bull[i]>0&&bull[i]<bull[p]),
        vote(uval,uval>70,uval<30)
      ];
      const MAs=mean(m), Oscillators=mean(o);
      return {All:mean([MAs,Oscillators]),MAs,Oscillators,votes:m.concat(o),n:i+1,t:b[i].t};
    });
  }
  const direction=x=>x>.5?1:x<-.5?-1:0;
  // Historical OHLC simulation, no tick feed, margin, lot constraints or funding.
  function simulate(b,r,vol,{group="All",initial=1000000,pct=5,fee=0,tick=.01,warm=0,slip=0}={}) {
    const trades=[], rows=[];
    let cash=initial, peak=initial, dd=0, pos=null, order=0;
    const round=x=>Math.round(x/tick)*tick;
    const fill=(x,d)=>Math.max(tick,round(x+d*tick*slip));
    function exit(i,price,why){
      const close=fill(price,-pos.d);
      const realized=(close-pos.open)*pos.d*pos.qty-close*pos.qty*fee/100;
      cash+=realized;
      trades.push({...pos,end:i,close,net:realized-pos.cost,why});
      pos=null;
    }
    function update(a){
      if(!pos||!ok(a)) return;
      const {d,open}=pos;
      pos.activation=round(open+d*5*a);
      pos.offset=Math.round(2*a/tick)*tick;
      if(!pos.active) pos.stop=round(open-d*3*a);
      else ratchet(pos.best);
    }
    function ratchet(x){
      const d=pos.d;
      if(pos.best==null||d*(x-pos.best)>0) pos.best=x;
      const stop=round(pos.best-d*pos.offset);
      if(!ok(pos.stop)||d*(stop-pos.stop)>0) pos.stop=stop;
    }
    for(let i=0;i<b.length;i++){
      const {o,h,l,c}=b[i];
      let entry=0;
      const before=trades.length;
      if(order && pos && pos.d!==order) exit(i,o,'Разворот');
      if(order && !pos && cash>0){
        const open=fill(o,order),qty=cash*pct/100/open,cost=open*qty*fee/100;
        pos={d:order,start:i,open,qty,cost,active:false,stop:NaN,activation:NaN};
        cash-=cost; entry=order;
        update(vol[i-1]);
      }
      if(pos){
        // Compare exchange tick counts so equal decimal distances visit the low first.
        const openTicks=Math.round(o/tick);
        const ticksUp=Math.round(h/tick)-openTicks;
        const ticksDown=openTicks-Math.round(l/tick);
        const path=ticksUp<ticksDown?[o,h,l,c]:[o,l,h,c];
        const d=pos.d;
        for(let k=0;k<4;k++){
          const x=path[k];
          if(ok(pos.stop)&&d*(x-pos.stop)<=tick*1e-7){
            exit(i,k===0?x:pos.stop,pos.active?'Трейлинг':'Стоп');break;
          }
          if(!pos.active&&d*(x-pos.activation)>=-tick*1e-7) pos.active=true;
          if(pos.active) ratchet(x);
        }
      }
      const equity=cash+(pos?(c-pos.open)*pos.d*pos.qty:0);
      peak=Math.max(peak,equity);
      dd=Math.max(dd,(peak-equity)/peak*100);
      const signal=r[i]?.[group]??NaN;
      const d=r[i]?.n>warm?direction(signal):0;
      order=(pos?.d!==d && equity>0)?d:0;
      // Orders refreshed after this bar cannot affect its earlier prices.
      update(vol[i]);
      rows.push({equity,entry,exits:trades.slice(before),order,signal,d:pos?.d||0,
        stop:pos?.stop,activation:pos?.activation,active:pos?.active,open:pos?.open});
    }
    return {rows,trades,pos,dd};
  }
  const intervals={'15m':900000,'1h':3600000,'4h':14400000};
  function validate(b){
    if(b.length<2||b.length>60000) throw Error("Нужен ряд от 2 до 60 000 свечей.");
    b.sort((a,b)=>a.t-b.t);
    const diffs=new Map();
    for(let i=0;i<b.length;i++){
      const {t,o,h,l,c,v}=b[i], diff=i?t-b[i-1].t:null;
      if(![t,o,h,l,c].every(ok)||!ok(new Date(t).getTime())||diff===0||l<=0||
        h<Math.max(c,o)||l>Math.min(c,o)||v<0||v===Infinity)
        throw Error('Некорректная свеча № '+(i+1)+' после сортировки. Проверь время, дубликаты и OHLCV.');
      if(i) diffs.set(diff,(diffs.get(diff)||0)+1);
    }
    const step=[...diffs].sort((a,b)=>b[1]-a[1]||a[0]-b[0])[0][0];
    return {b,step,irregular:diffs.size>1};
  }
  // Pass the last bar separately. Its open can fill the previous order,
  // but its changing close must never generate a rating or a new order.
  function analyze(series,group="All",tick=.01){
    const closed=series.live?series.b.slice(0,-1):series.b;
    const scores=ratings(closed), vol=atr(closed);
    const sim=simulate(series.b,scores,vol,{group,tick});
    return {...series,scores,vol,...sim};
  }
  // Merge by open time. Always overlap the previous tail so the last
  // developing candle is replaced by finalized exchange data.
  async function sync(query,interval,prev,now){
    const step=intervals[interval];
    const start=prev?.b[0]?.t, tail=prev?.b.at(-1)?.t;
    const count=tail ? Math.floor((now-tail)/step)+4 : 3000;
    const fresh=!(count>=3&&count<1000&&prev);
    let remain=fresh?3000:count;
    const map=new Map((fresh?[]:prev.b).map(bar=>[bar.t,bar]));
    let endTime=now;
    while(remain>0){
      const limit=Math.min(1000,remain);
      const arr=await query('klines',{symbol:'ETHUSDT',interval,endTime,limit});
      if(!Array.isArray(arr)||!arr.length)throw Error("Пустой ответ Binance.");
      for(const x of arr){
        const [t,o,h,l,c,v,end]=x.slice(0,7).map(Number);
        if(!ok(v)||end!==t+step-1||t%step||t>endTime)throw Error("Неверное время или объём свечи.");
        if(fresh||t>=start)map.set(t,{t,o,h,l,c,v});
      }
      if(!fresh && +arr.at(-1)[0]<tail)throw Error('Биржа вернула устаревший ответ.');
      const next=+arr[0][0]-1;
      if(next>=endTime)throw Error("Ошибка загрузки истории.");
      endTime=next;
      remain-=arr.length;
      if(arr.length<limit)break;
    }
    const {b,irregular,step:actual}=validate([...map.values()]);
    const last=b.at(-1);
    if(actual!==step||irregular)throw Error("В данных пропущены свечи. Обнови историю.");
    if(now-last.t>=step+20000||last.t>now)throw Error("На бирже нет свежей свечи.");
    if(b.length>6000)b.splice(0,b.length-3000);
    return {b,live:now<last.t+step,updated:now};
  }
  // Long, read-only archive for research panels. It is intentionally separate
  // from sync(), whose 3000-bar window drives the chart and live signals.
  async function history(query,interval,now,count){
    const step=intervals[interval];
    if(!step||!Number.isSafeInteger(now)||now<=0||!Number.isInteger(count)||count<200||count>60000)
      throw Error('Некорректный диапазон архива.');
    const pages=Math.ceil(count/1000),chunks=Array(pages);
    let cursor=0;
    async function worker(){
      while(cursor<pages){
        const page=cursor++,limit=Math.min(1000,count-page*1000);
        const endTime=now-page*1000*step;
        const arr=await query('klines',{interval,endTime,limit});
        if(!Array.isArray(arr)||!arr.length)throw Error('Пустой ответ Binance.');
        chunks[page]=arr;
      }
    }
    await Promise.all(Array.from({length:Math.min(6,pages)},worker));
    const map=new Map();
    for(const arr of chunks)for(const x of arr){
      const [t,o,h,l,c,v,end]=x.slice(0,7).map(Number);
      if(!ok(v)||end!==t+step-1||t%step||t>now)throw Error('Неверное время или объём свечи.');
      map.set(t,{t,o,h,l,c,v});
    }
    const {b,irregular,step:actual}=validate([...map.values()]);
    const last=b.at(-1);
    if(actual!==step||irregular)throw Error('В архиве пропущены свечи.');
    if(now-last.t>=step+20000||last.t>now)throw Error('На бирже нет свежей свечи.');
    return {b,live:now<last.t+step,updated:now};
  }
  return {names,ratings,atr,direction,simulate,analyze,validate,intervals,sync,history};
})();
if(typeof module!=='undefined')module.exports=TR;
