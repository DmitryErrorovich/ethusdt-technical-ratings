// SPDX-License-Identifier: MPL-2.0
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {randomBytes} = require('node:crypto');
const {createInterface} = require('node:readline/promises');
const {Writable} = require('node:stream');
const dir = path.join(os.homedir(), '.ethusdt-technical-ratings');
const validToken = s => typeof s === 'string' && /^\d+:[\w-]{20,}$/.test(s);
const groups = {All:'Все индикаторы', MAs:'Скользящие средние', Oscillators:'Осцилляторы'};

function store(directory=dir) {
  fs.mkdirSync(directory, {recursive:true, mode:0o700});
  const info = fs.lstatSync(directory);
  if (!info.isDirectory() || (process.platform!=='win32' && (info.mode & 0o077))) {
    throw Error('Для папки настроек нужны права 700.');
  }
  return {
    read(name) {
      try {return JSON.parse(fs.readFileSync(path.join(directory,name), 'utf8'))}
      catch(e) {
        if (e.code==='ENOENT') return null;
        throw Error('Не удалось прочитать '+name+'. Проверь файл в '+directory);
      }
    },
    write(name,value) {
      const file=path.join(directory,name), temp=file+'.'+randomBytes(8).toString('hex')+'.tmp';
      try {
        fs.writeFileSync(temp, JSON.stringify(value), {flag:'wx',mode:0o600});
        fs.renameSync(temp,file);
      } finally { fs.rmSync(temp,{force:true}) }
    }
  };
}

// Never forward raw network errors or response bodies: the URL contains the bot token.
function client(token, request=fetch) {
  if (!validToken(token)) throw Error('Проверь формат токена BotFather.');
  return async (method, params={}) => {
    let res,data;
    try {
      res=await request('https://api.telegram.org/bot'+token+'/'+method, {
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(params),redirect:'error',signal:AbortSignal.timeout(22000)
      });
      data=await res.json();
    } catch {throw Error('Нет ответа от Telegram. Проверь соединение.')}
    if (!res.ok || !data?.ok) {
      const code=Number(data?.error_code)||res.status;
      const tip = {401:'Проверь токен бота.',404:'Проверь токен бота.',
        403:'Разблокируй бота в личном чате.',409:'Используй отдельного бота без webhook или другого приложения.',
        429:'Telegram временно ограничил частоту запросов.'}[code]||'Проверь настройки.';
      throw Object.assign(Error('Telegram '+code+'. '+tip),
        {code,wait:Math.max(0,Number(data?.parameters?.retry_after)||0)*1000});
    }
    return data.result;
  };
}

function recipient(updates,nonce) {
  for (const {message:m} of updates) {
    if (m?.chat?.type==='private' && !m.from?.is_bot &&
        m.from?.id===m.chat.id && Number.isSafeInteger(m.chat.id) && m.chat.id>0 &&
        !m.forward_origin && m.text==='/start '+nonce) return m.chat;
  }
}
async function ask(prompt, hidden=false) {
  if (!process.stdin.isTTY) throw Error('Для настройки открой обычный терминал.');
  const silent=new Writable({write(chunk,encoding,next){next()}});
  const rl=createInterface({input:process.stdin,output:hidden?silent:process.stdout,
    terminal:true,historySize:0});
  rl.once('SIGINT',()=>process.exit(130));
  const ctrl=new AbortController();
  rl.once('close',()=>ctrl.abort());
  try {
    if (hidden) process.stdout.write(prompt);
    return (await rl.question(hidden?'':prompt,{signal:ctrl.signal})).trim();
  } finally {
    rl.close();
    if (hidden) console.log();
  }
}

async function setup(db,reset=false,prompt=ask,connect=client) {
  const saved=reset?null:db.read('telegram.json');
  if(saved) {
    if (!validToken(saved.token) || !Number.isSafeInteger(saved.chat) || saved.chat<=0 ||
        !Object.hasOwn(groups,saved.group) || !saved.id) throw Error('Запусти node start.cjs --setup заново.');
    return saved;
  }
  console.log('Создай отдельного бота через /newbot в @BotFather. Настройки будут сохранены в '+dir);
  const token=await prompt('Вставь токен и нажми Enter (ввод скрыт) → ',true);
  const tg=connect(token);
  const {username}=await tg('getMe');
  if(!/^[a-z0-9_]{3,64}$/i.test(username)) throw Error('Не удалось определить имя бота.');
  if ((await tg('getWebhookInfo')).url) throw Error('У бота уже настроен webhook. Создай отдельного бота.');
  const select=await prompt('Индикаторы для всех интервалов · 1 Все [Enter] · 2 Средние · 3 Осцилляторы → ');
  const group={'1':'All','2':'MAs','3':'Oscillators'}[select||'1'];
  if(!Object.hasOwn(groups,group)) throw Error('Допустимы номера 1, 2 или 3.');
  const nonce=randomBytes(18).toString('hex');
  console.log('Открой ссылку и нажми Start в Telegram. Не пересылай её.\nhttps://t.me/'+username+'?start='+nonce);
  console.log('Если Start не появился, отправь боту @'+username+' сообщение /start '+nonce);
  let offset,chat;
  const until=Date.now()+300000;
  while(!chat && Date.now()<until) {
    const updates=await tg('getUpdates',{offset,timeout:15,allowed_updates:['message']});
    chat=recipient(updates,nonce);
    if (updates.length) offset=updates.at(-1).update_id+1;
  }
  if (!chat) throw Error('Время привязки истекло. Запусти настройку заново.');
  const name=chat.username?'@'+chat.username:String(chat.first_name||'').replace(/[^\p{L}\p{N} ]/gu,'');
  const yes=await prompt('Это твой чат '+name+' (ID '+chat.id+')? Отправить тест и включить сигналы? [y/N] → ');
  if (!['y','yes','да'].includes(yes.toLowerCase())) throw Error('Привязка отменена.');
  await tg('sendMessage',{chat_id:chat.id,text:
    '✅ Тест связи · ETHUSDT · Binance Spot\nИнтервалы 15 мин, 1 ч и 4 ч. '+groups[group]+'.\nВиртуальные входы, выходы и развороты поступают, пока на компьютере работает монитор.'});
  const config={token,chat:chat.id,group,id:randomBytes(12).toString('hex')};
  db.write('telegram.json',config);
  return config;
}
module.exports={setup,store,client,recipient,groups};
