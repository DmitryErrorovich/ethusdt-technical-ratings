// SPDX-License-Identifier: MPL-2.0
'use strict';
// The fragment stays in the browser. It contains no recipient or bot information.
const SignalLink=(()=>{
  const home='https://ethusdt-technical-ratings.vercel.app/';
  const titles={long:'Вход в лонг',short:'Вход в шорт',stop:'Выход по стопу',
    trail:'Выход по трейлингу',bar:'Проверка связи'};
  function parse(fragment,intervals){
    if(typeof fragment!=='string'||!fragment.startsWith('#')||fragment.length>128)return null;
    const p=new URLSearchParams(fragment.slice(1));
    const tf=p.get('tf'),group=p.get('group'),kind=p.get('kind'),ts=p.get('t');
    if(!Object.hasOwn(intervals,tf)||!['All','MAs','Oscillators'].includes(group)||
      !Object.hasOwn(titles,kind)||!/^\d{13}$/.test(ts)||Number(ts)%intervals[tf])return null;
    return {tf,group,kind,t:Number(ts)};
  }
  function button(tf,group,kind,t,text='Открыть сигнал'){
    return {text,url:home+'#'+new URLSearchParams({tf,group,kind,t})};
  }
  return {button,parse,titles};
})();
if(typeof module!=='undefined')module.exports=SignalLink;
