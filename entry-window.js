// SPDX-License-Identifier: MPL-2.0
// Read-only minute views. Keep the original 1h controller and its observers isolated.
;(function(root){
  'use strict';
  const M=60000,enabled={'15m':true,'4h':true};
  const frames={'15m':'15 мин','1h':'1 ч','4h':'4 ч'};
  const outcome={tp:'цель достигнута',sl:'сработал стоп',time:'срок истёк',both:'цель и стоп в одной минуте'};
  // A small live change must not look like a flat quote or a signed zero.
  const number=x=>x.toLocaleString('ru-RU',x!==0&&Math.abs(x)<.005?
    {maximumSignificantDigits:2}:{minimumFractionDigits:2,maximumFractionDigits:2});
  const price=x=>number(x/100);
  const signed=x=>(x>0?'+':'')+number(x);
  const stamp=t=>new Date(t).toLocaleDateString('ru-RU',{day:'2-digit',month:'2-digit'})+' '+
    new Date(t).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'});
  const clock=t=>new Date(t).toLocaleTimeString('ru-RU');
  const precise=t=>stamp(t)+':'+String(new Date(t).getSeconds()).padStart(2,'0');
  const duration=m=>[(m>=60?Math.floor(m/60)+' ч':''),m%60?m%60+' мин':''].filter(Boolean).join(' ');
  function create(hourly){
    const get=id=>document.getElementById('ea'+id);
    const hide=(id,v)=>{get(id).hidden=!!v};
    const text=(id,v)=>{get(id).textContent=v};
    const on=(id,value)=>get(id).setAttribute('aria-pressed',String(value));
    const opened=new Set();
    let point=null,tf=null,mode=false,whole=false,key=null,ctx=null,job=null,baseline=null;
    let timer,expiry,debounce,validUntil=0,ready=false,stored=null;
    const running=()=>point&&opened.has(tf)&&(tf!=='1h'||mode);
    const live=()=>point.current&&!point.closed&&!whole;
    const time=k=>stamp(point.start+k*M);
    function paint(data){
      const {start:t,d}=point;
      const cfg=root.EntryProfile.profiles[tf],{bars,active,quoteAt}=data;
      const state=root.EntryProfile.evaluate({tf,t,d,bars,active,renew:!whole});
      const {plans,price:x,quote:q,near}=state;
      const p=plans.at(-1),end=p.end;
      // A historical cursor is strictly before the strategy exit. In live mode
      // the original Spot signal must be confirmed at or past a renewal open.
      if(live()&&p.i&&point.at<t+p.start*M){
        message('План завершён. Ждём подтверждения того же сигнала Spot на момент нового расчёта.');
        return false;
      }
      const when=e=>e.how==='live'?'к '+clock(quoteAt):e.how==='bar'?'к '+time(e.at):time(e.at);
      const result=a=>outcome[a.end.out]+' · '+when(a.end);
      hide('Past',!p.i);
      if(p.i){
        text('Original','Первый план завершён · '+result(plans[0]));
        text('ArchiveLabel','Завершённые планы · '+p.i);
        get('Archive').replaceChildren(...plans.slice(0,-1).map(a=>{
          const el=document.createElement('small');
          el.textContent='№'+(a.i+1)+' · '+time(a.start)+' · база '+price(a.C)+' · цель '+price(a.tp)+
            ' · стоп '+price(a.stop)+' · '+result(a);
          return el;
        }));
      }
      text('Cycle',p.i?'Новый расчёт №'+(p.i+1):'Первый план');
      text('Start','База '+price(p.C)+' · '+time(p.start));
      text('Clock',live()?'Котировка '+clock(quoteAt):whole?'Весь срок · архив':'Снимок '+stamp(quoteAt));
      hide('Money',end);
      hide('Compare',end||!live());
      get('Card').dataset.mood=end?'':near?'warn':q.pass?'ok':'';
      if(end){
        text('Headline','План закрыт · '+result(p));
        text('Reason',end.out==='both'?'Порядок касаний неизвестен. Следующий расчёт приостановлен.':
          live()?'Ждём открытия следующей минуты для нового расчёта.':
          'Завершённый план остаётся в истории.');
        text('Deadline',whole?'Просмотр цен за первый срок, включая время после возможного выхода стратегии.':
          'Повторный вход не оценён.');
        baseline=stored=null;
      }else{
        const remain=Math.ceil((t+(p.start+p.minutes)*M-quoteAt)/M);
        text('Headline',(q.pass?'Есть 1 к 1':'Ниже 1 к 1')+(near?' · стоп близко':''));
        const delta=d*(x-p.limit);
        const reason=q.gain<=0?'Движение до цели уже не покрывает расходы.':
          q.pass?'Цена в зоне 1 к 1 после расходов.':
          'До границы 1 к 1 нужно '+(d===1?'снижение':'повышение')+' на '+price(delta)+' USDT.';
        text('Reason',reason+(near?' До стопа не больше диапазона за 15 минут.':''));
        text('Quote',price(x));
        text('Gain',signed(q.gain));
        text('Risk',number(q.risk));
        text('RR',q.gain<=0?'Нет плюса':!q.pass&&q.ratio>=.995?'< 1,00':number(q.ratio)+' к 1');
        text('Deadline','USDT на 1 ETH · до цели по цене '+number(100*d*(p.tp-x)/x)+'% · осталось '+duration(remain)+
          ' · до '+time(p.start+p.minutes));
        if(live()){
          stored={start:p.start,C:p.C,at:quoteAt,viewed:Date.now(),x,pass:q.pass,losses:p.losses,regains:p.regains};
          if(!baseline||baseline.start!==p.start||baseline.C!==p.C)baseline=stored;
          compare();
        }
      }
      const low=Math.min(p.stop,p.tp),high=Math.max(p.stop,p.tp);
      const offset=v=>100*(v-low)/(high-low)+'%';
      get('Ruler').dataset.short=String(d<0);
      get('Ruler').style.setProperty('--base',offset(p.C));
      get('TargetLimit').style.left=offset(p.limit);
      hide('CurrentMark',end);
      if(!end)get('CurrentMark').style.left=offset(x);
      text('Low',(d===1?'Стоп ':'Цель ')+price(low));
      text('High',(d===1?'Цель ':'Стоп ')+price(high));
      text('Threshold','Условие 1 к 1 · цена '+(d===1?'≤ ':'≥ ')+price(p.limit)+' USDT в пределах плана');
      text('VisitsLabel','История 1 к 1 · визитов '+p.visits+' · возвратов '+p.regains);
      const touch=p.touch===null?'не зафиксировано':p.touchHow==='bar'?'к '+time(p.touch)+' по диапазону':
        p.touchHow==='live'?'в текущей минуте по диапазону':time(p.touch)+' на открытии';
      text('Times','Первое касание зоны · '+touch+'. Первое открытие в зоне · '+(p.first===null?'нет':time(p.first))+'.');
      text('Counts','На минутных открытиях · потерь '+p.losses+' · возвратов '+p.regains+
        (p.lastVisit===null?'':'. Последний визит начался '+time(p.lastVisit))+'.');
      text('Profile','Сигнал Spot «Все индикаторы» · '+frames[tf]+'. От открытия ETHUSDT USD-M цель '+
        number(cfg.take/100)+'%, стоп '+number(cfg.stop/100)+'%, срок '+duration(cfg.minutes)+'.');
      hide('Waiting',true);hide('Try',true);hide('Read',false);
      return true;
    }
    function compare(){
      const b=baseline,s=stored;
      const change=b.pass===s.pass?(s.pass?'в зоне 1 к 1':'ниже 1 к 1'):
        s.pass?'цена вошла в зону 1 к 1':'цена вышла из зоны 1 к 1';
      text('Delta',precise(b.viewed)+' · котировка '+clock(b.at)+' · '+price(b.x)+
        ' → '+price(s.x)+' · '+signed(100*(s.x-b.x)/b.x)+'% · '+change+
        '. На открытиях с этого момента · потерь '+(s.losses-b.losses)+' · возвратов '+(s.regains-b.regains)+'.');
    }
    function message(msg,retry=false){
      hide('Read',true);hide('Waiting',false);text('Waiting',msg);hide('Try',!retry);
      ready=false;stored=null;
    }
    function stop(){
      clearTimeout(timer);clearTimeout(expiry);clearTimeout(debounce);
      job?.abort();job=null;ready=false;stored=null;validUntil=0;
      hide('Read',true);hide('Try',true);hide('Waiting',true);
    }
    function reset(){
      stop();key=null;ctx=null;baseline=null;whole=false;
      hourly.pause();
    }
    function pause(){
      reset();point=null;tf=null;hide('Check',true);
    }
    function spotUntil(){
      const step=root.EntryProfile.profiles[tf].period*M;
      return Math.min(point.at+90000,point.at-point.at%step+step);
    }
    function fresh(){
      return !live()||(Date.now()<spotUntil()&&point.at<=Date.now()+5000);
    }
    function schedule(){
      clearTimeout(timer);clearTimeout(expiry);
      if(!live())return;
      timer=setTimeout(()=>load(),15000);
      if(ready)expiry=setTimeout(()=>{
        if(!running())return;
        message('Срок котировки истёк. Обновляем оценку…');
        if(!job)load();
      },Math.max(1,Math.min(validUntil,spotUntil())-Date.now()));
    }
    async function load(){
      clearTimeout(debounce);
      if(job||!running()||document.hidden)return;
      if(!fresh()){stop();message('Ждём обновления сигнала Spot. Оценка приостановлена.');return}
      if(!ready||Date.now()>=validUntil)message('Проверяем минутные цены USD-M…');
      const req=job=new AbortController();
      const timeout=setTimeout(()=>req.abort(),tf==='4h'?60000:20000);
      try{
        const data=await root.EntrySeries.load(ctx,req.signal,(done,count)=>{
          if(job===req&&!ready&&count>4)text('Waiting','Проверяем историю USD-M · '+done+' из '+count+' отрезков по 6 ч');
        });
        if(job!==req)return;
        if(req.signal.aborted||document.hidden||!fresh())throw Error();
        validUntil=live()?Math.min(data.at+M,data.quoteAt+M):Infinity;
        if(Date.now()>=validUntil)throw Error();
        ready=paint(data);schedule();
      }catch(err){
        if(job!==req)return;
        const limit=err?.code==='history-limit';
        message(limit?err.message:!fresh()?'Ждём обновления сигнала Spot.':
          'Не удалось проверить минутные цены USD-M. Оценка скрыта, цена Spot не подставляется.',!limit);
        if(!limit&&fresh())schedule();
      }finally{
        clearTimeout(timeout);if(job===req)job=null;
      }
    }
    function render(){
      const open=opened.has(tf),classic=tf==='1h'&&!mode;
      hide('Check',false);hide('Body',!open);
      get('Toggle').setAttribute('aria-expanded',String(open));
      text('Frame','USD-M · '+frames[tf]);
      hide('Modes',tf!=='1h');hide('Hourly',!classic);hide('Window',classic);
      on('Standard',classic);on('Minute',!classic);
      if(!open)return;
      if(classic){
        hourly.activate();
        hourly.update(point,'ETHUSDT',tf,'All');
        return;
      }
      const {start:t,d,at,closed,current}=point;
      const until=t+root.EntryProfile.profiles[tf].minutes*M;
      const cursor=whole?until:current?null:at;
      const id=[tf,t,d,closed,current,whole,cursor].join('/');
      text('Origin',(d>0?'Лонг':'Шорт')+' · сигнал Spot '+stamp(t)+' · '+
        (whole?'первый план · архив':closed?'сигнал завершён · архив':current?'активен на '+clock(at):'история сигнала')+
        ' · ETHUSDT USD-M');
      hide('Whole',!closed||Date.now()<until);
      text('Whole',whole?'К моменту оценки':'Весь первый план');
      if(key!==id){
        const scrub=key&&ctx.t===t&&!current;
        stop();baseline=null;key=id;
        ctx={t,tf,cursor,pages:[],last:null};
        message('Проверяем минутные цены USD-M…');
        if(scrub)debounce=setTimeout(()=>load(),150);
        else load();
      }else if(!fresh()){
        stop();message('Ждём обновления сигнала Spot.');
      }else if(!job&&!document.hidden&&(!ready||Date.now()>=validUntil))load();
    }
    function update(p,symbol,frame,group){
      if(symbol!=='ETHUSDT'||group!=='All'||(frame!=='1h'&&enabled[frame]!==true)||
         !document.documentElement.hasAttribute?.('data-cloud')||!p||p.stale||p.current&&p.closed||
         !Number.isSafeInteger(p.start)||!Number.isSafeInteger(p.at)||p.at<p.start||
         (p.d!==1&&p.d!==-1))return pause();
      if(!point||frame!==tf||point.start!==p.start||point.d!==p.d||point.closed!==p.closed||
         point.current!==p.current||whole&&point.at!==p.at)reset();
      point=p;tf=frame;render();
    }
    get('Toggle').onclick=()=>{
      if(!point)return;
      if(opened.has(tf)){opened.delete(tf);reset()}
      else opened.add(tf);
      render();
    };
    function select(minute){
      if(tf!=='1h'||minute===mode)return;
      reset();mode=minute;render();
    }
    get('Standard').onclick=()=>select(false);
    get('Minute').onclick=()=>select(true);
    get('Try').onclick=()=>load();
    get('Whole').onclick=()=>{if(running()&&point.closed){whole=!whole;render()}};
    get('Remember').onclick=()=>{
      if(!running()||!stored||!fresh()||Date.now()>=validUntil)return;
      baseline={...stored,viewed:Date.now()};compare();
    };
    document.addEventListener('visibilitychange',()=>{
      if(!running())return;
      if(document.hidden){stop();message('Обновление на паузе.')}
      else load();
    });
    return {update,pause};
  }
  root.EntryWindow=Object.freeze({create});
})(globalThis);
