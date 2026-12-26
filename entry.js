/* 19Q • Fixed-plan assessment. Standalone, deterministic, no network or order logic. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.Entry19P=api;
})(typeof globalThis==='undefined'?this:globalThis,function(){
  'use strict';
  const num=Number.isFinite, pos=x=>num(x)&&x>0;
  const text=(x,p=8)=>Number(x.toFixed(p)).toString().replace('.',',');
  // Work with exact base-10 fractions of the supplied quotes, also at tick boundaries.
  function decimal(x){
    const [digits,exp]=String(x).split('e'), [whole,part='']=digits.split('.');
    const shift=part.length-Number(exp||0);
    return [BigInt(whole+part)*10n**BigInt(Math.max(-shift,0)),10n**BigInt(Math.max(shift,0))];
  }
  function compute(d,entry,target,stop,tick,fee,slip,r){
    const [t,u]=decimal(target),[l,v]=decimal(stop),[h,j]=decimal(tick);
    const [f,g]=decimal(fee),[s,z]=decimal(slip),[k,n]=decimal(r),sign=BigInt(d);
    const A=(10000n*g+sign*f)*(10000n*z+sign*s);
    const B=(10000n*g-sign*f)*(10000n*z-sign*s);
    const N=B*(t*v*n+k*l*u)*j, D=A*(n+k)*u*v*h;
    let last=d===1?N/D:(N+D-1n)/D;
    const valid=d===1?last*h*v>l*j:last*h*v<l*j;
    const limit=valid?Number(last*h)/Number(j):null;
    const [e,w]=decimal(entry);
    const pass=valid&&sign*(last*h*w-e*j)>=0n;
    const i=entry*(1+d*slip/10000);
    function money(price){
      const o=price*(1-d*slip/10000);
      return d*(o-i)-(o+i)*fee/10000;
    }
    // Compare the exact decimal net at the target, before rounding to display precision.
    const net=sign*(B*t*w-A*e*u);
    const positive=net>0n,breakEven=net===0n;
    const gain=breakEven?0:money(target),risk=-money(stop);
    const ratio=breakEven?0:positive?Math.max(0,gain)/risk:null;
    return {limit,pass,positive,breakEven,gain,risk,ratio,delta:valid?d*(limit-entry):null};
  }
  function assess(x={}){
    const {d,C,entry:E,target:T,stop:L,tick,feeBps:f,slipBps:s,minR:r,elapsed:m,duration:n,obstacle}=x||{};
    const state={status:'invalid',limit:null,ratio:null,delta:null,remaining:null,route:null,pass:false,gain:null,risk:null};
    const done=(status,headline,detail,extra={})=>({...state,...extra,status,headline,detail});
    if(![1,-1].includes(d)||![C,E,T,L,tick,n].every(pos)||!num(m)||m<0||d*(T-L)<=0||
       Math.max(E,C,T,L)/tick>Number.MAX_SAFE_INTEGER/4||tick<1e-12||Math.max(E,T,L,C)>1e14)
      return done('invalid','Проверь параметры плана','Нужны сторона, положительные цены в правильном порядке, шаг и срок.');
    state.remaining=Math.max(0,n-m);
    if(x.ended===true||m>=n||d*(T-E)<=0||d*(E-L)<=0)
      return done('ended','План завершён',m>=n?'Исходный срок истёк.':'Цена уже достигала границы. Возврат внутрь не возобновляет план.');
    if(d*(T-C)<=0||d*(C-L)<=0)return done('invalid','Проверь исходную цену','Цена при создании плана должна быть между целью и стопом.');
    if(x.gap===true||(m>0&&(x.gap!==false||x.ended!==false)))return done('unknown','История неполная','Нельзя подтвердить, что цель или стоп ещё не были достигнуты.');
    if(f==null||s==null||f===''||s==='')return done('costs','Не указаны расходы','Укажи комиссию и проскальзывание на каждую сторону. Ноль нужно задать явно.');
    if(![f,s].every(y=>num(y)&&y>=0&&y<10000)||!pos(r)||r>1e6)
       return done('invalid','Проверь расходы и порог','Расходы на сторону от 0 до 10 000 б.п. без верхней границы, минимум прибыли к риску больше нуля.');
    const a=compute(d,E,T,L,tick,f,s,r);
    const route=pos(obstacle)&&d*(obstacle-E)>0&&d*(T-obstacle)>0?
        {...compute(d,E,obstacle,L,tick,f,s,r),price:obstacle}:null;
    const q={...a,route};
    const bound=d===1?'не выше':'не ниже';
    const zeroText='Цель только покрывает расходы';
    const cost=a.breakEven?zeroText+'. ':a.positive?'':'Даже на цели чистого плюса нет. ';
    const suffix=route?(route.pass?' До отметки '+text(obstacle,12)+' требование тоже выполнено.':
      ' До отметки '+text(obstacle,12)+' запаса для этого отношения нет. Для цели нужен проход уровня.'):'';
    if(a.limit===null)return done('no_room','Нет подходящего тика',cost+'При заданных расходах и пороге '+text(r)+' внутри границ плана нет подходящей цены.',q);
    const direction=a.pass?'Запас ':'До границы ';
    const str='Для '+text(r)+' к 1 цена '+bound+' '+text(a.limit,12)+'. '+direction+text(Math.abs(a.delta),12)+' USDT. Осталось '+text(state.remaining,1)+' мин.'+suffix;
    if(a.breakEven)return done('breakeven',zeroText,str,q);
    return done(!a.positive?'loss':a.pass?'inside':'outside',
       !a.positive?'Цель не покрывает расходы':(a.pass?'Условие выполнено':'Условие не выполнено')+' · '+text(a.ratio,3)+' к 1',str,q);
  }
  // history consists only of fully closed bars starting at S, times in minutes.
  function scan(x,bars){
    if(!Array.isArray(bars)||!x)return assess({...x,gap:true});
    let ended=x.ended===true,gap=x.gap===true,t=0;
    for(const b of bars){
      if(!b||!num(b.m)||b.m<0||b.m>=x.elapsed||b.m>=x.duration)continue;
      if(b.m!==t)gap=true;
      if(!pos(b.high)||!pos(b.low)||b.low>b.high||!Number.isInteger(b.m)){gap=true;continue;}
      if(b.high>=Math.max(x.target,x.stop)||b.low<=Math.min(x.target,x.stop)){ended=true;break;}
      t=b.m+1;
    }
    return assess({...x,ended,gap:gap||t!==x.elapsed});
  }
  return Object.freeze({assess,scan,version:'19Q.1'});
});
