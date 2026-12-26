// SPDX-License-Identifier: MPL-2.0
const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const {intervals,analyze}=require('./core.js');
const {compare}=require('./entry-stats.js');
const now=1740000000000, settled=()=>new Promise(setImmediate);

function viewer({trend=false,local=false,hosted=false,waitForBTC=Promise.resolve(),waitForHistory=Promise.resolve(),cache={}}={}){
  const nodes={},events={},requests=[];
  const element=()=>({
    clientWidth:360,clientHeight:400,style:{},attrs:{},setAttribute(k,v){this.attrs[k]=v},getAttribute(k){return this.attrs[k]},setPointerCapture(){},
    addEventListener(k,f){events[k]=f},append(x){nodes[x.id]=x},
    getContext:()=>new Proxy({}, {get:(target,key)=>target[key]??(()=>{})})
  });
  const html=fs.readFileSync(__dirname+'/ETHUSDT.html','utf8');
  for(const [tag,id] of html.matchAll(/<[^<>]*? id="([^"]+)"[^<>]*>/g)){
    const node=nodes[id]=element();
    for(const [,key,value] of tag.matchAll(/ (aria-[\w-]+)="([^"]*)"/g))node.setAttribute(key,value);
    node.hidden=/\shidden(?:\s|>)/.test(tag);
  }
  const location={origin:local?'http://127.0.0.1:8765':'null'};
  const context=vm.createContext({
    document:{...element(),documentElement:{dataset:hosted?{cloud:'All'}:{}},createElement:element,getElementById:id=>nodes[id]},
    window:element(),location,innerWidth:375,devicePixelRatio:1,
    setTimeout(){},clearTimeout(){},setInterval(){},URLSearchParams,AbortController,AbortSignal,
    localStorage:{setItem(k,v){cache[k]=v},getItem:k=>cache[k]||null},
    async fetch(url){
      const {pathname,searchParams:p}=new URL(url,'http://localhost');
      const symbol=p.get('symbol'),endpoint=pathname.split('/').pop();
      requests.push([endpoint,symbol]);
      const reply=data=>({ok:true,json:async()=>data});
      if(endpoint==='monitor')return reply(null);
      if(endpoint==='history'){
        await waitForHistory;
        const interval=p.get('interval'),step=intervals[interval],n=1600;
        const b=Array.from({length:n},(_,i)=>{
          const t=now-now%step-(n-1-i)*step,k=t/step;
          const mid=symbol==='BTCUSDT'?70000:2000;
          const price=mid*(1+.07*Math.sin(k/19)+.025*Math.cos(k/7));
          return [t,price,price+mid*.006,price-mid*.006,price,5];
        });
        return reply({b,live:true,updated:now});
      }
      if(endpoint==='time')return reply({serverTime:now});
      const tickSize=symbol==='BTCUSDT'?'.25':'.01';
      if(endpoint==='exchangeInfo')return reply({symbols:[{symbol,filters:[{filterType:'PRICE_FILTER',tickSize}]}]});
      if(endpoint!=='klines')throw Error(endpoint);
      if(symbol==='BTCUSDT')await waitForBTC;
      const step=intervals[p.get('interval')],end=Number(p.get('endTime')),n=Math.min(400,Number(p.get('limit')));
      return reply(Array.from({length:n},(_,i)=>{
        const t=end-end%step-(n-1-i)*step;
        const price=symbol==='BTCUSDT'?70000+Math.round(2000*Math.sin((n-1-i)/8))/4:trend?2000+Math.round(100*Math.sin((n-1-i)/8)):2000;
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

test('hosted target review replaces the chart sample with a separate long archive',async()=>{
  const {nodes,requests,run}=viewer({trend:true,hosted:true});
  await settled();
  const original=structuredClone(run('market.model[tf]'));
  nodes.review.onclick();
  await settled();await settled();
  assert.ok(requests.some(([endpoint])=>endpoint==='history'));
  assert.match(nodes.reviewTargetBasis.textContent,/Расширенная история/);
  assert.ok(!nodes.reviewTargetBasis.textContent.includes('Пока показана'));
  assert.deepEqual(structuredClone(run('market.model[tf]')),original);
});

test('optional trade zones and elapsed comparisons track selection and target without writing into the strategy',async()=>{
  const {nodes,requests,run,select}=viewer({trend:true,hosted:true});
  await settled();
  nodes.review.onclick();
  await settled();await settled();
  assert.equal(nodes.tradeLevels.hidden,true);
  assert.equal(nodes.afterPanel.hidden,true);
  const input=nodes.reviewTargetPct;
  const change=value=>{input.value=value;input.oninput()};
  const original=structuredClone(run('market.model[tf]'));
  const requestCount=requests.length;
  nodes.reviewZones.onclick();
  assert.equal(nodes.tradeLevels.hidden,false);
  assert.equal(nodes.afterPanel.hidden,true);
  nodes.reviewAfter.onclick();
  assert.equal(nodes.afterPanel.hidden,false);
  const index=original.trades.findLast(t=>t.end-t.start>=3).start;
  run(`review.select(${index},true)`);
  change('20');
  assert.equal(run('review.zones.start'),index);
  assert.equal(nodes.afterAge.textContent,'Сделка закрыта');
  nodes.afterSlider.value='1';nodes.afterSlider.oninput();
  assert.equal(nodes.afterSample.hidden,false);
  assert.match(nodes.afterAge.textContent,/15 мин/);
  assert.match(nodes.afterBasis.textContent,/0,5/);
  const past=nodes.afterAllCount.textContent;
  nodes.reviewZones.onclick();
  assert.equal(run('review.zones'),null);
  assert.equal(nodes.afterAllCount.textContent,past);
  nodes.reviewZones.onclick();
  change('0,75');
  const target=require('./review-data.js').targetForEntry(original,index,intervals['15m'],.75);
  assert.equal(run('review.zones.target'),target.price);
  assert.equal(nodes.afterSlider.value,'1');
  change('');
  assert.equal(run('review.zones'),null);
  assert.equal(nodes.afterPanel.hidden,true);
  change('20');
  nodes.afterReset.onclick();
  assert.equal(nodes.afterAge.textContent,'Сделка закрыта');
  assert.equal(requests.length,requestCount);
  assert.deepEqual(structuredClone(run('market.model[tf]')),original);
  select('BTCUSDT');await settled();await settled();
  assert.equal(run('review.zones.start'),run('review.index'));
  assert.equal(nodes.afterPanel.hidden,false);
  assert.ok(run('review.zones.open')>60000);
  nodes.review.onclick();
  assert.equal(run('review.zones'),null);
  assert.equal(nodes.afterPanel.hidden,true);
});

test('a long archive remains bound to its requested timeframe during fast switching',async()=>{
  let release;
  const {nodes,run}=viewer({trend:true,hosted:true,waitForHistory:new Promise(resolve=>{release=resolve})});
  await settled();
  nodes.review.onclick();
  nodes['1h'].onclick();
  release();
  await settled();await settled();
  assert.match(nodes.reviewTargetBasis.textContent,/Расширенная история/);
  assert.ok(!nodes.reviewTargetBasis.textContent.includes('пропущены свечи'));
  nodes['15m'].onclick();
  assert.match(nodes.reviewTargetBasis.textContent,/Расширенная история/);
  assert.ok(run('market.model["15m"].b.length')<=3000);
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

test('entry arrows and price pointers select the same fill on either side of the candle',async()=>{
  const {nodes,run}=viewer({trend:true});
  await settled();
  nodes.review.onclick();
  await settled();
  run(`
    const tags=[];
    ctx.fillText=function(text,x,y){
      if(this.fillStyle==='#101827')tags.push({text,y});
    };
  `);
  const model=run('market.model[tf]');
  for(const direction of [1,-1]){
    const index=model.rows.findLastIndex(row=>row.entry===direction);
    const other=model.rows.findLastIndex(row=>row.entry===-direction);
    assert.ok(index>0);
    run(`review.select(${index},true)`);
    const [arrow,pointer]=run('geom.targets').filter(t=>t.i===index);
    assert.notEqual(pointer.x,arrow.x);
    assert.ok((arrow.y-pointer.y)*direction>0);
    const price=run(`fmt(ReviewData.entryPrice(market.model[tf],${index}))`);
    assert.ok(run('tags').some(tag=>tag.text===price&&tag.y===pointer.y));
    run(`hover={x:${pointer.x},y:${pointer.y}};draw()`);
    assert.ok(nodes.hover.innerHTML.includes('Вход · '+(direction===1?'Лонг':'Шорт')+' · '+price));
    for(const t of [arrow,pointer]){
      run(`review.select(${other},false)`);
      assert.equal(run('review.index'),other);
      const event={clientX:t.x,clientY:t.y,offsetX:t.x,offsetY:t.y,pointerId:1};
      nodes.chart.onpointerdown(event);nodes.chart.onpointerup(event);
      assert.equal(run('review.index'),index);
    }
    // Simulate an exit immediately before this entry, at the same level.
    run(`review.select(${other},false)`);
    assert.equal(run('review.index'),other);
    const prior=model.rows[index-1],exits=prior.exits;
    prior.exits=[{close:run(`ReviewData.entryPrice(market.model[tf],${index})`)}];
    run('draw()');
    const [,flipped]=run('geom.targets').filter(t=>t.i===index);
    assert.ok(flipped.x>arrow.x);
    assert.equal(flipped.y,pointer.y);
    run(`hover={x:${flipped.x},y:${flipped.y}};draw()`);
    assert.ok(nodes.hover.innerHTML.includes('Вход · '+(direction===1?'Лонг':'Шорт')+' · '+price));
    prior.exits=exits;
    const tap={clientX:flipped.x,clientY:flipped.y,offsetX:flipped.x,offsetY:flipped.y,pointerId:1};
    nodes.chart.onpointerdown(tap);nodes.chart.onpointerup(tap);
    assert.equal(run('review.index'),index);
  }
});

test('opt-in inspector preserves every fill and stop for both markets across intervals and groups',async()=>{
  const {nodes,run,requests,select}=viewer({trend:true});
  await settled();
  assert.ok(!requests.some(([,symbol])=>symbol==='BTCUSDT'));
  nodes.types.onclick();
  assert.equal(nodes.levelInfo.hidden,true);
  assert.equal(nodes.trendInfo.hidden,true);
  nodes.trend.onclick();
  assert.match(nodes.trendReading.textContent,/текущая свеча ещё открыта/);
  assert.equal(nodes.figureInfo.hidden,true);
  nodes.figures.onclick();
  nodes.levels.onclick();
  for(const symbol of ['ETHUSDT','BTCUSDT']){
    if(symbol==='BTCUSDT'){select(symbol);await settled()}
    for(const group of ['All','MAs','Oscillators']){
      nodes.group.value=group;nodes.group.onchange();
      for(const tf of Object.keys(intervals)){
        nodes[tf].onclick();
        const original=run('market.model[tf]');
        const snapshot=structuredClone(original);
        const fit=run('trendCache.fit');
        assert.equal(fit.count,original.b.length-Number(original.live));
        assert.equal(nodes.trendInfo.hidden,false);
        assert.match(nodes.trendCaption.textContent,/Границы ±2σ/);
        assert.match(nodes.trendReading.textContent,/границы .* USDT/);
        const stats=nodes.statsRows.innerHTML;
        nodes.review.onclick();
        await settled();
        if(original.rows.some(row=>row.entry)){
          assert.equal(nodes.reviewBody.hidden,false);
          assert.match(nodes.reviewRule.textContent,/[<>]/);
          assert.equal(nodes.reviewTargetPct.value,String(({ '15m':5,'1h':15,'4h':25 })[tf]));
          assert.ok(nodes.reviewTargetBasis.textContent.includes(symbol));
          assert.ok(nodes.reviewTargetPrice.textContent.includes('USDT'));
          nodes.reviewPrev.onclick();
          nodes.reviewPeriod.value='recent';nodes.reviewPeriod.onchange();
          nodes.reviewFocus.onclick();
          assert.equal(run('trendCache.fit'),fit);
          nodes.more.onclick();nodes.less.onclick();
          assert.equal(run('trendCache.fit'),fit);
          assert.equal(run('levelCache.cutoff'),run('review.index-1'));
          assert.equal(run('figureCache.cutoff'),run('review.index-1'));
          assert.match(nodes.figureInfo.textContent,/На открытии/);
          for(const kind of ['channel','shoulders','triangle','double','wedge','auto']){
            nodes.figureKind.value=kind;nodes.figureKind.onchange();
            assert.equal(nodes.figureControls.hidden,false);
            assert.equal(run('figureCache.cutoff'),run('review.index-1'));
          }
          assert.equal(run('levelCache.reference'),original.b[run('review.index')].o);
          const target=run('geom.targets.at(-1)');
          assert.ok(target);
          const event={clientX:target.x,clientY:target.y,offsetX:target.x,offsetY:target.y,pointerId:1};
          nodes.chart.onpointerdown(event);nodes.chart.onpointerup(event);
          assert.equal(run('review.index'),target.i);
          if(symbol==='ETHUSDT')assert.match(nodes.reviewPeer.textContent,/BTC/);
        }else assert.equal(nodes.reviewBody.hidden,true);
        assert.deepEqual(structuredClone(original),snapshot);
        nodes.review.onclick();
        assert.equal(run('review.index'),-1);
        assert.equal(run('market.model[tf]'),original);
        assert.equal(nodes.statsRows.innerHTML,stats);
      }
    }
  }
});
test('missing peer data cannot suppress ETH entries; closing an in-flight review is harmless',async()=>{
  let fail;
  const {run,nodes}=viewer({trend:true,waitForBTC:new Promise((_,reject)=>{fail=reject})});
  await settled();
  const m=run('market.model[tf]');
  nodes.review.onclick();
  nodes.review.onclick();
  fail(Error('BTC unavailable'));
  await settled();
  assert.equal(run('review.index'),-1);
  nodes.review.onclick();
  await settled();
  assert.equal(nodes.error.hidden,true);
  assert.equal(run('market.model[tf]'),m);
  assert.match(nodes.reviewPeer.textContent,/нет данных/);
  assert.ok(nodes.reviewTargetCount.textContent);
  assert.ok(nodes.reviewTitle.textContent.includes('USDT'));
});

test('editing a target recalculates in place and remembers each timeframe across reloads',async()=>{
  const {nodes,cache,run,requests,select}=viewer({trend:true});
  await settled();
  nodes.review.onclick();await settled();
  const input=nodes.reviewTargetPct;
  const set=text=>{input.value=text;input.oninput()};
  const model=structuredClone(run('market.model[tf]'));
  const selected=run('review.index'),history=nodes.reviewRows.innerHTML,requestCount=requests.length;
  assert.equal(input.value,'5');
  set('0,75');
  assert.equal(input.value,'0,75');
  const sameEntry=require('./review-data.js').targetForEntry(model,selected,intervals['15m'],.75);
  assert.ok(nodes.reviewTargetPrice.textContent.includes(sameEntry.price.toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})));
  assert.ok(nodes.reviewTargetCount.textContent.includes(sameEntry.hits+' из '+sameEntry.n));
  assert.equal(nodes.reviewTargetResults.hidden,false);
  for(const raw of ['','0','-2','1x','1,2.3']){
    set(raw);
    assert.ok(nodes.reviewTargetError.textContent);
    assert.equal(nodes.reviewTargetResults.hidden,true);
    assert.equal(nodes.reviewTargetPrice.textContent,'');
    run('review.update()');assert.equal(input.value,raw);
  }
  assert.equal(requests.length,requestCount);
  assert.equal(run('review.index'),selected);
  assert.equal(nodes.reviewRows.innerHTML,history);
  assert.deepEqual(structuredClone(run('market.model[tf]')),model);
  nodes['1h'].onclick();assert.equal(input.value,'15');
  set('2.25');
  const hourlyTarget=run('ReviewData.targetForEntry(market.model[tf],review.index,TR.intervals[tf],2.25)');
  assert.ok(nodes.reviewTargetCount.textContent.includes(hourlyTarget.hits+' из '+hourlyTarget.n));
  nodes['4h'].onclick();assert.equal(input.value,'25');
  nodes['15m'].onclick();assert.equal(input.value,'0,75');
  select('BTCUSDT');await settled();
  assert.equal(input.value,'0,75');
  assert.ok(nodes.reviewTargetBasis.textContent.startsWith('BTCUSDT'));
  const next=viewer({trend:true,cache});await settled();
  next.nodes.review.onclick();await settled();
  assert.equal(next.nodes.reviewTargetPct.value,'0,75');
  next.nodes['1h'].onclick();assert.equal(next.nodes.reviewTargetPct.value,'2.25');
});

test('timeframe alignment is opt-in, shares archives, follows the entry and leaves chart models intact',async()=>{
  const {nodes,run,requests,select}=viewer({hosted:true,trend:true});
  await settled();
  const archives=()=>requests.filter(([endpoint])=>endpoint==='history');
  assert.equal(archives().length,0);
  nodes.review.onclick();await settled();
  const baseline=structuredClone(run('market.model[tf]'));
  const baseCount=nodes.reviewTargetCount.textContent;
  assert.equal(nodes.alignPanel.hidden,true);
  assert.equal(archives().length,1);
  nodes.reviewAlignment.onclick();await settled();
  assert.equal(nodes.alignPanel.hidden,false);
  assert.match(nodes.alignRows.innerHTML,/ETH · 15 мин/);
  assert.match(nodes.alignRows.innerHTML,/ETH · 1 час/);
  assert.match(nodes.alignRows.innerHTML,/ETH · 4 часа/);
  assert.match(nodes.alignRows.innerHTML,/BTC · 1 час/);
  assert.match(nodes.alignCount.textContent,/Подходящих сделок \d+/);
  assert.match(nodes.alignCoverage.textContent,/Полный набор рейтингов у \d+ из \d+/);
  assert.equal(nodes.dailySymbol.textContent,'ETH · 1 день');
  assert.match(nodes.dailyClose.textContent,/00:00 UTC/);
  assert.equal(nodes.dailyTable.hidden,false);
  assert.match(nodes.dailyRows.innerHTML,/Совпадал со входом/);
  assert.match(nodes.dailyRows.innerHTML,/Против входа/);
  assert.equal((nodes.dailyRows.innerHTML.match(/\d+ из \d+/g)||[]).length,3);
  const matches=Number(nodes.alignCount.textContent.match(/сделок (\d+)/)[1]);
  const [,known,total]=nodes.dailyCoverage.textContent.match(/для (\d+) из (\d+)/);
  assert.equal(+total,matches);
  assert.equal(+known,Array.from(nodes.dailyRows.innerHTML.matchAll(/\d+ из (\d+)/g),x=>+x[1]).reduce((a,b)=>a+b,0));
  assert.equal(archives().length,4);
  assert.equal(nodes.reviewTargetCount.textContent,baseCount);
  const snapshot=nodes.alignRule.textContent;
  nodes.reviewPrev.onclick();assert.notEqual(nodes.alignRule.textContent,snapshot);
  nodes.reviewTargetPct.value='1,25';nodes.reviewTargetPct.oninput();
  assert.equal(nodes.alignTitle.textContent,'Цель 1,25% до выхода');
  assert.equal(archives().length,4);
  nodes.reviewTargetPct.value='';nodes.reviewTargetPct.oninput();
  assert.equal(nodes.alignPanel.hidden,true);
  nodes.reviewTargetPct.value='2';nodes.reviewTargetPct.oninput();
  assert.deepEqual(structuredClone(run('market.model[tf]')),baseline);
  nodes['4h'].onclick();await settled();
  assert.match(nodes.alignRows.innerHTML,/BTC · 1 час/);
  assert.equal(archives().length,4);
  select('BTCUSDT');await settled();
  assert.equal((nodes.alignRows.innerHTML.match(/<tr>/g)||[]).length,3);
  assert.doesNotMatch(nodes.alignRows.innerHTML,/ETH/);
  assert.equal(nodes.dailySymbol.textContent,'BTC · 1 день');
  assert.match(nodes.dailyClose.textContent,/00:00 UTC/);
  assert.equal(archives().length,6);
  nodes.reviewOverview.onclick();
  assert.equal(nodes.alignPanel.hidden,true);
});

test('review sections preserve the entry, chart zones, elapsed candle, target and sample period',async()=>{
  const {nodes,run}=viewer({trend:true,hosted:true});
  await settled();nodes.review.onclick();await settled();
  const i=run('market.model[tf].trades.findLast(t=>t.end-t.start>=3).start');
  run(`review.select(${i},true)`);
  const target=nodes.reviewTargetPct;target.value='1,25';target.oninput();
  nodes.reviewZones.onclick();
  const panels=['overviewPane','afterPane','alignmentPane','reviewHistory'];
  const tabs=['reviewOverview','reviewAfter','reviewAlignment','reviewDeals'];
  function check(j){
    for(const [k,id] of panels.entries()){
      assert.equal(nodes[id].hidden,j!==k);
      assert.equal(nodes[tabs[k]].getAttribute('aria-selected'),String(j===k));
    }
    assert.equal(nodes.reviewTargetControls.hidden,j===3);
    assert.equal(run('review.index'),i);
    assert.equal(run('review.zones.start'),i);
    assert.equal(target.value,'1,25');
  }
  check(0);
  nodes.reviewAfter.onclick();check(1);
  nodes.afterSlider.value='1';nodes.afterSlider.oninput();
  nodes.reviewAlignment.onclick();await settled();check(2);
  nodes.reviewDeals.onclick();check(3);
  nodes.reviewPeriod.value='recent';nodes.reviewPeriod.onchange();
  const rows=nodes.reviewRows.innerHTML;
  nodes.reviewAfter.onclick();check(1);
  assert.equal(nodes.afterSlider.value,'1');
  nodes.reviewDeals.onclick();check(3);
  assert.equal(nodes.reviewPeriod.value,'recent');
  assert.equal(nodes.reviewRows.innerHTML,rows);
  nodes.reviewOverview.onclick();check(0);
});

test('current-price study uses fresh pair quotes, shares archives, and never modifies signal state',async()=>{
  let release;
  const history=new Promise(r=>{release=r});
  const {nodes,requests,run,select}=viewer({hosted:true,waitForHistory:history});
  run('Date.now=()=>'+now);
  await settled();
  const before=structuredClone(run('eth.model'));
  assert.ok(!requests.some(([ep])=>ep==='history'||ep==='quote'));
  nodes.touchToggle.onclick();
  assert.match(nodes.touchReference.textContent,/ETHUSDT/);
  nodes.touchTarget.value='1900,5';nodes.touchTarget.oninput();
  nodes.touchStop.value='2050';nodes.touchStop.oninput();
  assert.match(nodes.touchDistance.textContent,/Шорт/);
  assert.equal(requests.filter(([ep,s])=>ep==='history'&&s==='ETHUSDT').length,1);
  assert.ok(!requests.some(([ep])=>ep==='quote'));
  select('BTCUSDT');await settled();
  assert.equal(nodes.touchTarget.value,'');
  release();await settled();await settled();
  assert.equal(nodes.touchResults.hidden,true);
  nodes.touchTarget.value='72000';nodes.touchStop.value='69000';nodes.touchHours.value='72';nodes.touchHours.onchange();
  await settled();await settled();
  assert.match(nodes.touchDistance.textContent,/Лонг/);
  assert.match(nodes.touchNote.textContent,/Полных периодов [1-9]/);
  select('ETHUSDT');await settled();
  assert.equal(nodes.touchTarget.value,'1900,5');assert.equal(nodes.touchHours.value,'24');
  assert.match(nodes.touchDistance.textContent,/Шорт/);
  assert.deepEqual(structuredClone(run('eth.model')),before);
  nodes.touchTarget.value='2060';nodes.touchTarget.oninput();
  assert.equal(nodes.touchResults.hidden,true);
  assert.equal(run('touchPanel.plan'),null);
  nodes.touchTarget.value='1900';nodes.touchTarget.oninput();
  run('Date.now=()=>'+(now+100000));run('status()');
  assert.match(nodes.touchReference.textContent,/нет свежей цены/);
  assert.equal(nodes.touchResults.hidden,true);
  assert.equal(run('touchPanel.plan'),null);
  nodes.touchToggle.onclick();
  assert.equal(nodes.touchPanel.hidden,true);
});

test('late-entry inspector follows the selected frame/group and direction without changing weekly statistics or signals',async()=>{
  const {nodes,requests,run,select}=viewer({hosted:true,trend:true});
  run('Date.now=()=>'+now);
  await settled();
  const original=structuredClone(run('market.model[tf]'));
  nodes.touchToggle.onclick();
  const dir=run('market.model[tf].pos?.d || 1');
  const choose=d=>{
    nodes.touchTarget.value=d===1?'2030':'1970';
    nodes.touchStop.value=d===1?'1970':'2030';nodes.touchStop.oninput();
  };
  choose(dir);await settled();await settled();
  const weekly=nodes.touchNtarget.textContent;
  assert.ok(!requests.some(([ep])=>ep==='signal-state'));
  nodes.signalNowToggle.onclick();await settled();await settled();
  assert.match(nodes.signalNowMarket.textContent,/ETHUSDT · 15 мин/);
  assert.match(nodes.signalNowState.textContent,dir===1?/Последний лонг/:/Последний шорт/);
  assert.ok(nodes.signalNowStats.hidden===false||/закрыт|предварительный выход/.test(nodes.signalNowState.textContent));
  if(!nodes.signalNowStats.hidden)assert.match(nodes.signalNowRows.innerHTML,/Сначала цель/);
  assert.deepEqual(structuredClone(run('market.model[tf]')),original);
  assert.equal(weekly,nodes.touchNtarget.textContent);
  choose(-dir);assert.match(nodes.signalNowState.textContent,dir===1?/Последний шорт/:/Последний лонг/);
  nodes['4h'].onclick();
  assert.match(nodes.signalNowMarket.textContent,/4 часа/);
  nodes.group.value='MAs';nodes.group.onchange();assert.match(nodes.signalNowMarket.textContent,/скользящие средние/);
  select('BTCUSDT');await settled();await settled();
  assert.match(nodes.signalNowMarket.textContent,/BTCUSDT/);
  assert.equal(nodes.touchTarget.value,'');assert.equal(nodes.signalNowStats.hidden,true);
  nodes.signalNowToggle.onclick();assert.equal(nodes.signalNowPanel.hidden,true);
  nodes.touchToggle.onclick();assert.equal(nodes.touchPanel.hidden,true);
});

test('situation preserves selected signal and independent drafts, guards history, ties and the old target',async()=>{
  const {nodes,run,requests}=viewer({trend:true,hosted:true});
  run('Date.now=()=>'+now);
  await settled();nodes.review.onclick();await settled();
  const i=run('market.model[tf].trades.findLast(t=>t.end-t.start>=3).start');
  run(`review.select(${i},true)`);
  const model=structuredClone(run('market.model'));
  const pct=nodes.reviewTargetPct;
  pct.value='1,25';pct.oninput();
  nodes.reviewSituation.onclick();await settled();
  assert.equal(nodes.situationPane.hidden,false);
  assert.equal(nodes.reviewTargetControls.hidden,true);
  assert.equal(nodes.siGuard.hidden,true);assert.equal(nodes.siForecast.hidden,true);
  assert.equal(nodes.siLive.hidden,true);assert.equal(nodes.siStep.value,'0');
  assert.equal(nodes.siMove.textContent,'0,00%');
  assert.equal(nodes.siPeak.textContent,'0,00%');
  nodes.siStep.value='1';nodes.siStep.oninput();
  nodes.siSymmetric.onclick();
  assert.equal(nodes.siHours.value,'3');
  assert.match(nodes.siComparison.innerHTML,/<td>1,00×<\/td><\/tr>$/);
  nodes.siStop.value='0';nodes.siStop.oninput();
  assert.equal(nodes.siDistribution.hidden,true);assert.equal(nodes.siAlert.hidden,false);
  nodes.touchToggle.onclick();
  nodes.touchHours.value='12';nodes.touchTarget.value='2111,75';nodes.touchStop.value='1900';nodes.touchTarget.oninput();
  assert.equal(nodes.siImport.hidden,false);nodes.siImport.onclick();
  assert.equal(nodes.siGoal.value,'2111,75');assert.equal(nodes.siHours.value,'12');
  nodes.siGoal.value='1930,1';nodes.siGoal.oninput();
  nodes.reviewAfter.onclick();nodes.reviewSituation.onclick();
  assert.equal(nodes.siGoal.value,'1930,1');assert.equal(nodes.siStep.value,'1');
  assert.equal(nodes.touchTarget.value,'2111,75');
  nodes.siReset.onclick();assert.notEqual(nodes.siGoal.value,'1930,1');
  nodes.reviewOverview.onclick();
  assert.equal(pct.value,'1,25');assert.equal(nodes.reviewTargetControls.hidden,false);
  assert.equal(nodes.situationPane.hidden,true);
  assert.equal(run('review.index'),i);assert.deepEqual(structuredClone(run('market.model')),model);
  assert.ok(!requests.some(([ep])=>ep==='market'));
});

test('situation summary stays descriptive, opens one drawer at a time and keeps existing odds intact',async()=>{
  const {nodes,run,requests}=viewer({trend:true,hosted:true});
  run('Date.now=()=>'+now);
  await settled();nodes.review.onclick();await settled();
  const i=run('market.model[tf].trades.findLast(t=>t.end-t.start>=3).start');
  run('review.select('+i+',true)');
  nodes.reviewTargetPct.value='1,25';nodes.reviewTargetPct.oninput();
  nodes.reviewSituation.onclick();await settled();
  nodes.siStep.value='1';nodes.siStep.oninput();
  const before=structuredClone(run('market.model'));
  const count=requests.length;
  const snapshot=()=>[nodes.siGoal.value,nodes.siStop.value,nodes.siHours.value,
    nodes.siDistribution.innerHTML,nodes.siOutcomes.innerHTML,nodes.siComparison.innerHTML];
  assert.equal(nodes.siBrief.hidden,false);
  assert.ok(nodes.siBriefText.textContent);
  assert.ok(nodes.siGoalsView.hidden&&nodes.siRouteView.hidden);
  nodes.siSymmetric.onclick();
  const odds=snapshot();
  nodes.siGoalsToggle.onclick();
  assert.ok(!nodes.siGoalsView.hidden&&nodes.siRouteView.hidden);
  assert.match(nodes.siGoalGrid.innerHTML,/От входа/);
  assert.match(nodes.siGoalNote.textContent,/1,25%/);
  nodes.siGoalBasis.value='scenario';nodes.siGoalBasis.onchange();
  assert.match(nodes.siGoalNote.textContent,/Текущее расстояние/);
  assert.deepEqual(snapshot(),odds);
  assert.equal(requests.length,count);
  nodes.siReset.onclick();
  assert.equal(nodes.siHours.value,'3');
  assert.match(nodes.siChanged.textContent,/До цели|До стопа/);
  nodes.siGoal.value='';nodes.siGoal.oninput();
  assert.ok(nodes.siChanged.hidden);
  assert.ok(nodes.siTravel.hidden);
  assert.doesNotMatch(nodes.siGoalText.textContent,/NaN|undefined/);
  nodes.siRouteToggle.onclick();
  assert.ok(nodes.siGoalsView.hidden&&!nodes.siRouteView.hidden);
  nodes.reviewOverview.onclick();
  assert.ok(nodes.siBrief.hidden&&nodes.siRouteView.hidden);
  assert.deepEqual(structuredClone(run('market.model')),before);
});

test('entry check is opt-in and keeps the pinned plan separate from edits',async()=>{
  const {nodes:n,run,requests}=viewer({trend:true,hosted:true});
  run('Date.now=()=>'+now);
  await settled();n.review.onclick();await settled();
  const trade=run('market.model[tf].trades.findLast(t=>t.end-t.start>=3)');
  run('review.select('+trade.start+',true)');
  n.reviewSituation.onclick();await settled();
  const snapshot=structuredClone(run('market.model')),count=requests.length;
  const input=(key,v)=>{n[key].value=String(v);n[key].oninput()};
  assert.equal(n.siQuality.open,false);
  input('siGoal',trade.open+trade.d*150);
  input('siStop',trade.open-trade.d*50);
  input('siMinR',1);
  n.siQuality.open=true;n.siQuality.ontoggle();
  assert.match(n.siCheckNew.textContent,/Не указаны расходы/);
  input('siFee',0);input('siSlip',0);
  assert.match(n.siCheckNew.textContent,/Условие выполнено/);
  n.siPin.onclick();
  assert.equal(n.siCheckPinGroup.hidden,false);
  const pinned=n.siCheckPin.textContent;
  assert.equal(pinned,n.siCheckNew.textContent);
  input('siGoal',trade.open+trade.d*10);
  assert.match(n.siCheckNew.textContent,/Условие не выполнено/);
  assert.equal(n.siCheckPin.textContent,pinned);
  n.siUnpin.onclick();assert.equal(n.siCheckPinGroup.hidden,true);
  assert.deepEqual(structuredClone(run('market.model')),snapshot);
  assert.equal(requests.length,count);
});

test('triangle distances use the chart cutoff and hide on a break or unavailable data',async()=>{
  const {nodes:n,run,requests}=viewer({hosted:true});
  await settled();
  const bars=Array.from({length:24},(_,i)=>({t:i*intervals['15m'],o:100,c:100,h:101,l:99,v:3}));
  bars[4].h=110;bars[9].l=90;bars[14].h=107;bars[19].l=94;
  // A break on the live candle must only appear after it closes.
  bars[23].h=121;bars[23].c=120;
  run('market.model[tf]={...market.model[tf],live:true,b:'+JSON.stringify(bars)+
    ',rows:market.model[tf].rows.slice(0,24)};figureCache=null;draw()');
  const count=requests.length;
  n.figureKind.value='triangle';n.figures.onclick();
  const line=()=>n.figureInfo.textContent;
  assert.match(line(),/Путь к расчётной вершине 57,3% · ширина 9,400% · до верха 4,600% · до низа 4,800%/);
  run('market.model[tf].cached=true;draw()');
  assert.doesNotMatch(line(),/Путь к расчётной вершине/);
  run('market.model[tf].cached=false;market.model[tf].live=false;draw()');
  assert.match(line(),/пробой вверх/);
  assert.doesNotMatch(line(),/Путь к расчётной вершине/);
  assert.equal(requests.length,count);
});
