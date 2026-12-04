const fs = require('node:fs');
const read = name => fs.readFileSync(__dirname+'/'+name, 'utf8');
const html=read('view.html').replace('/* CORE */',()=>read('core.js')).replace('/* APP */',()=>read('app.js'));
fs.writeFileSync(__dirname+'/ETHUSDT.html',html);
