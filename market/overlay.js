// SPDX-License-Identifier: MPL-2.0
// Read-only view of the existing public Strict snapshot. Prices arrive in cents.
'use strict';
const RatingsStructure=(()=>{
  const Q=900000,periods=[1,4,16],names={1:'15 мин',4:'1 ч',16:'4 ч'};
  const price=new Intl.NumberFormat('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2});
  const fmt=x=>price.format(x), money=cents=>fmt(cents/100);
  const hhmm=t=>new Date(t).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'});
  const time=t=>new Date(t).toLocaleDateString('ru-RU',{day:'2-digit',month:'2-digit'})+' · '+hhmm(t);
  const states=['no_breach','touch_only','wick_only','beyond','returned'];
  const cents=v=>Number.isSafeInteger(v)&&v>0;
  const guardInk='#ffca76';
  function valid(data,now){
    const t=data?.asOf;
    if(data?.symbol!=='ETHUSDT'||data.version!=='mi-stage10-v1'||!cents(t)||t%Q||t>now+3000||
       !Array.isArray(data.prices)||data.prices.length!==672||!data.prices.slice(-16).every(cents))return false;
    return periods.every(n=>{
      const frame=data.frames?.[n],r=frame?.confirmed,l=frame?.live,interval=n*Q;
      if(r?.t!==t-t%interval||![1,-1,0].includes(r.d))return false;
      if(!r.d)return frame.status==='unconfirmed'&&l===null;
      return frame.status==='active'&&cents(r.guard)&&cents(r.anchor)&&cents(r.guard_known)&&
        r.guard_known<=r.t&&r.guard_known%interval===0&&l?.as_of===t&&l.close===data.prices.at(-1)&&
        l.next_native_close===r.t+interval&&states.includes(l.current_bar_state)&&
        (l.current_bar_state==='beyond')===(r.d*(l.close-r.guard)<0)&&
        Number.isSafeInteger(l.age_ms)&&l.age_ms>=0&&Number.isFinite(l.move_from_anchor_pct)&&
        Number.isFinite(l.signed_distance_to_guard_pct)&&
        Math.abs(l.signed_distance_to_guard_pct-100*r.d*(l.close/r.guard-1))<1e-8;
    });
  }
  function duration(ms){
    const minutes=Math.ceil(ms/60000),h=Math.floor(minutes/60),m=minutes%60;
    return h?h+' ч'+(m?' '+m+' мин':''):m+' мин';
  }
  const signed=x=>(x>0?'+':x<0?'−':'')+(x!==0&&Math.abs(x)<.005?
    Math.abs(x).toLocaleString('ru-RU',{maximumSignificantDigits:1}):fmt(Math.abs(x)));
  function movement(l){
    const b=l.depth_bounds;
    if(!Array.isArray(b)||b.length!==2||!b.every(Number.isFinite)||b[0]<0||b[1]<b[0])
      return {stage:'Недостаточно данных',depth:'—'};
    const [lo,hi]=b.map(x=>100*x);
    // Never collapse uncertainty to a single number, even for a sub-tick range.
    let depth=lo>0&&lo<.005?'<0,01':fmt(lo);
    if(hi!==lo){
      depth=fmt(lo)===fmt(hi)?fmt(Math.floor(lo*100)/100)+'–'+fmt(Math.ceil(hi*100)/100):
        fmt(lo)+'–'+fmt(hi);
    }
    const stage=hi===0?'На экстремуме':lo===0?'У экстремума':
      lo>100?'За началом движения':lo===100?'У начала движения':'Коррекция';
    return {stage,depth:depth+'%',lo,hi};
  }
  // The snapshot is a contiguous array of 15m closes ending at asOf.
  // The first point belongs to the new guard, never backfill it into older prices.
  function history(s,n){
    const {confirmed:r}=s.frames[n];
    const points=[];
    const distance=(a,b)=>a===b?0:100*r.d*(a-b)/r.guard;
    for(let i=0;i<5;i++){
      const t=s.asOf-(4-i)*Q,close=s.prices.at(i-5);
      points.push({t,gap:t<r.guard_known?null:distance(close,r.guard)});
    }
    const a=points[3].gap,b=points[4].gap;
    const delta=a===null?null:distance(s.prices.at(-1),s.prices.at(-2));
    const trend=a===null?'Новая граница':a===b?'Без изменений':b===0?'На границе':
      b<0&&a>=0?'Выход за границу':a<0&&b>0?'Возврат':
      Math.abs(b)<Math.abs(a)?'Приближается':b<0?'Дальше за границу':'Отдаляется';
    return {points,delta,trend,reset:r.guard_known>=s.asOf-4*Q};
  }
  function candle(s,n){
    const {confirmed:r,live:l}=s.frames[n];
    const total=(s.asOf-r.t)/Q;
    // The close at r.t finished the previous native bar. Each subsequent close
    // counts, including consecutive ones with no new journal event.
    const beyond=total?s.prices.slice(-total).filter(c=>r.d*(c-r.guard)<0).length:0;
    const state={
      beyond:'За границей',returned:l.close===r.guard?'Возврат на границу':'Выход и возврат',
      touch_only:'Касание',wick_only:'Прокол тенью',no_breach:'Без касания'
    }[l.current_bar_state];
    const closed=r.close_breach?'Прежняя пробита':r.promotion?'Перенос границы':
      r.wick_breach?'Прокол тенью':r.guard_known===r.t?'Новая граница':
      l.close===r.guard?'Касание':'Без изменений';
    return {total,beyond,state,closed};
  }
  function describe(frame,n,snapshot){
    const {confirmed:r,live:l}=frame;
    if(!r.d)return (r.close_breach?'Прежняя граница пробита. ':'')+'Новая структура пока не подтверждена.';
    let event='';
    if(snapshot===r.t){
      if(r.close_breach)event='Слом подтверждён. Показана новая граница.';
      else if(r.promotion)event='Граница перенесена на последнем закрытии.';
      else if(r.wick_breach)event='Был прокол тенью. Закрытие не подтвердило слом.';
    }else{
      event={
        beyond:'Свеча 15 мин закрылась за границей. Слом пока не подтверждён.',
        returned:'После выхода за границу цена вернулась обратно.',
        touch_only:'Цена коснулась границы.',
        wick_only:'Прокол тенью без закрытия за границей.',
        no_breach:''
      }[l.current_bar_state];
    }
    const condition='Для слома свеча '+names[n]+' должна закрыться '+(r.d===1?'ниже ':'выше ')+money(r.guard)+' в '+hhmm(l.next_native_close)+'.';
    return [event,condition].filter(Boolean).join(' ');
  }
  function relation(row,tf,n,d,live=false){
    const chart=names[tf],subject=row.d?(row.d>0?'Лонг':'Шорт')+' на '+chart:'На '+chart+' вне позиции';
    if(live&&!row.d&&row.exits?.some(x=>x.why!=='Разворот'))return 'На '+chart+' предварительный выход.';
    if(!d||!row.d)return subject+'.';
    return subject+(row.d===d?' по направлению структуры ':' против структуры ')+names[n]+'.';
  }
  // Both sources must refer to the same ETH quarter-hour. Never use a fresh guard
  // on a cached chart, an earlier trade, or a quote still missing its final candle.
  function issue(data,now,chart,failed){
    if(failed)return 'Снимок структуры недоступен. Повторим запрос автоматически.';
    if(!data)return 'Загружаем структуру ETH…';
    if(now>=data.asOf+Q)return now<data.asOf+Q+120000?
      'Ждём расчёт по новой свече 15 мин.':'Снимок задерживается. Граница скрыта до обновления.';
    if(!chart)return 'Ждём свечи ETH на графике.';
    if(chart.history)return 'Текущая граница скрыта при просмотре истории. Нажми «К последней» и закрой разбор прошлого входа, если он открыт.';
    const {m,quarter,step}=chart;
    if(chart.failed||m.cached||quarter?.cached||!quarter||!Number.isFinite(m.updated)||
       !Number.isFinite(quarter.updated)||Math.min(m.updated,quarter.updated)<data.asOf||
       now-Math.min(m.updated,quarter.updated)>60000||m.b.at(-1).t+step<data.asOf)
      return 'Ожидаем свежие котировки ETH. Граница временно скрыта.';
    const bar=quarter.b.at(quarter.live?-2:-1);
    if(bar?.t+Q!==data.asOf||Math.round(bar.c*100)!==data.prices.at(-1))
      return 'Сверяем закрытие 15 мин с графиком. До совпадения данных граница скрыта.';
    return '';
  }
  function line(g,guard,{left,right,top,bottom,dx,x,y,start,begin,step}){
    const yy=y(guard.price);
    if(yy<top||yy>bottom)return;
    const from=Math.max(left,x(start+(guard.known-begin)/step)-dx/2);
    if(from>=right)return;
    g.save();
    g.beginPath();g.strokeStyle=guardInk;g.lineWidth=1.6;g.setLineDash([6,4]);
    g.moveTo(from,yy);g.lineTo(right,yy);g.stroke();
    if(guard.known>=begin){
      g.beginPath();g.fillStyle=guardInk;g.arc(from,yy,3,0,Math.PI*2);g.fill();
    }
    g.restore();
  }
  function tag(g,guard,{right,top,bottom,y,occupied}){
    const yy=y(guard.price),clamp=p=>Math.max(top+10,Math.min(bottom-10,p));
    let at=clamp(yy);
    // Keep the true line fixed. Move only its label away from the quote, entry and cursor.
    const options=[0,-22,22,-44,44,-66,66].map(delta=>clamp(at+delta));
    at=options.find(p=>occupied.every(a=>!Number.isFinite(a)||Math.abs(a-p)>20));
    if(at==null)return;
    const outside=yy<top?'↑ ':yy>bottom?'↓ ':'';
    g.save();
    g.strokeStyle=guardInk;g.lineWidth=1.2;g.setLineDash([]);g.beginPath();
    g.moveTo(right-5,Math.max(top,Math.min(yy,bottom)));g.lineTo(right+3,at);g.stroke();
    g.fillStyle=guardInk;g.fillRect(right+2,at-10,76,20);
    g.font='bold 12px Arial,sans-serif';g.textAlign='center';g.textBaseline='middle';g.fillStyle='#18202a';
    g.fillText(outside+fmt(guard.price),right+40,at,72);g.restore();
  }
  function create(redraw){
    const $=id=>document.getElementById(id);
    const toggle=$('structure'),panel=$('structurePanel');
    let enabled=false,eth=false,n=16,snapshot=null,offset=0,failed=false,request=null,timer;
    let lastView=null,guard=null,attemptedAt=0;
    const now=()=>Date.now()+offset;
    let listener=null;
    const visible=()=>(enabled||listener!==null)&&eth&&!document.hidden;
    function set(id,str){const el=$(id);if(el.textContent!==str)el.textContent=str}
    function plot(){
      const {points,trend,delta,reset}=history(snapshot,n);
      set('msDelta',trend+(delta===null?'':' · '+signed(delta)+' п.п. за 15 мин'));
      $('msDelta').title='Изменение расстояния со знаком за 15 мин';
      const first=points.findIndex(p=>p.gap!==null);
      const values=points.slice(first).map(p=>p.gap);
      const high=Math.max(0,...values),low=Math.min(0,...values);
      const x=i=>40+i*80,y=v=>high===low?26:6+40*(high-v)/(high-low);
      const zero=y(0),path=values.map((v,i)=>(i?'L':'M')+x(first+i)+' '+y(v)).join(' ');
      $('msZero').setAttribute('d','M0 '+zero+'H400');
      $('msPath').setAttribute('d',path);
      $('msArea').setAttribute('d',path+'V'+zero+'H'+x(first)+'Z');
      $('msStart').setAttribute('d',reset?'M'+x(first)+' 0V52':'');
      $('msReset').hidden=!reset;
      set('msReset',reset?'Граница установлена в '+hhmm(points[first].t)+'. Отсчёт начат заново.':'');
      points.forEach(({t,gap},i)=>{
        const dot=$('msDot'+i),point=$('msPoint'+i);
        const color=gap===null?'':gap<0?'sell':gap>0?'buy':'exit';
        dot.hidden=gap===null;
        if(!dot.hidden){
          dot.className=reset&&i===first?'exit':color;
          dot.setAttribute('style','left:'+x(i)/4+'%;top:'+y(gap)*100/52+'%');
        }
        point.className=color;
        set('msPoint'+i,(gap===null?'—':signed(gap)+'%')+'\n'+hhmm(t));
      });
    }
    function details(frame){
      const {confirmed:r,live:l}=frame,name=names[n];
      $('msDetail').hidden=!l;
      if(!l)return;
      const leg=movement(l),bar=candle(snapshot,n);
      set('msDirection','Структура '+name+' · '+(r.d===1?'Рост':'Снижение'));
      set('msStage',leg.stage);
      set('msMove',signed(l.move_from_anchor_pct)+'%');
      set('msDepth',leg.depth);
      for(const [id,pct] of [['msFilled',leg.lo],['msRange',leg.hi]]){
        $(id).setAttribute('style','width:'+Math.min(100,pct??0)+'%');
      }
      plot();
      const child=n>1;
      set('msBar',child?'Внутри свечи '+name:'Закрытая свеча 15 мин');
      set('msWindow',child?hhmm(r.t)+' – '+hhmm(l.next_native_close):hhmm(r.t));
      set('msCountTitle',child?'Закрытия 15 мин за границей':'Цена закрытия');
      set('msCount',child?(bar.total?bar.beyond+' из '+bar.total:'Пока нет'):money(l.close));
      set('msStateTitle',bar.total?'Цена и граница':'Граница на закрытии');
      set('msState',bar.total?bar.state:bar.closed);
      $('msState').className=bar.total&&bar.beyond?'exit':'';
      set('msBreakTitle','Слом на закрытии '+hhmm(r.t));
      set('msBreak',r.close_breach?'Подтверждён':'Нет');
      $('msBreak').className=r.close_breach?'exit':'';
    }
    function present(chart){
      if(!enabled||!eth)return null;
      const t=now(),warning=issue(snapshot,t,chart,failed);
      const key=[snapshot,n,warning,Math.floor(t/60000),chart?.step,chart?.m];
      if(lastView&&key.every((v,i)=>v===lastView[i]))return guard;
      lastView=key;guard=null;
      $('msData').hidden=!!warning;$('msNotice').hidden=!warning;
      set('msNotice',warning);
      set('msTime',snapshot?'Закрытие 15 мин · '+time(snapshot.asOf)+' · '+money(snapshot.prices.at(-1))+' USDT':'');
      if(warning)return null;
      for(const id of periods){
        const btn=$('ms'+id),b=btn.querySelector('b'),d=snapshot.frames[id].confirmed.d;
        btn.setAttribute('aria-pressed',String(n===id));
        b.className=d===1?'buy':d===-1?'sell':'flat';
        b.textContent=d===1?'Рост':d===-1?'Снижение':'Нет';
      }
      $('msJournal').href='/market.html#'+({1:'15m',4:'1h',16:'4h'})[n];
      const frame=snapshot.frames[n],{confirmed:r,live:l}=frame;
      if(l)guard={price:r.guard/100,known:r.guard_known};
      const gap=l?.signed_distance_to_guard_pct,close=r.t+n*Q;
      set('msGuardTitle','Граница '+names[n]);set('msGuard',l?money(r.guard):'—');
      set('msGapTitle',gap<0?'За границей':gap===0?'На границе':'До границы');
      set('msGap',l?(gap!==0&&Math.abs(gap)<.005?'< 0,01':fmt(Math.abs(gap)))+'%':'—');
      $('msGap').className=gap<=0?'exit':'';
      set('msAge',l?duration(l.age_ms):'—');
      set('msCloseTitle','До закрытия '+names[n]);
      set('msClose',duration(close-t));
      set('msTitle',relation(chart.m.rows.at(-1),chart.step/Q,n,r.d,chart.m.live));
      set('msText',describe(frame,n,snapshot.asOf));
      details(frame);
      set('msOrigin',l?'Начало движения '+money(r.anchor)+' USDT. Граница известна с '+time(r.guard_known)+'.':'');
      return guard;
    }
    function schedule(){
      clearTimeout(timer);
      if(!visible()||request)return;
      const t=now(),due=snapshot?snapshot.asOf+Q:0;
      // The collector normally publishes just after the first minute. No requests on chart redraws.
      const fetchAt=failed||!snapshot?attemptedAt+60000:Math.max(attemptedAt+30000,due+70000);
      const wake=Math.min(fetchAt,t+60000-t%60000);
      timer=setTimeout(()=>{
        if(!visible())return;
        redraw();
        if(now()>=fetchAt)load();else schedule();
      },Math.max(30,wake-t+15));
    }
    async function load(){
      if(!visible()||request)return;
      const ctrl=new AbortController();request=ctrl;
      const timeout=setTimeout(()=>ctrl.abort(),15000);
      try{
        const res=await fetch('/api/market',{cache:'no-cache',signal:ctrl.signal});
        if(!res.ok)throw Error();
        const data=await res.json();
        if(request!==ctrl)return;
        const date=Date.parse(res.headers.get('Date')),age=Number(res.headers.get('Age')||0);
        const server=Math.max(date||0,Number.isFinite(data.servedAt)?data.servedAt+age*1000:0)||Date.now();
        if(!valid(data,server)||data.asOf<(snapshot?.asOf||0))throw Error();
        offset=server-Date.now();snapshot=data;failed=false;
      }catch{if(request===ctrl)failed=true}
      finally{
        clearTimeout(timeout);
        if(request===ctrl){request=null;attemptedAt=now();redraw();schedule();listener?.()}
      }
    }
    function sync(){
      clearTimeout(timer);
      panel.hidden=!enabled||!eth;
      toggle.hidden=!eth;toggle.setAttribute('aria-pressed',String(enabled&&eth));
      if(!visible()){
        request?.abort();request=null;lastView=null;guard=null;
      }else if(!snapshot||failed||now()>=snapshot.asOf+Q)load();
      else schedule();
    }
    function setPair(symbol){
      if(eth===(symbol==='ETHUSDT'))return;
      eth=symbol==='ETHUSDT';sync();
    }
    toggle.onclick=()=>{enabled=!enabled;sync();redraw()};
    for(const id of periods)$('ms'+id).onclick=()=>{n=id;redraw()};
    document.addEventListener('visibilitychange',()=>{sync();if(visible())redraw()});
    // Both views use one verified snapshot and one refresh timer.
    function observe(fn){
      if(listener===fn)return;
      listener=fn;sync();
    }
    function readSnapshot(chart){
      const warning=issue(snapshot,now(),chart,failed);
      return warning?{warning}:{snapshot};
    }
    return {setPair,present,line,tag,observe,readSnapshot};
  }
  return {create,valid,issue,describe,relation,line,tag,history,candle,movement};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=RatingsStructure;
