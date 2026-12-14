// SPDX-License-Identifier: MPL-2.0
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const lab=require('./lab-model.js');
const {minute,step,horizon}=lab;
const t=Date.UTC(2026,1,1);
const bars=Array.from({length:3000},(_,i)=>{
  const price=j=>190000+((j*351+Math.floor(j/23)*511)%1300)+j;
  const o=price(i),c=price(i+1);
  return {t:t+(i-1441)*minute,o,h:Math.max(o,c)+77,l:Math.min(o,c)-103,c};
});
test('lab F keeps six outcomes, both directions, outward cent rounding and 24 valid ages',()=>{
  const counts=[[234,234,404,398,2,0],[248,250,384,386,2,2],[255,251,383,379,2,2]];
  for(const [index,[age,d]] of [[0,1],[30,-1],[345,1]].entries()){
    const x=lab.predict(bars,t,d,t+age*minute);
    assert.deepEqual(x.p.map(p=>Math.round(p*1272)),counts[index]);
    assert.ok(Math.abs(x.first+x.opposite+x.neither+x.unknown-1)<1e-12);
    assert.equal(x.goal,x.ref+d*Math.ceil(x.ref/100));
    assert.equal(x.stop,x.ref-d*Math.ceil(x.ref/100));
  }
  for(const age of [-15,1,360])assert.throws(()=>lab.predict(bars,t,1,t+age*minute));
});
test('lab ignores current high, low, close and all future data',()=>{
  for(let n=0;n<360;n+=15){
    const sample=bars.slice(0,1441+n);
    sample.push({t:t+n*minute,o:bars[1441+n].o});
    assert.deepEqual(lab.predict(sample,t,1,t+n*minute),lab.predict(bars,t,1,t+n*minute));
  }
});
test('lab rejects malformed or discontinuous minute data and waits for full six hours',()=>{
  const b=[[t,12,13,11,12],[t+minute,12,14,10,12]];
  assert.throws(()=>lab.parse(b,t,t+2*minute));
  assert.throws(()=>lab.parse([b[0],b[0]],t,t+minute));
  assert.throws(()=>lab.parse([[t,12,11,10,12]],t,t));
  assert.throws(()=>lab.parse([[t,12,13,11,null]],t,t));
  assert.equal(lab.parse(b,t,t+minute)[0].h,1300);
  const x={t,ref:10000,d:-1,goal:9900,stop:10100};
  const v=Array.from({length:360},(_,i)=>({t:t+i*minute,o:10000,h:10050,l:9950}));
  assert.equal(lab.resolve(v,x,t+horizon-1),null);
  const check=()=>lab.resolve(v,x,t+horizon).outcome;
  assert.equal(check(),'neither');
  v[10].l=9900;assert.equal(check(),'goal');
  v[10].h=10100;assert.equal(check(),'unknown');
  v[10].o=10100;assert.equal(check(),'stop');
  v[10].o=9900;assert.equal(check(),'goal');
});
test('lab is isolated, debounces refresh, keeps replay out of journal and resolves once',async()=>{
  const nodes={},store={},req=[];
  const element=()=>({dataset:{},children:[],style:{},setAttribute(){},append(a){this.children.push(a)},
    replaceChildren(){this.children=[]},focus(){}});
  for(const [,id] of fs.readFileSync(__dirname+'/lab.html','utf8').matchAll(/ id="([^"]+)"/g))nodes[id]=element();
  nodes.labToggle=element();nodes.labPanel.hidden=true;
  nodes.labBar.children=Array.from({length:4},element);
  const now=t+2*step+15000;
  const m={updated:now,live:true,b:[{t,o:bars[1441].o/100}],rows:[{entry:-1}]};
  const eth={group:'All',model:{'1h':m},errors:{}};
  const env={document:{createElement:element},RiskLab:lab,$:id=>nodes[id],eth,market:eth,tf:'1h',hosts:[''],URLSearchParams,AbortSignal,AbortController,
    Date:{now:()=>m.updated},fmt:String,signed:String,when:String,side:String,
    localStorage:{getItem:k=>store[k],setItem:(k,v)=>store[k]=v},
    fetch:async url=>{
      req.push(url);
      const q=new URL(url,'https://test.invalid').searchParams;
      const rows=bars.filter(x=>x.t<=+q.get('endTime')).slice(-Number(q.get('limit')));
      return {ok:true,json:async()=>rows.map(r=>[r.t,r.o/100,r.h/100,r.l/100,r.c/100])};
    }};
  const labUI=vm.runInNewContext(fs.readFileSync(__dirname+'/lab-ui.js','utf8')+'\ncreateRiskPanel()',env);
  const tick=()=>new Promise(setImmediate);
  const records=()=>JSON.parse(Object.values(store)[0]);
  labUI.update();assert.equal(req.length,0);
  nodes.labToggle.onclick();labUI.update();await tick();
  assert.equal(req.length,2);
  assert.equal(nodes.labResult.hidden,false);
  assert.equal(records().length,1);
  assert.equal(records()[0].t,t+2*step);
  nodes.labRange.value=0;nodes.labRange.oninput();labUI.update();
  assert.equal(records().length,1);
  nodes.labFollow.onclick();
  m.updated+=step;labUI.update();await tick();
  assert.equal(records().length,2);
  assert.equal(req.length,3);
  assert.match(req.at(-1),/limit=16/);
  m.updated+=horizon;labUI.update();await tick();
  nodes.labJournal.open=true;nodes.labJournal.ontoggle();await tick();
  assert.equal(records().length,2);
  assert.ok(records().every(r=>r.outcome));
  env.market={};labUI.update();assert.equal(nodes.labPanel.hidden,true);
  assert.deepEqual(m.rows,[{entry:-1}]);
});
