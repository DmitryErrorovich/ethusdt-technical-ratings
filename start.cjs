// Optional local viewer if the browser restricts cross-origin file requests.
// Node.js 20+, no packages. Binds to loopback and forwards only ETHUSDT public quotes.
const http=require('node:http');
const fs=require('node:fs');
const {execFile}=require('node:child_process');
const url='http://127.0.0.1:8765';
const page=fs.readFileSync(__dirname+'/ETHUSDT.html');
const server=http.createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  const reject=(code)=>res.writeHead(code).end();
  if(req.headers.host!=='127.0.0.1:8765'||req.method!=='GET'||
     (req.headers.origin&&req.headers.origin!==url))return reject(403);
  try {
    const {pathname,searchParams:q}=new URL(req.url,url);
    if(pathname==='/')return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','X-Frame-Options':'DENY'}).end(page);
    if(!['/api/v3/klines','/api/v3/time','/api/v3/exchangeInfo'].includes(pathname))return reject(404);
    if(req.headers['sec-fetch-site']==='cross-site')return reject(403);
    const args=new URLSearchParams();
    if(!pathname.endsWith('/time'))args.set('symbol','ETHUSDT');
    if(pathname.endsWith('klines')){
      const interval=q.get('interval'),limit=Number(q.get('limit')),endTime=Number(q.get('endTime'));
      if(!['15m','1h','4h'].includes(interval)||!Number.isInteger(limit)||limit<1||limit>1000||
         !Number.isSafeInteger(endTime)||endTime<=0)return reject(400);
      for(const k of ['interval','limit','endTime'])args.set(k,q.get(k));
    }
    const response=await fetch('https://data-api.binance.vision'+pathname+'?'+args,
      {signal:AbortSignal.timeout(11000),redirect:'error'});
    const payload=await response.text();
    if(response.headers.get('Retry-After'))res.setHeader('Retry-After',response.headers.get('Retry-After'));
    res.writeHead(response.status,{'Content-Type':'application/json','X-Content-Type-Options':'nosniff'}).end(payload);
  }catch{reject(502)}
});
server.on('error',e=>{console.error('Не удалось запустить локальный сервер.',e.message);process.exitCode=1});
server.listen(8765,'127.0.0.1',()=>{
  console.log('Открой '+url+' в браузере. Для остановки нажми Ctrl+C.');
  if(process.platform==='darwin')execFile('open',[url],()=>{});
  if(process.platform==='win32')execFile('explorer.exe',[url],()=>{});
});
