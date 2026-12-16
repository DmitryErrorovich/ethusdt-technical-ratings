'use strict';
(()=>{
const $=id=>document.getElementById(id);
const Q=900000,frames=[[16,'4 ч'],[4,'1 ч'],[1,'15 мин']];
const number=new Intl.NumberFormat('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2});
const price=v=>Number.isFinite(v)?number.format(v/100):'—';
const pct=v=>(v>0?'+':'')+number.format(v)+'%';
const two=v=>String(v).padStart(2,'0');
function time(t,day=true){
  if(!(t>0))return '—';
  const d=new Date(t);
  return (day?two(d.getUTCDate())+'.'+two(d.getUTCMonth()+1)+' · ':'')+two(d.getUTCHours())+':'+two(d.getUTCMinutes());
}
const trend=d=>d===1?'Восходящая':d===-1?'Нисходящая':'Не определена';
const tone=d=>d===1?'up':d===-1?'down':'flat';
const age=ms=>Math.floor(ms/3600000)+' ч'+(ms%3600000?' '+ms%3600000/60000+' мин':'');
const el=(tag,txt,cls='')=>{const x=document.createElement(tag);x.textContent=txt;x.className=cls;return x};
const text=(id,txt,cls)=>{const x=$(id);x.textContent=txt;if(cls!=null)x.className=cls};
const names={touch_start:'Касание границы',wick_cross:'Прокол границы',child_close_beyond:'Закрытие 15 мин за границей',
 child_recross:'Повторное закрытие за границей',child_close_return:'Закрытие 15 мин обратно',
 native_break_confirmed:'Подтверждённый слом структуры',level_installed:'Установлена граница',
 structure_changed:'Смена структуры',post_break_first_touch:'Первое касание после слома',
 post_break_return:'Возврат за прежний уровень',post_break_recross:'Повторный выход за прежний уровень',
 post_break_native_return:'Возврат подтверждён закрытием'};
// A link from the ratings chart may select a structure interval.
let data,n=({'#15m':1,'#1h':4})[location.hash]||16,count=672,expanded=false,point=null,busy=false,failed=false,offset=0;
function list(id,pairs){
  $(id).replaceChildren(...pairs.map(([label,value,color])=>{
    const row=el('div','');row.append(el('dt',label),el('dd',value,color));return row;
  }));
}
function timeline(){
  const all=data.journal.filter(x=>x.stream==='strict:'+n&&Object.hasOwn(names,x.type)).reverse();
  $('journal').replaceChildren();
  if(!all.length)$('journal').append(el('p','За сутки событий на этом интервале не было.','empty'));
  for(const x of all.slice(0,expanded?all.length:6)){
    let label=names[x.type];
    if(x.type==='structure_changed')label+=' · '+trend(x.d).toLowerCase();
    if(x.promotion)label='Перенос границы';
    const row=el('div','','event');
    const showDate=Math.floor(data.asOf/(96*Q))!==Math.floor(x.t/(96*Q));
    const t=el('time',time(x.t,showDate).replace(' · ',' '));t.dateTime=new Date(x.t).toISOString();t.title=time(x.t)+' UTC';
    const level=el('span',price(x.price)),close=el('span',price(x.close));
    level.prepend(el('small','Уровень '));close.prepend(el('small','Закрытие '));
    row.append(t,el('span',label,x.type==='native_break_confirmed'?'warn':''),level,close);
    $('journal').append(row);
  }
  $('expand').hidden=all.length<=6;
  $('expand').setAttribute('aria-expanded',String(expanded));
  text('expand',expanded?'Свернуть':'Все события ('+all.length+')');
}
function explain(r,live){
  const first=data.asOf===r.t;
  if(!live)return 'Структура пока не подтверждена. Движок ждёт новый экстремум и подтверждающее закрытие.';
  if(first){
    if(r.close_breach)return 'Последнее закрытие подтвердило слом прежней границы. На графике показана новая структура.';
    if(r.promotion)return 'Закрытие подтвердило перенос границы. На графике показан обновлённый уровень.';
    if(r.wick_breach)return 'Тень последней свечи вышла за границу. Закрытие осталось внутри структуры.';
    return n===1?'На последнем закрытии 15 мин структура сохранилась.':'Старшая свеча закрылась. Ждём первое закрытие 15 мин в новом интервале.';
  }
  const msg={beyond:'Свеча 15 мин закрылась за границей. Слом старшей структуры пока не подтверждён.',
    returned:'После закрытия 15 мин за границей цена вернулась обратно. Старшая структура пока сохраняется.',
    wick_only:'Тень вышла за границу. Закрытия 15 мин за ней пока не было.',
    touch_only:'Цена коснулась границы, без выхода за уровень.',
    no_breach:'В текущей свече цена пока не касалась границы.'};
  return msg[live.current_bar_state];
}
function render(){
  const p=data.prices.at(-1),delta=100*(p/data.prices.at(-97)-1);
  text('price',price(p));text('change',pct(delta)+' · 24 ч',tone(Math.sign(delta)));
  text('asof',time(data.asOf)+' UTC');
  const label=frames.find(f=>f[0]===n)[1];
  for(const [k] of frames){
    const c=data.frames[k].confirmed,btn=$('f'+k);
    btn.setAttribute('aria-pressed',String(n===k));
    text('d'+k,trend(c.d),tone(c.d));
    text('g'+k,c.d?price(c.guard):'—');
  }
  const {confirmed:r,live:l,candidate,move_id}=data.frames[n];
  text('detailTitle','Структура · '+label);text('dir',trend(r.d),tone(r.d));
  text('journalTitle','События · '+label);text('chartTitle','Цена и уровни · '+label);
  text('observed',explain(r,l));
  const values=[];const times=[['Последнее закрытие',time(r.t)]];
  if(l){
    const [lo,hi]=l.depth_bounds;
    const depth=lo===null?'—':number.format(lo*100)+(Math.abs(hi-lo)>.00005?'–'+number.format(hi*100):'')+'%';
    values.push(['Граница, USDT',price(r.guard),'warn'],['Запас до границы',pct(l.signed_distance_to_guard_pct)],
      ['Начало, USDT',price(r.anchor)],['Движение от начала',pct(l.move_from_anchor_pct)],
      ['Глубина отката',depth],['Возраст от экстремума',age(l.age_ms)]);
    times.push(['Экстремум',time(r.anchor_t)],['Подтверждение экстремума',time(r.anchor_confirm)],
      ['Начало структуры',time(move_id)],['Установка границы',time(r.guard_known)],['Кандидат, USDT',price(candidate)]);
  }else values.push(['Последнее закрытие',time(r.t)]);
  values.push(['Следующее закрытие',time(r.t+n*Q,false)+' UTC']);
  list('values',values);list('times',times);
  const sameLevel=!!l&&r.guard===r.anchor;
  $('guardLegend').hidden=!l;$('anchorLegend').hidden=!l||sameLevel;
  text('guardLegend',sameLevel?'Начало и граница':'Граница');
  $('content').hidden=false;
  timeline();plot();
}
for(const [k,label] of frames){
  const button=el('button',''),top=el('div','','frRow'),bottom=el('div','','frRow');
  button.id='f'+k;
  const dir=el('span',''),guard=el('span','');dir.id='d'+k;guard.id='g'+k;
  top.append(el('b',label),dir);bottom.append(el('span','Граница'),guard);
  button.append(top,bottom);$('frames').append(button);
  button.onclick=()=>{n=k;point=null;expanded=false;render()};
}
$('expand').onclick=()=>{expanded=!expanded;timeline()};
for(const [id,len] of [['week',672],['day',96]])$(id).onclick=()=>{count=len;point=null;plot()};
const canvas=$('chart'),ctx=canvas.getContext('2d');
const width=()=>canvas.clientWidth<480?63:76;
function plot(){
  if(!data||!canvas.clientWidth)return;
  $('day').setAttribute('aria-pressed',String(count===96));
  $('week').setAttribute('aria-pressed',String(count===672));
  const W=canvas.clientWidth,H=canvas.clientHeight,scale=Math.min(3,window.devicePixelRatio||1);
  canvas.width=W*scale;canvas.height=H*scale;ctx.scale(scale,scale);
  const x0=2,x1=W-width()-3,y0=20,y1=H-29;
  const vals=data.prices.slice(-count),end=data.asOf,start=end-(count-1)*Q;
  const {confirmed:r,live,move_id}=data.frames[n];
  const lines=live?[[r.anchor,move_id,'#62d0db',[2,4]],[r.guard,r.guard_known,'#ffcc77',[6,4]]]:[];
  if(live&&r.anchor===r.guard)lines.shift();
  const low=Math.min(...vals,...lines.map(x=>x[0])),high=Math.max(...vals,...lines.map(x=>x[0]));
  const span=Math.max(high-low,10),y=v=>y1-(y1-y0)*(.055+.89*(v-low)/span);
  const x=i=>x0+(x1-x0)*i/(count-1);
  function stroke(a,b,c,d,ink,dash=[]){
    ctx.strokeStyle=ink;ctx.lineWidth=1;ctx.beginPath();ctx.setLineDash(dash);ctx.moveTo(a,b);ctx.lineTo(c,d);ctx.stroke();ctx.setLineDash([]);
  }
  function dot(a,b,color,sz=3){
    ctx.fillStyle=color;ctx.beginPath();ctx.arc(a,b,sz,0,Math.PI*2);ctx.fill();
  }
  ctx.font='11px Arial';ctx.textBaseline='middle';
  const tags=[];
  for(const [v,t,ink,dash] of lines.slice().reverse()){
    const yy=y(v),xx=x(Math.max(0,(t-start)/Q));
    stroke(xx,yy,x1,yy,ink,dash);if(t>=start)dot(xx,yy,ink);
    if(tags.every(u=>Math.abs(yy-u)>15)){
      ctx.fillStyle=ink;ctx.textAlign='right';ctx.fillText(price(v),W-1,yy);tags.push(yy);
    }
  }
  for(let i=0;i<5;i++){
    const v=low+span*i/4,yy=y(v);
    stroke(x0,yy,x1,yy,'#2a384c77');
    if(tags.every(u=>Math.abs(yy-u)>16)){
      ctx.textAlign='right';ctx.fillStyle='#98abc5';ctx.fillText(price(v),W-1,yy);
    }
  }
  const step=Math.ceil((end-start)/Q/Math.max(2,Math.min(7,Math.floor((x1-x0)/78))));
  const inc=count===672?(step<=96?96:step<=192?192:288):(step<=16?16:step<=24?24:48);
  for(let t=Math.ceil(start/(inc*Q))*inc*Q;t<end;t+=inc*Q){
    const xx=x((t-start)/Q);
    ctx.textAlign='center';ctx.fillStyle='#99acc5';ctx.fillText(count===96?time(t,false):time(t).slice(0,5),Math.max(18,xx),H-10);
  }
  const path=new Path2D();
  vals.forEach((v,i)=>i?path.lineTo(x(i),y(v)):path.moveTo(x(i),y(v)));
  const fill=ctx.createLinearGradient(0,y0,0,y1);
  fill.addColorStop(0,'#9086ff40');fill.addColorStop(1,'#9086ff00');
  ctx.lineWidth=1.7;ctx.lineJoin='round';ctx.strokeStyle='#b1abff';ctx.stroke(path);
  path.lineTo(x1,y1);path.lineTo(x0,y1);path.closePath();ctx.fillStyle=fill;ctx.fill(path);
  dot(x1,y(vals.at(-1)),'#c7c1ff',3.3);
  if(point!==null){
    const yy=y(vals[point]),xx=x(point);
    stroke(xx,y0,xx,y1,'#a9bece',[3,3]);dot(xx,yy,'#fff',4);
    text('cursor',time(start+point*Q)+' UTC · '+price(vals[point])+' USDT');
  }else text('cursor',live?'Закрытия 15 мин · линии показаны с момента подтверждения уровней.':'Закрытия 15 мин · подтверждённых уровней пока нет.');
}
canvas.onpointermove=e=>{const p=e.clientX-canvas.getBoundingClientRect().left-2;
  point=Math.max(0,Math.min(count-1,Math.round((count-1)*p/(canvas.clientWidth-width()-5))));plot()};
canvas.onpointerleave=canvas.onblur=()=>{point=null;plot()};
canvas.onkeydown=e=>{
  if(!['ArrowLeft','ArrowRight','Escape'].includes(e.key))return;
  e.preventDefault();point=e.key==='Escape'?null:Math.min(count-1,Math.max(0,(point??count-1)+(e.key==='ArrowRight'?1:-1)));plot();
};
new ResizeObserver(plot).observe(canvas);
function freshness(){
  const late=data&&Math.floor((Date.now()+offset)/Q)*Q>data.asOf;
  const waiting=late&&Date.now()+offset-data.asOf<Q+120000;
  text('status',failed?'Сбой обновления':waiting?'Ждём закрытую свечу':late?'Данные задерживаются':data?'Обновлено':'Загрузка…',failed||late?'warn':'ok');
  $('notice').hidden=!failed&&(!late||waiting);
  text('notice',data?'Показан последний доступный снимок за '+time(data.asOf)+' UTC. Проверяем обновление.':'Не удалось получить данные. Повторим запрос автоматически.');
}
async function refresh(){
  if(busy)return;
  busy=true;$('reload').disabled=true;
  try{
    const response=await fetch('/api/market',{cache:'no-cache',signal:AbortSignal.timeout(15000)});
    if(!response.ok)throw Error();
    const next=await response.json();
    if(!next.frames||next.symbol!=='ETHUSDT'||next.asOf<(data?.asOf||0))throw Error();
    const stamp=Date.parse(response.headers.get('Date'));
    const origin=Number(next.servedAt)||stamp;
    const age=1000*Number(response.headers.get('Age')||0);
    offset=Number.isFinite(stamp)?Math.max(stamp,origin+age)-Date.now():0;
    data=next;failed=false;render();
  }catch{failed=true}
  finally{busy=false;$('reload').disabled=false;freshness()}
}
$('reload').onclick=refresh;
document.addEventListener('visibilitychange',()=>{if(!document.hidden){freshness();refresh()}});
setInterval(()=>{if(document.hidden)return;freshness();if(failed||!data||Date.now()+offset>=data.asOf+Q)refresh()},30000);
refresh();
})();
