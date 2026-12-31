// SPDX-License-Identifier: MPL-2.0
// Render one already validated USD-M opening. No orders, timers, storage or network.
(function(root){
  'use strict';
  const money=new Intl.NumberFormat('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2});
  const px=cents=>money.format(cents/100);
  const mark=n=>'+'+n+' мин';
  const percent=bp=>(bp>0?'+':'')+money.format(bp/100)+'%';
  function put(parent,tag,text,cls){
    const node=parent.ownerDocument.createElement(tag);
    if(cls)node.className=cls;
    if(text!=null)node.textContent=text;
    parent.append(node);
    return node;
  }
  function section(parent,heading,detail){
    const block=put(parent,'div',null,'eaFactSection');
    put(block,'strong',heading);
    if(detail)put(block,'small',detail);
    return block;
  }
  function metric(grid,label,value,seen){
    const cell=put(grid,'div');
    if(seen)cell.dataset.seen=seen;
    put(cell,'small',label);
    put(cell,'b',value);
  }
  function repeat(parent,r,minute){
    if(!r)return;
    const edge=r.side==='tp'?'к цели':'к стопу';
    const when='Повтор '+edge+' · '+mark(r.seen);
    const title={
      waiting:r.reason==='window_missed'?'Возврата в центр до +315 мин не было':'Ждём возврат в центр на открытии 15 мин',
      center:'Возврат в центр · '+mark(r.firstReturn),
      different:'После возврата цена вышла с другой стороны · '+mark(r.seen),
      active:when+' · у края '+r.age+' мин',
      back:when+' · цена вернулась в центр',
      cross:when+' · цена перешла на другую сторону',
      unknown:'Нельзя определить сторону подхода'
    }[r.status];
    if(!title)return;
    let detail='';
    if(r.status==='center')detail='Повторного выхода пока нет.';
    if(r.status==='active')detail='До '+(r.side==='tp'?'цели ':'стопа ')+px(r.distanceCents)+' USDT на этом открытии. До конца плана '+(360-minute)+' мин.';
    if(r.status==='unknown')detail=r.reason==='past_unknown'?'До возврата были затронуты оба края.':'В одной минуте затронуты оба края.';
    if(r.wickBack)detail+=' Внутри минуты цена касалась центра.';
    section(parent,title,detail.trim());
  }
  function opening(parent,v,feed){
    if(v.minute<15){
      section(parent,'Первая проверка через 15 мин от сигнала','Осталось '+(15-v.minute)+' мин.');
      return;
    }
    const p=v.price;
    if(p?.quote){
      const q=p.quote;
      const ratio=q.goal<=0?'цель не покрывает расходы':
        'прибыль / риск '+(q.rr<1&&q.rr>=.995?'< 1,00':money.format(q.rr))+' к 1';
      const box=section(parent,'Открытие '+mark(v.minute)+' · '+px(v.opening)+' USDT',
        'После затрат · '+ratio+'. Время отсчитывается от сигнала.');
      if(p.levels){
        const base=feed.bars[p.seen]?.[0]??v.opening;
        put(box,'div','Три шага к цели · '+mark(p.seen)+' · '+px(base)+' USDT');
        const grid=put(box,'div',null,'eaFactGrid');
        for(const [key,label] of [['cent','Выгоднее на 1 цент'],['ten','Выгоднее на 0,10%'],['prior','Цена до серии'],['fair','От 1 к 1']]){
          const x=p.levels[key];
          const state=x.atOpening?'На этом открытии':x.first==null?'Пока нет':'Была в '+mark(x.first);
          metric(grid,label+' · '+px(x.limit),state,x.atOpening?'now':x.first==null?null:'past');
        }
        put(box,'small','Сравнение с ценой в конце серии. Учитываются только минутные открытия.');
      }
    }
    const rt=v.retest;
    if(rt){
      const flow={
        recover:'Сначала возврат к цене серии',
        extend:'Сначала движение против сигнала',
        both:'Обе цены достигнуты за минуту, порядок неизвестен',
        time:'Наблюдение закончилось вместе с планом',
        none:'За 15 мин ни одна цена не достигнута'
      }[rt.event];
      const box=section(parent,'После улучшения на 0,10% · '+mark(rt.start),
        'От '+px(rt.base)+' до цены серии '+px(rt.recover)+' или '+(rt.clipped?'стопа ':'встречного уровня ')+px(rt.extend)+' USDT.');
      put(box,'div',flow?flow+' · '+mark(rt.eventAt):'Обе цены пока не достигнуты · осталось '+(rt.end-v.minute)+' мин');
    }
    repeat(parent,v.repeat,v.minute);
  }
  function after(parent,v){
    if(v.reason==='awaiting_bar'){
      section(parent,'План завершён','Ждём закрытия минуты для сверки.');
      return;
    }
    const r=v.after;
    if(!r)return;
    const label={tp:'После цели',sl:'После стопа',time:'После истечения срока',both:'После двойного касания'}[v.locked.final];
    const box=section(parent,label+' · '+(r.done?'час завершён':r.age+' из 60 мин'),
      'Начало наблюдения · '+px(r.base)+' USDT · '+mark(r.start)+' от сигнала. Ориентиры ±0,50%.');
    const flow={
      favor:'Сначала по сигналу',
      against:'Сначала против сигнала',
      both:'Оба ориентира достигнуты за минуту, порядок неизвестен',
      none:'За час касаний не было'
    }[r.event];
    put(box,'div',flow||'Касаний пока нет');
    const grid=put(box,'div',null,'eaFactGrid');
    for(const [key,name] of [['favor','По сигналу'],['against','Против сигнала']]){
      const seen=r[key+'At'];
      metric(grid,name+' · '+px(r[key]),seen==null?(r.done?'Не достигнут':'Пока нет'):'Через '+(seen-r.start)+' мин',seen==null?null:'past');
    }
    const move=(r.done?'Закрытие часа ':'Открытие минуты ')+px(r.price)+' USDT · ход по сигналу '+percent(r.moveBp);
    put(box,'small',move+(r.lastMinutes?' · за '+r.lastMinutes+' мин '+percent(r.lastBp):''));
    if(r.first15!=null){
      const first={favor:'сначала по сигналу',against:'сначала против сигнала',both:'оба уровня за минуту',none:'без касаний'}[r.first15];
      put(box,'small','Первые 15 мин · '+first+(r.bp15!=null?' · итог '+percent(r.bp15):''));
    }
    if(v.hold13&&v.locked.final==='tp'){
      const h=v.hold13;
      const detail='Цель '+px(h.level)+' USDT · '+h.opensSeen+' из 6 открытий'+
        (h.complete?' · диапазон '+px(h.low)+' – '+px(h.high):'');
      section(parent,h.text,detail);
    }
    put(parent,'small','Показано движение цены за час после первого плана. Время касаний отсчитывается от начала наблюдения.');
  }
  function render(container,view,plan,feed){
    container.replaceChildren();
    if(!view||!plan||!feed||!['snapshot','ended'].includes(view.status))return;
    if(view.status==='ended')after(container,view);
    else opening(container,view,feed);
  }
  const api=Object.freeze({render});
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  else root.EntryFactsView=api;
})(globalThis);
