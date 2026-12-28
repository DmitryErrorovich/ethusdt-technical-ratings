// SPDX-License-Identifier: MPL-2.0
// Read-only facts at the selected cursor. All bar timestamps are UTC opens in ms.
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.EntryPath=api;
})(typeof globalThis==='undefined'?this:globalThis,function(){
  'use strict';
  const M=60000,F=5*M,Q=15*M,H=16*Q;
  const price=x=>Number.isFinite(x)&&x>0;
  const time=t=>Number.isSafeInteger(t)&&t>=0&&t<8e15;
  const stamp=t=>new Date(t).toISOString().slice(5,16).replace('T',' ')+' UTC';
  const fmt=x=>x.toLocaleString('ru-RU',{maximumFractionDigits:10});
  const pct=x=>(x>0?'+':'')+x.toFixed(2).replace('.',',')+'%';
  const reached=(a,b)=>a>=b-1e-10*Math.max(1,Math.abs(b));
  const top=(b,d)=>d>0?b.h:b.l, bottom=(b,d)=>d>0?b.l:b.h;
  function index(sources,step,from,end){
    const rows=new Map();
    for(const src of sources||[]){
      if(!Array.isArray(src?.b))continue;
      for(let k=0;k<src.b.length;k++){
        const b=src.b[k],t=b?.t;
        if(!time(t)||t%step||t<from||t+step>end||rows.has(t))continue;
        if((src.live&&k===src.b.length-1)||(time(src.updated)&&src.updated<t+step))continue;
        if([b.o,b.h,b.l,b.c].every(price)&&b.h>=Math.max(b.o,b.c)&&b.l<=Math.min(b.o,b.c))rows.set(t,b);
      }
    }
    return rows;
  }
  // 20I, variant B: previous completed four-hour high/low. This is not a
  // structural guard. The post-break peak starts at the breakout close.
  function findPull(bars,base,end,d){
    let hi=0,lo=Infinity,close;
    for(let t=base-H;t<base;t+=Q){
      const b=bars.get(t);
      if(!b)return {missing:true};
      hi=Math.max(hi,b.h);lo=Math.min(lo,b.l);close=b.c;
    }
    const edge=d>0?hi:lo;
    let peak=null;
    for(let r=base+Q;r<base+H&&r<=end;r+=Q){
      const b=bars.get(r-Q);
      if(!b)return {missing:true};
      if(peak===null){
        if(2*d*(b.c-edge)*close>(hi-lo)*edge)peak=b.c;
        continue;
      }
      if(d*(bottom(b,d)-edge)<=0)return null;
      if(d*(top(b,d)-peak)>0)peak=top(b,d);
      if(reached(200*d*(peak-b.c),peak))
        return {r,edge,peak,wick:bottom(b,d),start:b.c,four:base+H};
    }
    return null;
  }
  function fiveFacts(a,five,end,d,out){
    const {r,peak,edge,wick,start,four}=a;
    const opposite=b=>bottom(b,d),favorable=b=>top(b,d);
    const boundary=b=>d*(favorable(b)-peak)>=0||d*(opposite(b)-edge)<=0;
    let hit=null;
    for(let t=r;t+F<=Math.min(r+Q,end)&&t+F<four;t+=F){
      const b=five.get(t);
      if(!b){out.push('Для первого прокола нужны непрерывные свечи 5 мин.');return}
      if(boundary(b)||reached(200*d*(start-opposite(b)),start)){
        out.push('До оценки прокола уже достигнута одна из исходных границ.');return;
      }
      if(d*(opposite(b)-wick)<0){hit=b;break}
    }
    if(!hit){
      if(end>=r+Q)out.push('В первые 15 мин до закрытия 4 ч прокол по свечам 5 мин не замечен.');
      return;
    }
    const from=hit.t+F,ref=hit.c;
    out.push('Прокол на 5 мин · '+stamp(from)+' · закрытие '+fmt(ref)+
      (d*(ref-wick)>=0?' с возвратом.':' за краем.'));
    // A 5m close-to-close return and a first-touch race are distinct measurements.
    const next=from+F<=end&&from+F<four?five.get(from):null;
    if(next&&!boundary(next)&&!reached(200*d*(start-opposite(next)),start)){
      const inside=d*(next.c-wick)>=0;
      out.push('Через 5 мин · '+fmt(next.c)+' · '+pct(100*d*(next.c-ref)/ref)+' по импульсу. '+
        (inside?'Закрытие на крае или внутри.':'Закрытие за краем.'));
    }
    for(let t=from;t+F<=Math.min(r+H,end);t+=F){
      const b=five.get(t);
      if(!b){out.push('В истории 5 мин пропуск. Порядок касаний неизвестен.');return}
      if(boundary(b)){out.push('Касание экстремума или исходной границы. Проверка шага завершена.');return}
      const plus=reached(200*d*(favorable(b)-ref),ref);
      if(reached(200*d*(ref-opposite(b)),ref)){
        out.push(plus?'Оба шага по 0,50% в одной свече 5 мин. Порядок неизвестен.':'Первым был встречный ход 0,50% от закрытия прокола.');
        return;
      }
      if(plus){
        if(t+F===r+H){out.push('Касание на последней свече окна. Время наблюдения истекло.');return}
        out.push('Шаг 0,50% от закрытия прокола · '+stamp(t+F)+' · '+
          (reached(200*d*(b.c-ref),ref)?'закрылись на пороге или дальше':'касание только тенью')+
          '. Закрытие '+fmt(b.c)+' · ход '+pct(100*d*(b.c-ref)/ref)+
          ' · до экстремума '+pct(100*d*(peak-b.c)/b.c)+' · до границы '+pct(100*d*(edge-b.c)/b.c)+' · осталось '+(r+H-t-F)/M+' мин.');
        return;
      }
    }
  }
  function context(bars,five,end,d,out){
    const base=end-end%H;
    let missing=false;
    for(const hour of [base,base-H]){
      const a=findPull(bars,hour,end,d);
      if(!a)continue;
      if(a.missing){missing=true;continue}
      const {r,peak,edge,wick,start,four}=a;
      if(end>r+H)continue;
      out.push('Первый откат ≥ 0,50% · '+stamp(r)+' · цена '+fmt(start)+'. Граница предыдущей 4 ч '+fmt(edge)+', экстремум '+fmt(peak)+'.');
      if(end<r+Q){
        out.push('Край отката '+fmt(wick)+' · контроль на закрытии '+stamp(r+Q)+'.');
        if(end>=r+F)fiveFacts(a,five,end,d,out);
        return;
      }
      const v=bars.get(r);
      if(!v){out.push('Нет закрытой свечи через 15 мин после отката.');return}
      const state=d*(bottom(v,d)-wick)>=0?'край удержан':d*(v.c-wick)>=0?'прокол с возвратом':'закрытие за краем';
      out.push('Через 15 мин · край '+fmt(wick)+' · '+state+' · закрытие '+fmt(v.c)+'.');
      const touched=[];
      if(d*(top(v,d)-peak)>=0)touched.push('экстремум');
      if(d*(bottom(v,d)-edge)<=0)touched.push('граница');
      if(reached(200*d*(start-bottom(v,d)),start))touched.push('встречные 0,50%');
      if(touched.length)out.push('За эти 15 мин достигнуты ориентиры · '+touched.join(', ')+(touched.length>1?'. Порядок по 15 мин неизвестен.':'.'));
      else out.push('От этого закрытия до экстремума '+pct(100*d*(peak-v.c)/v.c)+', до границы '+pct(100*d*(edge-v.c)/v.c)+'.');
      out.push('На отметке +15 мин до закрытия свечи 4 ч · '+(four-r-Q)/M+' мин. Срок наблюдения за откатом до '+stamp(r+H)+'. Срок плана прежний.');
      if(!five.size)out.push('Детали прокола и ход от его закрытия требуют свечей 5 мин.');
      else fiveFacts(a,five,end,d,out);
      return;
    }
    out.push(missing?'Для отката нужна полная история 15 мин с предыдущей свечой 4 ч.':'В направлении плана нет подтверждённого первого отката с действующим окном наблюдения.');
  }
  // PX-inspired observation, never infer an intra-bar fill or a continuous hold.
  function position(p,points,end,out){
    const f=p.fill;
    if(!price(f?.price)||!time(f.at)||f.at<p.at||f.at>end)return;
    const step=Math.ceil(p.price/(200*p.tick)-1e-9)*p.tick;
    const threshold=f.price+p.d*step;
    if(p.d*(threshold-p.target)>1e-9*p.tick){
      out.push('До цели от входа меньше одного шага 0,50% от опорной цены плана.');return;
    }
    const pass=x=>reached(p.d*(x-f.price),step);
    const t=[...points.keys()].filter(k=>k>f.at&&k<=end&&pass(points.get(k))).sort((a,b)=>a-b)[0];
    if(t==null){out.push('Шаг от входа на 0,50% цены плана до затрат пока не замечен по доступным ценам.');return}
    out.push('По котировкам · первый замеченный шаг от входа на 0,50% цены плана до затрат · '+stamp(t)+' · '+fmt(points.get(t))+'.');
    if(t+Q>=p.until)out.push('План истекает до контрольной отметки или в момент проверки.');
    else if(t+Q>end)out.push('Контроль через 15 мин · '+stamp(t+Q)+'.');
    else if(points.has(t+Q)){
      const x=points.get(t+Q);
      out.push('Через 15 мин · '+fmt(x)+(pass(x)?' · на пороге или дальше.':' · шаг не сохранился.'));
    }else out.push('Котировки ровно через 15 мин нет. Сохранение шага неизвестно.');
  }
  function describe(p,q,sources=[],fiveSources=[],result){
    if(!p||!q||!time(q.at)||!time(p.at)||!time(p.until)||q.at<p.at||p.until<=p.at||
       ![1,-1].includes(p.d)||![p.price,p.target,p.stop,p.tick].every(price))return [];
    const halted=['Наблюдение остановлено. План завершён или часть пути не подтверждена.'];
    if(q.at>=p.until||result?.gap||result?.hit||['hit','expired','before'].includes(result?.state)||
       (p.evidence?.hit&&time(p.evidence.at)&&p.evidence.at<=q.at))return halted;
    const d=p.d,end=q.at,out=[],points=new Map();
    const outside=x=>d*(x-p.target)>=0||d*(x-p.stop)<=0;
    const from=end-end%H-2*H;
    const bars=index(sources,Q,Math.min(from,p.at-p.at%Q),end);
    const five=index(fiveSources,F,from,end);
    let cutoff=end;
    for(const [t,b] of five){
      if(t>=p.at&&(outside(b.h)||outside(b.l)))return halted;
    }
    for(const s of p.samples||[]){
      if(!Array.isArray(s)||!time(s[0])||s[0]<p.at||s[0]>end||!price(s[1]))continue;
      if(outside(s[1]))cutoff=Math.min(cutoff,s[0]-1);
      else points.set(s[0],s[1]);
    }
    if(price(q.price)){
      if(outside(q.price))cutoff=Math.min(cutoff,q.at-1);
      else points.set(q.at,q.price);
    }
    for(let t=p.at-p.at%Q;t+Q<=cutoff;t+=Q){
      const b=bars.get(t);
      if(!b){cutoff=t;break}
      if(outside(b.h)||outside(b.l)){cutoff=t;break}
    }
    if(cutoff<end)return halted;
    position(p,points,end,out);
    context(bars,five,end,d,out);
    return out;
  }
  return {describe};
});
