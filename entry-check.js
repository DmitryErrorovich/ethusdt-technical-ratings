// SPDX-License-Identifier: MPL-2.0
// Entry 01–07. A separate, read-only 1H reference plan. Prices in cents.
// The 15m observations are openings, not fills. The live quote never enters that trail.
'use strict';
const EntryCheck=(()=>{
  const Q=900000,N=24;
  const valid=condition=>{if(!condition)throw Error('Неполные данные ETHUSDT USD-M')};
  function cents(x){
    const y=Math.round(x*100);
    valid(Number.isFinite(x)&&y>0&&y<=20000000&&Math.abs(x*100-y)<1e-6);
    return y;
  }
  function evaluate({t,d,at,live,symbol,price,tick,b}){
    valid(symbol==='ETHUSDT'&&tick===0.01&&(d===1||d===-1)&&Array.isArray(b)&&
      Number.isSafeInteger(t)&&t>0&&t%(4*Q)===0&&Number.isSafeInteger(at)&&
      at>=t&&at<=t+N*Q&&typeof live==='boolean'&&(live||at%Q===0));
    const step=Math.floor((at-t)/Q),bars=[];
    for(const row of b){
      valid(row&&Number.isSafeInteger(row.t));
      if(row.t<t||row.t>t+step*Q||row.t>=t+N*Q)continue;
      valid(row.t===t+bars.length*Q);
      const x={o:cents(row.o)};
      // At a historical cursor, read only the opening of the last candle.
      if(bars.length<step||live){
        x.h=cents(row.h);x.l=cents(row.l);x.c=cents(row.c);
        valid(x.h>=Math.max(x.o,x.c)&&x.l<=Math.min(x.o,x.c));
      }
      bars.push(x);
    }
    valid(bars.length===Math.min(N,step+1));
    const last=step<N?cents(price):null;
    if(last!==null)valid(last===(live?bars[step].c:bars[step].o));
    const C=bars[0].o;
    const tp=Math.floor((C*(100+d)+50)/100),stop=Math.floor((C*(100-d)+50)/100);
    valid(d*(tp-C)>0&&d*(C-stop)>0);
    // 2 bp adverse slippage, then 5 bp commission on the slipped price at each end.
    const buy=(10000+2*d)*(10000+5*d),sell=(10000-2*d)*(10000-5*d);
    const raw=(tp+stop)*sell/(2*buy),limit=d===1?Math.floor(raw):Math.ceil(raw);
    const lo=Math.min(tp,stop),hi=Math.max(tp,stop);
    const low=Math.ceil((3*lo+hi)/4),high=Math.floor((lo+3*hi)/4);
    const outside=p=>p>high?(d===1?'tp':'sl'):p<low?(d===1?'sl':'tp'):null;
    function inspect(p,i){
      const width=i?bars[i-1].h-bars[i-1].l:null;
      const room=d*(p-stop),gain=d*(tp*sell-p*buy),loss=d*(p*buy-stop*sell);
      const fair=gain>=loss&&loss>0;
      const group=fair?'fair':gain<=0?'cost':2*d*(p-C)>=d*(tp-C)?'half':'other';
      return {i,p,group,fair,width,room,near:width>0?room<=width:width===0?false:null,
        goal:gain/1e8,risk:loss/1e8,rr:loss>0?gain/loss:null,progress:100*(p-C)/(tp-C)};
    }
    const trail=[];
    let first=null,losses=0,regains=0,side=null,lastBar=null,firstReturn=null,end=null;
    for(let i=0;i<bars.length;i++){
      const {o,h,l,c}=bars[i];
      if(d*(o-stop)<=0||d*(o-tp)>=0){
        end={i,out:d*(o-stop)<=0?'sl':'tp',how:'gap',both:false};break;
      }
      if(i){
        const x=inspect(o,i),prev=trail.at(-1);
        if(x.fair){
          if(first===null)first=i;
          else if(!prev.fair)regains++;
        }else if(prev?.fair)losses++;
        trail.push(x);
        if(side&&!outside(o)&&firstReturn===null)firstReturn=i;
      }
      if(i===step&&!live)break;
      const a=l<=tp&&tp<=h,s=l<=stop&&stop<=h;
      if(a||s){
        end={i,out:a&&s?'unknown':a?'tp':'sl',how:i===step?'live':'bar',both:a&&s};break;
      }
      if(i<step&&(h>high||l<low)){
        // A two-sided wick ending inside has no observable last side.
        side=outside(c)||(h>high&&l<low?'both':outside(h)||outside(l));
        lastBar=i;
      }
    }
    if(!end&&step===N)end={i:N,out:'time',how:'time',both:false};
    const now=end?null:trail.at(-1)??null;
    const quote=now&&live?inspect(last,step):now;
    let returning=null;
    if(now&&step<=21&&side&&!outside(now.p)){
      const a=Math.abs(now.p-tp),s=Math.abs(now.p-stop);
      returning={side,nearest:a===s?'equal':a<s?'tp':'sl',lastBar,firstReturn,fresh:lastBar===step-1,low,high};
    }
    return {t,d,at,live,step,C,tp,stop,limit,low,high,first,losses,regains,trail,now,quote,returning,end,last};
  }
  return Object.freeze({evaluate,Q,N});
})();
if(typeof module!=='undefined')module.exports=EntryCheck;
