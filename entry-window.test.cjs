// SPDX-License-Identifier: MPL-2.0
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const t=Date.UTC(2026,1,1,8),M=60000;
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const row=(x=200000)=>[x,x,x,x];
function fixture(){
  const nodes={},pending=[],timers=new Map(),events={};
  let now=t+2*M+3000;
  const element=()=>({dataset:{},hidden:true,textContent:'',style:{setProperty(){}},
    parentElement:{classList:{toggle(){}}},append(){},setAttribute(k,v){this[k]=v},replaceChildren(...a){this.children=a}});
  const get=id=>nodes[id]??(nodes[id]=element());
  const doc={hidden:false,addEventListener(k,f){events[k]=f},createElement:element,
    getElementById:id=>get(id.slice(2)),documentElement:{hasAttribute:()=>true}};
  const ctx=vm.createContext({document:doc,URLSearchParams,AbortController,DOMException,
    Date:class extends Date {static now(){return now}},
    clearTimeout:f=>timers.delete(f),setTimeout:(f,ms)=>{timers.set(f,ms);return f},
    fetch:(url,{signal})=>new Promise(resolve=>pending.push({q:new URL(url,'https://test').searchParams,signal,resolve}))});
  for(const name of ['plan','check','series','profile','window','check-ui'])
    vm.runInContext(fs.readFileSync(__dirname+'/entry-'+name+'.js','utf8'),ctx);
  const ui=vm.runInContext('createEntryCheck()',ctx);
  const update=(tf='15m',extra={},symbol='ETHUSDT',group='All')=>
    ui.update({start:t,d:1,current:true,at:now,closed:false,...extra},symbol,tf,group);
  const press=id=>get(id).onclick();
  async function send(i,bars=[row(),row()],active=row(),ok=true){
    const req=pending[i],at=t+bars.length*M;
    const raw={symbol:'ETHUSDT',market:'USD-M',interval:'1m',t,at,served:now,open:active[0],
      bars,timestamps:bars.map((_,k)=>t+k*M),asOf:at};
    if(req.q.has('latest'))Object.assign(raw,{asOf:now,quoteAt:now,active});
    req.resolve({ok,json:async()=>raw});await tick();
  }
  function fire(ms){
    const task=[...timers].find(([,delay])=>ms===delay);
    assert(task,'missing timer '+ms);timers.delete(task[0]);task[0]();
  }
  return {pending,get,update,press,send,fire,ui,doc,events,setTime:v=>now=v};
}
test('each interval opts in separately. Late jobs cannot cross controls, sides, signals or symbols',async()=>{
  const {pending:p,get,update,press,send,ui}=fixture();
  update('1h');await tick();assert.equal(p.length,0);press('Toggle');await tick();assert(!p[0].q.has('minutes'));
  update();await tick();assert(p[0].signal.aborted);assert(get('Body').hidden);
  press('Toggle');await tick();assert.equal(p[1].q.get('minutes'),'1');
  update('4h');await tick();assert(p[1].signal.aborted);assert(get('Body').hidden);
  press('Toggle');await tick();update('1h');await tick();assert(p[2].signal.aborted);assert(!p[3].q.has('minutes'));
  press('Minute');await tick();assert(p[3].signal.aborted);
  await send(2);assert(get('Read').hidden);
  await send(4);assert(!get('Read').hidden);assert.match(get('Profile').textContent,/6 ч/);
  press('Standard');await tick();assert(get('Window').hidden);assert(!p[5].q.has('minutes'));
  update();await tick();update('15m',{d:-1});await tick();assert(p[6].signal.aborted);
  update('15m',{start:t-15*M,d:-1});await tick();assert(p[7].signal.aborted);
  update('15m',{},'BTCUSDT');await tick();assert(p[8].signal.aborted);assert(get('Check').hidden);
  update('15m',{},'ETHUSDT','MAs');await tick();update('1d');await tick();update('15m',{stale:true});await tick();
  assert.equal(p.length,9);ui.pause();
});
test('automatic snapshot compares both directions and resets on a new plan without rewriting the first',async()=>{
  const {get,update,press,send,fire,setTime,pending}=fixture();
  update();await tick();press('Toggle');await tick();update();await tick();assert.equal(pending.length,1);
  await send(0);assert.match(get('Headline').textContent,/Ниже/);
  setTime(t+2*M+18000);fire(15000);await tick();
  await send(1,undefined,[200000,200000,199500,199500]);
  assert.match(get('Delta').textContent,/вошла/);press('Remember');
  setTime(t+2*M+33000);fire(15000);await tick();
  await send(2,undefined,[200000,200000,199500,200000]);
  assert.match(get('Delta').textContent,/вышла/);
  setTime(t+2*M+48000);fire(15000);await tick();
  const hit=[200000,201000,199500,200000];
  await send(3,undefined,hit);assert(get('Money').hidden);assert.match(get('Reason').textContent,/следующей/);
  setTime(t+3*M);fire(12000);await tick();
  await send(4,[row(),row(),hit],row(200400));
  assert(get('Read').hidden);assert.match(get('Waiting').textContent,/подтверждения/);
  update();await tick();await send(5,[row(),row(),hit],row(200400));
  assert.match(get('Original').textContent,/цель достигнута/);assert.match(get('Cycle').textContent,/№2/);
  assert.match(get('Delta').textContent,/0,00%/);assert(!get('Money').hidden);
});
test('quote deadline, hidden tab, stale Spot and errors remove the actionable view. Retry is isolated',async()=>{
  const {get,update,press,send,fire,setTime,events,doc,pending:p}=fixture();
  update('4h');await tick();press('Toggle');await tick();await send(0);assert(!get('Read').hidden);
  setTime(t+3*M);fire(57000);await tick();assert(get('Read').hidden);
  await send(1,undefined,undefined,false);assert(!get('Try').hidden);
  press('Try');await tick();await send(2,[row(),row(),row()]);assert(!get('Read').hidden);
  doc.hidden=true;events.visibilitychange();await tick();assert(get('Read').hidden);
  doc.hidden=false;events.visibilitychange();await tick();assert.equal(p.length,4);
  setTime(t+4*M);update('4h',{at:t+2*M});await tick();assert(p[3].signal.aborted);assert(get('Read').hidden);
  update('4h');await tick();assert.equal(p.length,5);press('Toggle');await tick();assert(p[4].signal.aborted);
});
test('closed signals use only the selected open. Full first plan is explicit and never renews',async()=>{
  const {update,get,press,send,fire,pending:p,setTime}=fixture();
  setTime(t+100*M);
  update('15m',{closed:true,current:false,at:t+2*M});await tick();press('Toggle');await tick();
  assert.equal(+p[0].q.get('at'),t+2*M);await send(0);
  assert(get('Compare').hidden);assert(!get('Whole').hidden);
  press('Whole');fire(150);await tick();assert.equal(+p[1].q.get('at'),t+90*M);
  await send(1,[[200000,201000,200000,201000],...Array.from({length:89},()=>row())]);
  assert(get('Money').hidden);assert.match(get('Headline').textContent,/цель достигнута/);
  assert(get('Past').hidden);assert.match(get('Clock').textContent,/архив/);
  press('Whole');fire(150);await tick();assert.equal(+p[2].q.get('at'),t+2*M);
});
test('a historical cursor before the exit reconstructs the same renewal as the live view',async()=>{
  const {update,get,press,send,setTime}=fixture();
  const bars=[row(),[200000,201000,200000,201000]];
  update();press('Toggle');await tick();await send(0,bars,row(200400));
  const live=get('Cycle').textContent;assert.match(live,/№2/);
  setTime(t+100*M);update('15m',{closed:true,current:false,at:t+2*M});
  await tick();await send(1,bars,row(200400));
  assert.equal(get('Cycle').textContent,live);assert(!get('Read').hidden);
  assert(get('Compare').hidden);assert.match(get('Origin').textContent,/архив/);
});
test('all controller elements exist exactly once in the shared template',()=>{
  const read=name=>fs.readFileSync(__dirname+'/'+name,'utf8');
  const html=read('entry-check.html')+read('entry-window.html');
  for(const m of read('entry-window.js').matchAll(/(?:text|hide|get|on)\('([A-Z]\w+)'/g)){
    assert.equal(html.split('id="ea'+m[1]+'"').length,2,m[1]);
  }
});
test('a change of two cents in either direction is distinct from a flat quote',async()=>{
  const {get,update,press,send,fire,setTime}=fixture();
  update();press('Toggle');await tick();await send(0);
  assert.match(get('Delta').textContent,/· 0,00%/);
  setTime(t+2*M+18000);fire(15000);await tick();
  await send(1,undefined,[200000,200000,199998,199998]);
  assert.match(get('Delta').textContent,/-0,001%/);
  setTime(t+2*M+33000);fire(15000);await tick();
  await send(2,undefined,[200000,200002,199998,200002]);
  assert.match(get('Delta').textContent,/\+0,001%/);
});
