// SPDX-License-Identifier: MPL-2.0
const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const {intervals,analyze}=require('./core.js');
const {compare}=require('./entry-stats.js');
const now=1740000000000, settled=()=>new Promise(setImmediate);

function viewer({local=false,waitForBTC=Promise.resolve(),cache={}}={}){
  const nodes={},events={},requests=[];
  const element=()=>({
    clientWidth:360,clientHeight:400,style:{},setAttribute(){},
    addEventListener(k,f){events[k]=f},append(x){nodes[x.id]=x},
    getContext:()=>new Proxy({}, {get:()=>()=>{}})
  });
  const html=fs.readFileSync(__dirname+'/ETHUSDT.html','utf8');
  for(const [,id] of html.matchAll(/ id="([^"]+)"/g))nodes[id]=element();
  const location={origin:local?'http://127.0.0.1:8765':'null'};
  const context=vm.createContext({
    document:{...element(),createElement:element,getElementById:id=>nodes[id]},
    window:element(),location,innerWidth:375,devicePixelRatio:1,
    setTimeout(){},clearTimeout(){},setInterval(){},URLSearchParams,AbortController,AbortSignal,
    localStorage:{setItem(k,v){cache[k]=v},getItem:k=>cache[k]||null},
    async fetch(url){
      const {pathname,searchParams:p}=new URL(url,'http://localhost');
      const symbol=p.get('symbol'),endpoint=pathname.split('/').pop();
      requests.push([endpoint,symbol]);
      const reply=data=>({ok:true,json:async()=>data});
      if(endpoint==='monitor')return reply(null);
      if(endpoint==='time')return reply({serverTime:now});
      const tickSize=symbol==='BTCUSDT'?'.25':'.01';
      if(endpoint==='exchangeInfo')return reply({symbols:[{symbol,filters:[{filterType:'PRICE_FILTER',tickSize}]}]});
      if(endpoint!=='klines')throw Error(endpoint);
      if(symbol==='BTCUSDT')await waitForBTC;
      const step=intervals[p.get('interval')],end=Number(p.get('endTime')),n=Math.min(400,Number(p.get('limit')));
      return reply(Array.from({length:n},(_,i)=>{
        const t=end-end%step-(n-1-i)*step;
        const price=symbol==='BTCUSDT'?70000+Math.round(2000*Math.sin((n-1-i)/8))/4:2000;
        return [t,price,price+1,price-1,price,5,t+step-1];
      }));
    }
  });
  const run=s=>vm.runInContext(s,context);
  for(const [,s] of html.matchAll(/<script>([\s\S]*?)<\/script>/g))run(s);
  function select(symbol){nodes.pair.value=symbol;nodes.pair.onchange()}
  return {nodes,events,location,requests,run,select,cache};
}

test('BTC shows the same strategy on its own candles without contacting the monitor; links restore ETH',async()=>{
  const {nodes,events,location,requests,run,select,cache}=viewer({local:true});
  await settled();
  assert.equal(nodes.pair.value,'ETHUSDT');
  assert.ok(!requests.some(([,s])=>s==='BTCUSDT'));
  nodes.types.onclick();
  const ethSize=run('eth.state[tf].size');
  requests.length=0;
  select('BTCUSDT');
  await settled();
  assert.deepEqual(requests,[['exchangeInfo','BTCUSDT'],['time',null],...Object.keys(intervals).map(()=>['klines','BTCUSDT'])]);
  assert.equal(nodes.viewer.className,'bitcoin');
  assert.equal(run('eth.tick'),.01);
  assert.equal(run('btc.tick'),.25);
  for(const tf of Object.keys(intervals)){
    nodes[tf].onclick();
    const m=run('market.model[tf]');
    assert.equal(m.b.at(-1).c,70000);
    const expected=analyze(structuredClone(run('btc.series[tf]')),'All',.25);
    assert.ok(m.trades.length);
    assert.deepEqual(structuredClone(m.rows),expected.rows);
    assert.deepEqual(structuredClone(m.trades),expected.trades);
    assert.deepEqual(structuredClone(run('comparison.stats')),compare(expected).stats);
    assert.ok(Number.isNaN(m.rows.at(-1).signal));
    assert.equal(JSON.parse(cache['eth3_'+tf]).b.at(-1).c,2000);
    assert.equal(JSON.parse(cache['eth3_btc_'+tf]).b.at(-1).c,70000);
    nodes.more.onclick();
  }
  assert.equal(run('eth.state["15m"].size'),ethSize);
  nodes.group.value='Oscillators';nodes.group.onchange();
  assert.equal(run('eth.group'),'All');
  assert.equal(run('btc.model[tf].rows.at(-2).signal'),run('btc.model[tf].scores.at(-1).Oscillators'));
  const t=now-now%intervals['1h'];
  location.hash='#tf=1h&group=MAs&kind=bar&t='+t;
  events.hashchange();
  await settled();
  assert.equal(nodes.pair.value,'ETHUSDT');
  assert.equal(nodes.group.value,'MAs');
  assert.equal(run('btc.group'),'Oscillators');
  assert.equal(run('tf'),'1h');
  assert.equal(nodes.signalBox.hidden,false);
  assert.ok(run('comparison'));
  assert.equal(run('market.model[tf].b.at(-1).c'),2000);
  const reopened=viewer({cache});
  assert.equal(reopened.nodes.pair.value,'ETHUSDT');
  reopened.select('BTCUSDT');
  assert.equal(reopened.nodes.group.value,'Oscillators');
  assert.equal(reopened.run('market.tick'),.25);
  assert.equal(reopened.run('market.model[tf].b.at(-1).c'),70000);
  await settled();
});

test('late BTC responses cannot replace the active ETH chart or inherit its rating group',async()=>{
  let release;
  const {nodes,select,run}=viewer({waitForBTC:new Promise(resolve=>{release=resolve})});
  select('BTCUSDT');
  await settled();
  assert.equal(run('btc.loading'),true);
  select('ETHUSDT');
  await settled();
  nodes.group.value='MAs';nodes.group.onchange();
  const price=nodes.price.textContent;
  release();
  await settled();
  assert.equal(nodes.price.textContent,price);
  assert.equal(run('market.model[tf].b.at(-1).c'),2000);
  assert.equal(run('btc.model[tf].b.at(-1).c'),70000);
  assert.equal(run('btc.model[tf].rows.at(-2).signal'),run('btc.model[tf].scores.at(-1).All'));
  assert.equal(nodes.refresh.disabled,false);
});

test('restoring form fields without change events cannot mislabel chart signals',async()=>{
  const {events,nodes,select,run}=viewer();
  await settled();
  nodes.pair.value='BTCUSDT';
  nodes.group.value='MAs';
  events.pageshow();
  assert.equal(nodes.pair.value,'ETHUSDT');
  assert.equal(nodes.group.value,'All');
  select('BTCUSDT');
  await settled();
  nodes.pair.value='ETHUSDT';
  run('render()');
  assert.equal(nodes.pair.value,'BTCUSDT');
  assert.match(nodes.symbol.textContent,/BTCUSDT/);
});
