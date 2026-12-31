// SPDX-License-Identifier: MPL-2.0
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const t=Date.UTC(2025,9,10,8), M=60000, Q=15*M;
function fixture(renew=false){
  const nodes={},pending=[],vault=new Map(),timers=new Map();
  let time=t+45*M+1000,serial=0;
  const element=()=>({dataset:{},style:{},hidden:true,textContent:'',children:[],
    parentElement:{classList:{toggle(){}}},append(n){this.children.push(n)},
    replaceChildren(){this.children=[];this.textContent=''},setAttribute(k,v){this[k]=v}});
  const get=id=>nodes[id]??(nodes[id]=element());
  const ctx=vm.createContext({document:{hidden:false,addEventListener(){},documentElement:{hasAttribute:()=>true},createElement:element,
      getElementById:id=>get(id.slice(2))},URLSearchParams,AbortController,
    Date:class extends Date {static now(){return time}},
    clearTimeout:key=>timers.delete(key),setTimeout:(fn,delay)=>{timers.set(++serial,{fn,delay});return serial},
    sessionStorage:{getItem:k=>vault.get(k)??null,setItem:(k,v)=>vault.set(k,v)},
    fetch:(url,opts)=>new Promise(resolve=>pending.push({url,opts,resolve}))});
  for(const name of ['entry-check',...['engine','retest08','minute09','opportunity10','after11','site/observe','site/bridge08']
    .map(x=>'entry-observe/'+x),'entry-repeat-history','entry-facts',...(renew?['entry-plan','entry-renew']:[]),'entry-check-ui']){
    vm.runInContext(fs.readFileSync(__dirname+'/'+name+'.js','utf8'),ctx);
  }
  ctx.EntryFactsView={render:(el,v,p,f)=>{el.textContent=JSON.stringify({v,n:f.bars.length,opening:f.open})}};
  const ui=ctx.createEntryCheck();
  const update=(n=45,live=false)=>ui.update({start:t,d:1,current:live,at:live?time:t+n*M,closed:!live},'ETHUSDT','1h','All');
  const flag=(id,on=true)=>{get(id).checked=on;get(id).onchange()};
  const reply=async(raw,index=pending.length-1,ok=true)=>{
    pending[index].resolve({ok,json:async()=>raw});await new Promise(fn=>setImmediate(fn));
  };
  return {get,ui,update,flag,reply,pending,vault,timers,now:x=>{time=x},view:()=>JSON.parse(get('MinuteFacts').textContent)};
}
function source(n=45,touch=null,live=false){
  const at=t+n*M,served=at+1000,bars=Array.from({length:n},(_,i)=>
    [200000,i===touch?202100:200000,200000,200000]);
  const raw={symbol:'ETHUSDT',market:'USD-M',interval:'1m',t,at,served,asOf:live?served:at,bars,
    timestamps:bars.map((_,i)=>t+i*M),open:n===420?null:200000};
  const b=Array.from({length:Math.min(Math.floor(n/15)+1,25)},(_,i)=>({t:t+i*Q,o:2000,
    h:touch!==null&&Math.floor(touch/15)===i?2021:2000,l:2000,c:2000}));
  return {raw,main:{symbol:raw.symbol,tick:.01,price:2000,b,at:live?served:at}};
}
async function initialize(f,n,touch=null,live=false){
  const x=source(n,touch,live);
  if(!live)f.now(t+999*M);
  f.update(n,live);f.get('Toggle').onclick();await f.reply(x.main);
  assert.equal(f.pending.length,1);assert.equal(f.get('Data').hidden,false);
  return x;
}
test('08 is local, minute mode is explicit, a delayed 1m response cannot replace the selected 15m view',async()=>{
  const f=fixture(),x=await initialize(f,45);
  f.flag('Repeat08');assert.equal(f.pending.length,1);
  f.flag('Minute13');assert.equal(f.get('Repeat08').checked,false);
  assert.match(f.pending[1].url,/minutes=1/);
  f.get('Trail').children[0].onclick();
  assert.ok(f.pending[1].opts.signal.aborted);
  assert.match(f.pending[2].url,new RegExp('at='+(t+15*M)));
  await f.reply(source(15).raw);await f.reply(x.raw,1);
  assert.equal(f.view().n,15);
  f.flag('Repeat08');assert.ok(f.get('MinuteBody').hidden);
  assert.equal(f.get('MinuteFacts').textContent,'');assert.equal(f.vault.size,0);
  f.ui.pause();assert.equal(f.get('Line08').textContent,'');
});
test('a 1m inconsistency is isolated, retry recovers and rewind sees only the opening',async()=>{
  const f=fixture(),x=await initialize(f,45);
  f.flag('Minute13');
  const bad=structuredClone(x.raw);bad.bars[5][1]++;
  await f.reply(bad);
  assert.equal(f.get('MinuteFacts').textContent,'');assert.ok(!f.get('MinuteRetry').hidden);
  assert.ok(!f.get('Data').hidden);
  f.get('MinuteRetry').onclick();await f.reply(x.raw);
  assert.equal(f.view().v.status,'snapshot');assert.equal(f.view().v.minute,45);
  f.get('PrevMinute').onclick();assert.equal(f.view().n,44);
  f.get('MinuteCursor').value='14';f.get('MinuteCursor').oninput();assert.equal(f.view().n,15);
  f.get('NextMinute').onclick();assert.equal(f.view().n,16);
  assert.equal(f.pending.length,3);assert.equal(f.vault.size,0);
});
test('a historical TP cannot reopen: separate full hour, first return, six openings and strict rewind',async()=>{
  const f=fixture(),x=await initialize(f,30,10);
  f.flag('Minute13');await f.reply(x.raw);
  assert.equal(f.view().v.locked.finalAt,11);
  assert.equal(f.view().v.hold13.opensSeen,6);
  assert.equal(f.get('MinuteHour').hidden,false);
  f.get('MinuteHour').onclick();assert.match(f.pending.at(-1).url,new RegExp('at='+(t+71*M)));
  await f.reply(source(71,10).raw);
  assert.equal(f.view().v.after.done,true);
  f.get('MinuteCursor').value=0;f.get('MinuteCursor').oninput();
  assert.equal(f.view().n,11);assert.equal(f.view().v.hold13.complete,false);
  assert.equal(f.view().v.hold13.low,null);assert.equal(f.view().v.hold13.opensSeen,1);
  assert.equal(f.view().v.status,'ended');assert.equal(f.view().v.price,undefined);
  f.get('MinuteHour').onclick();await f.reply(x.raw);
  assert.equal(f.view().n,30);assert.equal(f.vault.size,0);
});
test('a live touch immediately removes opening facts, then locks on the next closed minute',async()=>{
  const f=fixture(),x=await initialize(f,45,null,true);
  f.flag('Minute13');await f.reply(x.raw);
  assert.equal(f.view().v.status,'snapshot');
  f.now(t+45*M+12500);f.update(45,true);
  const intra=source(45,45,true);intra.main.at=t+45*M+12500;
  await f.reply(intra.main);
  assert.equal(f.get('MinuteFacts').textContent,'');
  await f.reply(intra.raw);
  assert.equal(f.view().v.reason,'awaiting_bar');assert.equal(f.view().v.price,undefined);
  f.now(t+46*M+1000);
  const next=source(46,45,true);f.update(46,true);
  await f.reply(next.main);await f.reply(next.raw);
  assert.equal(f.view().v.locked.final,'tp');assert.equal(f.view().v.after.age,0);
  assert.equal(f.vault.size,1);
  f.ui.pause();assert.equal(f.timers.size,0);
  f.update(46,true);await f.reply(source(46,null,true).main);await f.reply(source(46,null,true).raw);
  assert.equal(f.get('MinuteFacts').textContent,'');assert.ok(!f.get('MinuteRetry').hidden);
});
test('on a closed 6h plan +420 ends observation, with no opening read beyond the final minute',async()=>{
  const f=fixture(),x=await initialize(f,360);
  f.flag('Minute13');await f.reply(x.raw);
  assert.equal(f.view().v.locked.final,'time');
  f.get('MinuteHour').onclick();await f.reply(source(420).raw);
  assert.equal(f.view().v.after.age,60);assert.equal(f.view().v.hold13,undefined);
  assert.equal(f.view().opening,null);
});
function latest(n,price=200000){
  const at=t+n*M,served=at+1000,bars=Array.from({length:n-360},()=>[200000,200000,200000,200000]);
  return {symbol:'ETHUSDT',market:'USD-M',interval:'1m',t:t+360*M,at,served,asOf:served,
    quoteAt:served,active:[200000,Math.max(price,200000),Math.min(price,200000),price],open:200000,
    bars,timestamps:bars.map((_,i)=>t+(360+i)*M)};
}
async function ended(){
  const f=fixture(true);
  f.now(t+390*M+1000);
  f.update(390,true);f.get('Toggle').onclick();
  await f.reply(source(360,30).main);
  assert.match(f.pending.at(-1).url,/minutes=1&at=/);
  await f.reply(source(360,30).raw);
  assert.match(f.pending.at(-1).url,/latest=1/);
  await f.reply(latest(390,199600));
  assert.equal(f.get('RenewNumbers').hidden,false);
  return f;
}
test('A continuing 1H signal shows a fresh quote, both observation switches still explain the original plan',async()=>{
  const f=await ended();
  const first=f.get('State').textContent;
  assert.match(first,/цель достигнута/);
  assert.match(f.get('RenewPrice').textContent,/996,00/);
  f.flag('Repeat08');
  assert.match(f.get('Line08').textContent,/возврата в центр/);
  f.flag('Minute13');assert.equal(f.get('Line08').hidden,true);
  await f.reply(source(390,30,true).raw);
  assert.equal(f.get('MinuteNav').hidden,false);
  assert.match(f.get('MinuteStatus').textContent,/История.*итог часа/);
  f.get('PrevMinute').onclick();assert.equal(f.view().v.after.age,59);
  assert.equal(f.get('RenewNumbers').hidden,false);
  assert.equal(f.get('State').textContent,first);
  f.ui.pause();assert.equal(f.timers.size,0);
});
test('Resume after pause, replay or a hidden card, abort a late response and reject revised minutes',async()=>{
  const f=await ended();
  f.get('RenewPause').onclick();assert.ok(f.get('RenewNumbers').hidden);
  const tick=()=>new Promise(fn=>setImmediate(fn));
  f.get('RenewPause').onclick();await tick();assert.match(f.pending.at(-1).url,/latest=1/);
  const old=f.pending.length-1;
  f.get('Trail').children[0].onclick();
  assert.ok(f.get('Renew').hidden);
  assert.ok(f.pending[old].opts.signal.aborted);
  f.get('Latest').onclick();
  assert.match(f.pending.at(-1).url,/minutes=1&at=/);
  await f.reply(source(360,30).raw);await f.reply(latest(390,199700));
  await f.reply(latest(390,199800),old);
  assert.match(f.get('RenewPrice').textContent,/997,00/);
  assert.equal(f.get('RenewNumbers').hidden,false);
  f.get('RenewPause').onclick();f.get('RenewPause').onclick();
  await tick();const bad=latest(390,199700);bad.bars[5][1]++;
  await f.reply(bad);
  assert.ok(f.get('RenewNumbers').hidden);
  assert.equal(f.get('RenewRetry').hidden,false);
  f.get('RenewRetry').onclick();await tick();await f.reply(latest(390,199700));
  assert.equal(f.get('RenewNumbers').hidden,false);
  f.get('Toggle').onclick();assert.equal(f.timers.size,0);
  f.get('Toggle').onclick();await f.reply(source(360,30).main);
  await f.reply(source(360,30).raw);await f.reply(latest(390));
  assert.equal(f.get('RenewNumbers').hidden,false);
  f.ui.pause();assert.equal(f.timers.size,0);
});
