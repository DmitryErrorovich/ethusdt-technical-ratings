const fs = require('node:fs');
const read = name => fs.readFileSync(__dirname+'/'+name, 'utf8');
const lab=read('lab-model.js').replace('/* LAB_MODEL */null',()=>read('lab-v28.json').trim());
const html=read('view.html')
  .replace('/* SITUATION_CSS */',()=>read('situation.css'))
  .replace('<!-- SITUATION -->',()=>read('situation.html'))
  .replace('/* LAB_CSS */',()=>read('lab.css'))
  .replace('<!-- LAB_PANEL -->',()=>read('lab.html'))
  .replace('/* CORE */',()=>read('core.js')).replace('/* APP */',()=>lab+'\n'+read('lab-ui.js')+'\n'+read('trend.js')+'\n'+read('triangles.js')+'\n'+read('levels.js')+'\n'+read('links.js')+'\n'+read('entry-stats.js')+'\n'+read('review-data.js')+'\n'+read('review-ui.js')+'\n'+read('touch-data.js')+'\n'+read('signal-now.js')+'\n'+read('signal-now-ui.js')+'\n'+read('touch-ui.js')+'\n'+read('situation.js')+'\n'+read('situation-path.js')+'\n'+read('situation-pin.js')+'\n'+read('situation-minute.js')+'\n'+read('situation-route.js')+'\n'+read('situation-brief.js')+'\n'+read('situation-ui.js')+'\n'+read('app.js'));
fs.writeFileSync(__dirname+'/ETHUSDT.html',html);
if(process.argv.includes('--web')){
  const out=__dirname+'/dist';
  fs.mkdirSync(out,{recursive:true});
  const cfg=require('./cloud.cjs').settings(process.env);
  // Only a whitelisted group or the disabled flag reaches the browser.
  const mode=cfg?.group||'off';
  const nav=page=>read('market/nav.html').replace('data-page="'+page+'"','aria-current="page"');
  const web=html.replace('<html lang="ru">','<html lang="ru" data-cloud="'+mode+'">')
    .replace('</style>',()=>read('market/nav.css')+'\n'+read('market/overlay.css')+'\n</style>')
    .replace('<!-- STRUCTURE_PANEL -->',()=>read('market/overlay.html'))
    .replace('</head>',()=>'<script>\n'+read('market/overlay.js')+'\n</script>\n</head>')
    .replace('<main id="viewer">',()=>'<main id="viewer">'+nav('ratings'));
  fs.writeFileSync(out+'/index.html',web);
  fs.writeFileSync(out+'/market.html',read('market/index.html').replace('<!-- navigation -->',()=>nav('market')));
  fs.writeFileSync(out+'/market.css',read('market/nav.css')+read('market/ui.css'));
  fs.writeFileSync(out+'/market.js',read('market/ui.js'));
  fs.writeFileSync(__dirname+'/cloud-build.json',JSON.stringify({built:Date.now()}));
  if(process.env.VERCEL==='1'){
    import('@vercel/queue').then(({QueueClient})=>{
      const q=new QueueClient({region:'fra1'});
      if(!q.send||!q.handleNodeCallback)throw Error('Incompatible queue SDK');
    }).catch(()=>{console.error('Check @vercel/queue installation');process.exitCode=1});
  }
}
