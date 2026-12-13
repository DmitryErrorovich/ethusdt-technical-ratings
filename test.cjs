const test=require('node:test'),a=require('node:assert/strict'),T=require('./core.js');
const bar=(o,h=o,l=o,c=o,t=0)=>({o,h,l,c,t,v:3});
test('global trend fits all closed prices and excludes the forming candle',()=>{
  const fit=require('./trend.js');
  for(const slope of [-2,0,3]){
    const b=[0,1,2,3].map(i=>bar(100+i*slope));
    a.deepEqual(fit([...b,bar(9999)],true),{count:4,slope,intercept:100,halfWidth:0});
    a.deepEqual(fit(b,false),fit([...b,bar(1)],true));
  }
  // Matching endpoints, but all four prices contribute to the slope.
  a.equal(fit([100,100,110,100].map(x=>bar(x)),false).slope,1);
  a.equal(fit([bar(100),bar(101)],true),null);
});
test('parallel global channel uses two RMS deviations of closes about the fitted line',()=>{
  const fit=require('./trend.js');
  // Symmetric residuals are orthogonal to the line 100 + 3*i.
  const bars=[1,-1,-1,1].map((r,i)=>bar(100+3*i+r,200,1));
  const model=fit([...bars,bar(1000)],true);
  a.deepEqual(model,{count:4,slope:3,intercept:100,halfWidth:2});
  for(let i=0;i<bars.length;i++){
    const reading=fit.trendChannelAt(model,bars,i);
    a.equal(reading.upper,102+3*i);a.equal(reading.lower,98+3*i);
  }
});
test('global channel distinguishes wicks, boundary touches, first breaks and re-entry on closed bars',()=>{
  const {trendChannelAt}=require('./trend.js');
  const fit={slope:1,intercept:100,halfWidth:2,count:9};
  const closeOffsets=[3,0,2,3,4,-3,-4,-2,0,8];
  const bars=closeOffsets.map((offset,i)=>bar(100+i,100+i+5,100+i-5,100+i+offset));
  const states=bars.map((_,i)=>trendChannelAt(fit,bars,i));
  a.deepEqual(states.slice(0,9).map(r=>r.side),[1,0,0,1,1,-1,-1,0,0]);
  a.deepEqual(states.flatMap((r,i)=>r?.breakout?[i]:[]),[3,5]);
  a.deepEqual(states.flatMap((r,i)=>r?.returned?[i]:[]),[1,7]);
  a.ok(states[2].wickUp&&states[2].wickDown);
  a.equal(states[9],null);
});
test('confirmed triangles use four alternating swings and only a later close can break them',()=>{
  const {at}=require('./triangles.js');
  for(const [name,high,low] of [['Восходящий',110,95],['Нисходящий',105,90],['Симметричный',107,94]]){
    const b=Array.from({length:35},()=>bar(100,101,99));
    b[4].h=110;b[9].l=90;b[14].h=high;b[19].l=low;
    a.equal(at(b,21,.01),null);
    const formed=at(b,22,.01);
    a.equal(formed.name,name);
    a.equal(formed.breakIndex,null);
    b[23]=bar(100,130,80,100);
    a.equal(at(b,23,.01).breakIndex,null);
    for(const dir of [-1,1]){
      b[24]=bar(100,130,80,100+dir*20);
      const broken=at(b,28,.01);
      a.equal(broken.breakIndex,24);a.equal(broken.direction,dir);
      a.deepEqual(at(b,22,.01),formed);
    }
  }
});
test('flat and sloping channels require two confirmed touches per side and a closing breakout',()=>{
  const {detect}=require('./triangles.js');
  for(const [slope,name] of [[0,'Боковой'],[.5,'Восходящий'],[-.5,'Нисходящий']]){
    const b=Array.from({length:36},(_,i)=>bar(100+i*slope,101+i*slope,99+i*slope));
    for(const i of [4,14])b[i].h+=6;
    for(const i of [9,19])b[i].l-=6;
    a.equal(detect(b,21,.01).channel,null);
    const shape=detect(b,22,.01).channel;
    a.equal(shape.name,name+' канал');
    a.equal(shape.upper.slope,shape.lower.slope);
    b[23].h+=20;
    a.equal(detect(b,23,.01).channel.breakIndex,null);
    b[24].c=b[24].l-=20;
    const broken=detect(b,25,.01).channel;
    a.equal(broken.breakIndex,24);a.equal(broken.direction,-1);
    a.deepEqual(detect(b,22,.01).channel,shape);
  }
});
test('head and shoulders mirror exactly and require confirmation of the right shoulder and neckline break',()=>{
  const {detect}=require('./triangles.js');
  for(const sign of [1,-1]){
    const b=Array.from({length:40},()=>bar(100,101,99));
    const peaks=sign===1?'h':'l',valleys=sign===1?'l':'h';
    for(const [i,p] of [[4,7],[14,14],[24,8]])b[i][peaks]=100+sign*p;
    for(const i of [9,19])b[i][valleys]=100-sign*5;
    a.equal(detect(b,26,.01).shoulders,null);
    const formed=detect(b,27,.01).shoulders;
    a.equal(formed.sign,sign);a.equal(formed.points.length,5);a.equal(formed.breakIndex,null);
    b[28][valleys]=100-sign*10;
    a.equal(detect(b,28,.01).shoulders.breakIndex,null);
    b[29].c=b[29][valleys]=100-sign*9;
    const confirmed=detect(b,30,.01).shoulders;
    a.equal(confirmed.breakIndex,29);a.equal(confirmed.direction,-sign);
    a.deepEqual(detect(b,27,.01).shoulders,formed);
    b[24][peaks]=100+sign*16;
    a.equal(detect(b,27,.01).shoulders,null);
  }
});
test('double tops and bottoms wait for both turns and a close beyond the neckline',()=>{
  const {detect}=require('./triangles.js');
  for(const sign of [1,-1]){
    const b=Array.from({length:34},()=>bar(100,101,99));
    const outer=sign===1?'h':'l',inner=sign===1?'l':'h';
    b[4][outer]=100+8*sign;b[9][inner]=100-5*sign;b[14][outer]=100+7*sign;
    const shapeAt=i=>detect(b,i,.01).double;
    a.equal(shapeAt(16),null);
    const formed=shapeAt(17);
    a.equal(formed.name,sign===1?'Двойная вершина':'Двойное дно');
    a.equal(formed.neck.price,b[9][inner]);a.equal(formed.neck.slope,0);
    b[18][inner]=100-7*sign;b[18].c=formed.neck.price;
    a.equal(shapeAt(18).breakIndex,null);
    b[19][inner]=b[19].c=100-7*sign;
    a.equal(shapeAt(27).breakIndex,19);a.equal(shapeAt(27).direction,-sign);
    a.notEqual(shapeAt(28)?.breakIndex,19);
    a.deepEqual(shapeAt(17),formed);
    b[15][inner]=b[15].c=100-7*sign;
    a.equal(shapeAt(17),null); // Early crossing was reclaimed before the second pivot was known.
    b[17][inner]=b[17].c=100-7*sign;
    a.equal(shapeAt(17).breakIndex,17);
    b[15]=bar(100,101,99);b[17]=bar(100,101,99);
    b[18][outer]=b[18].c=100+9*sign;
    a.equal(shapeAt(18),null);
    b[14][outer]=100+4*sign;
    a.equal(shapeAt(17),null);
  }
});
test('rising and falling wedges require real convergence and report the observed breakout direction',()=>{
  const {detect,value}=require('./triangles.js');
  for(const sign of [1,-1]){
    const upper=i=>111+i*.2,lower=i=>90+i*.85;
    const b=Array.from({length:35},(_,i)=>{
      const mid=(upper(i)+lower(i))/2;
      let h=[4,14].includes(i)?upper(i):mid+.4,l=[9,19].includes(i)?lower(i):mid-.4;
      return sign===1?bar(mid,h,l):bar(200-mid,200-l,200-h);
    });
    const scan=i=>detect(b,i,.01);
    a.equal(scan(21).wedge,null);
    const formed=scan(22).wedge;
    a.equal(formed.name,sign===1?'Восходящий клин':'Нисходящий клин');
    a.equal(scan(22).triangle,null);a.equal(scan(22).channel,null);
    b[23].h=value(formed.upper,23)+2;b[23].l=value(formed.lower,23)-2;
    a.equal(scan(23).wedge.breakIndex,null);
    for(const dir of [-1,1]){
      b[24].c=value(dir>0?formed.upper:formed.lower,24)+dir;
      b[24].h=Math.max(b[24].h,b[24].c);b[24].l=Math.min(b[24].l,b[24].c);
      a.equal(scan(24).wedge.direction,dir);a.equal(scan(32).wedge.breakIndex,24);
      a.notEqual(scan(33).wedge?.breakIndex,24);a.deepEqual(scan(22).wedge,formed);
    }
    // A flat or parallel envelope on the same swings is a different pattern.
    const side=sign===1?'l':'h';
    b[19][side]=b[9][side];
    a.equal(scan(22).wedge,null);
    b[19][side]=b[9][side]+sign*2;
    a.equal(scan(22).wedge,null);
  }
});
test('levels require repeated pivots and three closed bars of confirmation',()=>{
  const zones=require('./levels.js');
  const b=Array.from({length:22},()=>bar(100,102,98));
  for(const i of [4,12])b[i]=bar(100,105,95);
  a.deepEqual(zones(b,14,100,.01),[]);
  const expected=[{side:'support',low:95,high:95,confirmed:15},
    {side:'resistance',low:105,high:105,confirmed:15}];
  a.deepEqual(zones(b,15,100,.01),expected);
  b[16]=bar(100,150,50);
  a.deepEqual(zones(b,15,100,.01),expected);
});
function sim(b,d,vol=b.map(()=>1)){
  return T.simulate(b,d.map((All,i)=>({All,n:i+1})),vol);
}
test('Strict thresholds',()=>{
  a.deepEqual([-.501,-.5,0,.5,.501,NaN].map(T.direction),[-1,0,0,0,1,0]);
});
test('Next open, no pyramiding, no exit on neutral, reverse on opposite signal',()=>{
  const result=sim([100,102,103,102,101].map(x=>bar(x)),[.6,.7,0,-.9,.8]);
  a.deepEqual(result.rows.map(x=>x.entry),[0,1,0,0,-1]);
  a.equal(result.trades[0].open,102);
  a.equal(result.trades[0].close,101);
  a.equal(result.trades[0].qty,50000/102);
  a.equal(result.rows[4].order,1);
});
test('Stop inside entry bar uses previous ATR, not final entry-bar ATR',()=>{
  const {trades}=sim([bar(100),bar(100,102,96,98)],[1,0],[1,8]);
  a.equal(trades[0].close,97);
});
test('Stop crossed in a gap fills at open',()=>{
  a.equal(sim([bar(100),bar(100),bar(95)],[1,0,0]).trades[0].close,95);
});
for(const direction of [1,-1]){
  const side=direction===1?'long':'short';
  test(side+' visits the low first on a decimal tie and the nearer extreme one tick either side',()=>{
    const open=1400.13,low=1394.12;
    for(const [high,longReason,longClose,shortReason,shortClose] of [
      [1406.13,'Трейлинг',1404.13,'Стоп',1403.13], // high is one tick closer
      [1406.14,'Стоп',1397.13,'Трейлинг',1396.12], // 601 ticks to either extreme
      [1406.15,'Стоп',1397.13,'Трейлинг',1396.12]  // low is one tick closer
    ]){
      const {trades}=sim([bar(open),bar(open,high,low,open)],[direction,0]);
      a.equal(trades.length,1);
      a.equal(trades[0].why,direction===1?longReason:shortReason);
      a.equal(Number(trades[0].close.toFixed(2)),direction===1?longClose:shortClose);
    }
  });
}
test('5 ATR is activation only; trailing distance is 2 ATR',()=>{
  const {rows,trades}=sim([bar(100),bar(100,105,99,104),bar(104,108,103.5,105)],[1,0,0]);
  a.equal(rows[1].active,true);
  a.equal(rows[1].stop,103);
  a.equal(trades[0].close,106);
  a.equal(trades[0].end,2);
});
test('Short trailing stop, activation and exit within the same candle',()=>{
  a.equal(sim([bar(100),bar(100,101,94,98)],[-1,0]).trades[0].close,96);
});
test('ATR with a gap: seed SMA, then Wilder smoothing',()=>{
  const series=Array.from({length:14},()=>bar(100,101,99,100));
  series.push(bar(106,108,104,105));
  const atr=T.atr(series);
  a.ok(Number.isNaN(atr[12]));a.equal(atr[13],2);a.equal(atr[14],2+6/14);
});
const rising=Array.from({length:300},(_,i)=>bar(110+i,111+i,109+i,110+i,900000*i));
test('Full 26 votes, group weighting and Ichimoku trend',()=>{
  const r=T.ratings(rising).at(-1);
  a.equal(r.votes.length,26);
  a.ok(r.votes.every(Number.isFinite));
  a.equal(r.votes[14],1);
  a.equal(r.All,(r.MAs+r.Oscillators)/2);
});
test('No future bars in past ratings; no signal from the live close',()=>{
  const m=T.analyze({b:rising,live:true});
  const earlier=T.analyze({b:rising.slice(0,250),live:false});
  a.deepEqual(m.scores.slice(0,250),earlier.scores);
  a.deepEqual(m.rows.slice(0,250),earlier.rows);
  a.ok(Number.isNaN(m.rows.at(-1).signal));a.equal(m.rows.at(-1).order,0);
});
test('Zero volume: exclude VWMA from denominator',()=>{
  const m=T.ratings(rising.map(b=>({...b,v:0}))).at(-1);
  a.ok(Number.isNaN(m.votes[13]));
  a.equal(m.MAs,m.votes.slice(0,15).filter(Number.isFinite).reduce((s,x)=>s+x,0)/14);
});
for (const [tf,step] of Object.entries(T.intervals)) test('Rolling history, pagination and candle confirmation '+tf,async()=>{
  const t0=Date.UTC(2025,0,1);
  let bars=Array.from({length:3102},(_,i)=>[t0+i*step,'100','103','98','102','20',t0+(i+1)*step-1]);
  const q=async (path,p)=>{
    a.equal(path,'klines');a.equal(p.symbol,'ETHUSDT');a.equal(p.interval,tf);
    return bars.filter(row=>row[0]<=p.endTime).slice(-p.limit);
  };
  const m=await T.sync(q,tf,null,bars[3100][0]+1);
  a.equal(m.b.length,3000);a.equal(m.live,true);
  bars[3100][4]='101';
  const next=await T.sync(q,tf,m,bars[3101][0]+5);
  a.equal(next.b.length,3001);a.equal(next.b.at(-2).c,101);
  a.equal(m.b.at(-1).c,102);
  a.equal(next.b[0].t,m.b[0].t);
  bars.splice(130,1);
  await a.rejects(T.sync(q,tf,null,bars.at(-1)[0]+2),/пропущены/);
});
test('Long research history loads the requested range without changing the rolling window',async()=>{
  const step=T.intervals['1h'],t0=Date.UTC(2025,0,1),count=2501;
  const bars=Array.from({length:count},(_,i)=>[t0+i*step,100,103,98,102,20,t0+(i+1)*step-1]);
  const calls=[];
  const q=async(path,p)=>{
    calls.push({...p});
    return bars.filter(row=>row[0]<=p.endTime).slice(-p.limit);
  };
  const now=bars.at(-1)[0]+1;
  const archive=await T.history(q,'1h',now,count);
  a.equal(archive.b.length,count);
  a.equal(archive.b[0].t,t0);
  a.equal(archive.b.at(-1).t,bars.at(-1)[0]);
  a.deepEqual(calls.map(x=>x.limit).sort((x,y)=>y-x),[1000,1000,501]);
  const rolling=await T.sync(q,'1h',null,now);
  a.equal(rolling.b.length,2501);
  a.equal(archive.b.length,count);
});
