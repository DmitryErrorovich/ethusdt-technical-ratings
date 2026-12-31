// SPDX-License-Identifier: MPL-2.0
// Explain the first Entry 08 path on the 15m openings admitted by EntryCheck.
// The caller renders the actual Entry 08 event first. This fallback is descriptive only.
(function(root){
  'use strict';
  const Q=900000;
  function describe(feed,state){
    try{
      const {t,d,step,at,live,end,trail,C,low,high}=state;
      if(feed.symbol!=='ETHUSDT'||feed.tick!==.01||feed.t!==t||feed.d!==d||feed.at!==at||
          feed.live!==live||![1,-1].includes(d)||!Number.isSafeInteger(t)||t<=0||t%(4*Q)||
          !Number.isSafeInteger(at)||step!==Math.floor((at-t)/Q)||step<0||step>24||
          !Array.isArray(trail)||!Array.isArray(feed.b)||!(low<C&&C<high))return '';
      // A gap / closing bar has no subsequent eligible opening. Even if the
      // full buffer is cached, never read that bar or the selected bar's wick.
      const count=end?end.i-Number(end.how==='gap'||end.how==='time'):step;
      if(count!==trail.length||count>step||count>23)return '';
      const first=feed.b.findIndex(r=>r.t===t);
      if(first<0||feed.b[first].o!==C/100)return '';
      if(!count)return end?'План завершился до первой проверки. Повтор оценить не удалось.':
        'Первая проверка через 15 мин после сигнала. Для повтора нужен возврат в центр.';
      const stamp=k=>new Date(t+k*Q).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
      const edge=p=>p>high?d:p<low?-d:0;
      const name=x=>x===1?'цели':'стопа';
      const target=x=>x===1?'к цели':'к стопу';
      let side=0,back=0,exit=0,via=0,openSide=0;
      for(let i=1;i<=count;i++){
        const prev=feed.b[first+i-1],row=feed.b[first+i],p=trail[i-1].p;
        if(row.t!==t+i*Q||trail[i-1].i!==i||p/100!==row.o)return '';
        const h=Math.round(prev.h*100),l=Math.round(prev.l*100),c=Math.round(prev.c*100);
        if(!(l>0&&h>=Math.max(prev.o*100-1e-6,c)&&l<=Math.min(prev.o*100+1e-6,c)))return '';
        const range=h>high&&l<low?2:edge(h)||edge(l);
        const here=edge(p);
        if(!back){
          if(i>21)break;
          side=edge(c)||range||side;
          if(side&&!here)back=i;
        }else if(range||here){
          exit=i;via=range||here;openSide=here;break;
        }
      }
      if(!back){
        if(end)return 'До завершения плана на проверках 15 мин возврата в центр не зафиксировано.';
        if(count>=21)return 'За первые 5 ч 15 мин возврата в центр на открытиях не было. Окно поиска закрыто.';
        return side?'Ждём возврат в центр на открытии 15 мин. Повтор проверим после него.':
          'Пока нет выхода из центра. Для повтора цена должна выйти, вернуться и снова выйти с той же стороны.';
      }
      if(side===2)return 'В '+stamp(back)+' цена вернулась в центр после выхода за оба края. Порядок неизвестен.';
      const lead='В '+stamp(back)+' цена вернулась в центр со стороны '+name(side)+'. ';
      if(!exit)return lead+(end?'До завершения отдельной проверки с повтором не было.':
        'Ждём повторный подход '+target(side)+'.');
      if(via===2)return lead+'На проверке в '+stamp(exit)+' свеча вышла за оба края. Порядок неизвестен.';
      if(via!==side)return lead+'На проверке в '+stamp(exit)+' отмечен выход '+target(via)+'. Повтор '+target(side)+' не засчитан.';
      if(exit===step&&!end)return '';
      const where=openSide===side?'цена оставалась у края':openSide?'цена была у противоположного края':'цена уже вернулась в центр';
      return lead+'Повтор '+target(side)+' отмечен в '+stamp(exit)+'. На том открытии '+where+'.';
    }catch{return ''}
  }
  const api=Object.freeze({describe});
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  else root.EntryRepeatHistory=api;
})(globalThis);
