import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, host } from './desk-fixture.js';

const secret = 'fixture-only-'.repeat(3);
const owner = 42;
const user = {id:owner,is_bot:false};
const chat = {type:'private',id:owner};
const msg = (text,extra={}) => ({message:{chat,from:user,date:100,message_id:1,text,...extra}});
const tap = (data,from=user) => ({callback_query:{data,id:'button',from,
  message:{chat,from:{is_bot:true,id:99},message_id:7}}});

async function setup(t, config = { TG_OWNER_ID:String(owner), TG_WEBHOOK_SECRET:secret }) {
  const calls = [];
  const app = await fixture('on', req => {
    calls.push(req.url);
    return new Response(null,{status:500});
  }, config);
  t.after(async () => {
    await app.close();
    assert.deepEqual(calls,[]);
  });
  const send = async (id,update,key=secret) => {
    const body = JSON.stringify({update_id:id,...update});
    const result = await app.request('/telegram',{method:'POST',body,headers:{
      'Content-Type':'application/json','X-Telegram-Bot-Api-Secret-Token':key,
      'Content-Length':String(Buffer.byteLength(body))
    }});
    assert.equal(result.status, key !== secret ? 403 : !config.TG_OWNER_ID ? 404 : 200);
    const raw = await result.text();
    return raw ? JSON.parse(raw) : null;
  };
  const editor = async () => {
    const response = await app.request('/brief');
    const cookie = response.headers.get('set-cookie').split(';')[0];
    const page = await response.text();
    assert.doesNotMatch(page,/Новый редактор|MacBook/);
    await app.approve(page.match(/<code>([0-9a-f]{64})<\/code>/)[1]);
    const brief = async () => (await app.request('/brief',{headers:{cookie}})).text();
    const revision = (await brief()).match(/name="revision" value="([a-f0-9]+)"/)[1];
    const submit = (action,rows=[]) => {
      const body = new URLSearchParams({action,rows:JSON.stringify(rows),revision}).toString();
      return app.request('/brief',{method:'POST',body,headers:{cookie,origin:host,
        'Content-Type':'application/x-www-form-urlencoded','Content-Length':String(body.length)}});
    };
    return {brief,submit};
  };
  return {...app,send,editor};
}

test('disabled without private bindings',async t=>{
  const {send} = await setup(t,{});
  assert.equal(await send(1,msg('/status')),null);
});

test('malformed, unsupported and oversized webhook payloads leave no receipts',async t=>{
  const {request,db} = await setup(t);
  const post = (body,type='application/json') => request('/telegram',{method:'POST',body,
    headers:{'Content-Type':type,'X-Telegram-Bot-Api-Secret-Token':secret}});
  assert.equal((await post('{')).status,400);
  assert.equal((await post('{}','text/plain')).status,415);
  assert.equal((await post('x'.repeat(131073))).status,413);
  assert.equal((await db.prepare('SELECT count(*) n FROM handled').first()).n,0);
});

test('wrong secret, wrong sender, wrong chat and group callbacks cannot reach owner data',async t=>{
  const {db,send} = await setup(t);
  await send(1,msg('/pause'),'x'.repeat(secret.length));
  for (const bad of [{from:{id:99}},{chat:{type:'private',id:99}},{chat:{...chat,type:'group'}},
    {business_connection_id:'x'}]) assert.equal(await send(2,msg('/pause',bad)),null);
  assert.equal(await send(3,tap('vote:1:1:like',{id:99})),null);
  const group = tap('vote:1:1:like');
  group.callback_query.message.chat = {type:'supergroup',id:-99};
  assert.equal(await send(3,group),null);
  assert.equal((await db.prepare('SELECT count(*) n FROM handled').first()).n,0);
  assert.equal((await db.prepare('SELECT paused FROM controls').first()).paused,0);
  const a = await send(4,msg('/start'));
  assert.doesNotMatch(a.text,/\p{Script=Cyrillic}/u);
  assert.equal(a.method,'sendMessage');
  assert.equal(a.chat_id,owner);
  assert.equal(a.protect_content,false);
});

test('forwarded commands become leads, links deduplicate, text excerpts stay inert',async t=>{
  const {db,send,editor} = await setup(t);
  const forwarded = msg('/pause',{forward_origin:{type:'hidden_user'}});
  const replies = await Promise.all([send(1,forwarded),send(1,forwarded)]);
  assert.equal(replies.filter(Boolean).length,1);
  assert.match((await send(2,forwarded)).text,/Already/);
  const link = {type:'text_link',url:'https://demo.example/item?utm_source=x'};
  await send(3,msg(undefined,{caption:'Новый редактор',caption_entities:[link]}));
  assert.match((await send(4,msg('https://demo.example/item'))).text,/Already/);
  await send(5,msg('Канал',{forward_origin:{type:'channel',chat:{username:'sample_news'},message_id:20}}));
  assert.equal((await db.prepare('SELECT count(*) n FROM leads').first()).n,3);
  assert.equal((await db.prepare('SELECT paused FROM controls').first()).paused,0);
  const {brief} = await editor();
  const data = await brief();
  assert.match(data,/Новый редактор/);
  assert.match(data,/t\.me\/sample_news\/20/);
  assert.doesNotMatch(data,/urn:curio:|utm_source/);
});

test('pause blocks new editorial work, accepts leads and ignores a delayed resume',async t=>{
  const {send,editor} = await setup(t);
  const {submit,brief} = await editor();
  assert.match((await send(11,msg('/pause',{message_id:11}))).text,/paused/);
  await send(10,msg('/resume',{message_id:10}));
  assert.match(await brief(),/Paused/);
  assert.equal((await submit('collect')).status,423);
  assert.equal((await submit('batch')).status,423);
  assert.match((await send(12,msg('https://demo.example/x'))).text,/Queued/);
  assert.match((await send(13,msg('/resume',{message_id:13}))).text,/enabled/);
  assert.equal((await submit('batch')).status,303);
  assert.equal(await send(11,msg('/pause',{message_id:11})),null);
  assert.match((await send(14,msg('/status'))).text,/enabled/);
  assert.match((await send(15,msg('/sources'))).text,/arXiv/);
});

test('temporary interests are private, expire, and can be removed',async t=>{
  const {send,db,editor} = await setup(t);
  await send(1,msg('/watch 7d MacBook'));
  await send(2,msg('/watch 30d MacBook'));
  assert.match((await send(3,msg('/profile'))).text,/MacBook/);
  const {brief} = await editor();
  assert.match(await brief(),/MacBook/);
  assert.equal((await db.prepare('SELECT count(*) n FROM interests').first()).n,1);
  await db.prepare('UPDATE interests SET expires=0').run();
  assert.doesNotMatch(await brief(),/MacBook/);
  await send(4,msg('/watch MacBook'));
  assert.doesNotMatch((await send(5,msg('/forget_1'))).text,/MacBook/);
});

test('one current rating per dimension per draft version, optional, reversible, no repeat sends',async t=>{
  const {db,send,editor} = await setup(t);
  await send(1,msg('Новый редактор https://demo.example/editor'));
  const {brief,submit} = await editor();
  const draft = { id:1,version:0,state:'draft',event:'editor-v2',reason:'New feature',
    body:'🛠 **Новый редактор**\nПоддерживает локальный запуск.',evidence:'https://demo.example/editor' };
  assert.equal((await submit('batch',[draft])).status,303);
  assert.match((await send(2,msg('/drafts'))).text,/\/draft_1/);
  const preview = await send(3,msg('/draft_1'));
  assert.match(preview.text,/Новый редактор/);
  const keys = preview.reply_markup.inline_keyboard;
  assert.match(preview.text,/Private preview/);
  assert.doesNotMatch(JSON.stringify(keys),/\p{Script=Cyrillic}/u);
  assert.equal(keys[0][0].url,draft.evidence);
  const count = async () => (await db.prepare('SELECT count(*) n FROM feedback').first()).n;
  assert.equal(await count(),0);
  const vote = tap(keys[1][0].callback_data);
  assert.equal((await send(4,vote)).method,'answerCallbackQuery');
  assert.equal(await send(4,vote),null);
  await send(5,tap(keys[1][1].callback_data));
  await send(6,tap(keys[2][0].callback_data));
  await send(7,tap(keys[2][1].callback_data));
  assert.equal(await count(),3);
  assert.match(await brief(),/rewrite/);
  assert.doesNotMatch(await brief(),/love/);
  assert.match((await send(8,msg('/stats'))).text,/Useful/);
  await send(9,tap(keys[3].find(k=>k.text==='Clear ratings').callback_data));
  assert.equal(await count(),0);
  assert.equal((await submit('batch',[{...draft,version:1}])).status,303);
  assert.match((await send(10,vote)).text,/Refresh/);
  assert.equal(await count(),0);
  assert.match((await send(11,msg('/missed'))).text,/No skipped/);
});


test('a legacy hold can be rated, explained and reconsidered without changing the saved decision',async t=>{
  const {send,db,editor} = await setup(t);
  const url = 'https://forum.example/item';
  await send(1,msg(url));
  const {submit,brief} = await editor();
  const hold = {id:1,version:0,state:'hold',reason:'Offline demo. Check device requirements.'};
  assert.equal((await submit('batch',[hold])).status,303);
  const card = await send(2,msg('/missed'));
  assert.equal(card.protect_content,false);
  assert.match(card.text,/On hold · #1\n\nOffline demo\.\n\nCheck device/);
  const [[original],[agree,worth],[again,explain],[clear]] = card.reply_markup.inline_keyboard;
  assert.equal(original.url,url);
  assert.match((await send(3,msg('/examples'))).text,/No selection/);
  assert.equal(await send(4,tap(worth.callback_data,{id:333})),null);
  const choose = id => send(id,tap(worth.callback_data));
  assert.match((await choose(6)).text,/Worth posting/);
  assert.equal(await choose(6),null);
  assert.match((await send(5,tap(agree.callback_data))).text,/Refresh/);
  const why = explain.copy_text.text;
  assert.equal(why.trim(),'/why_1_1');
  assert.match((await send(7,msg(why+'x'.repeat(301)))).text,/300/);
  await send(8,msg(why+'Forwarded opinion',{forward_origin:{type:'hidden_user'}}));
  assert.doesNotMatch((await send(9,msg('/examples'))).text,/Forwarded/);
  assert.match((await send(10,msg(why+'The demo matters <script>'))).text,/saved/);
  assert.match((await send(11,msg('/profile'))).text,/Worth posting\nThe demo matters/);
  assert.match(await brief(),/The demo matters &lt;script&gt;/);
  assert.doesNotMatch(await brief(),/The demo matters <script>/);
  assert.match(await brief(),/reconsider&quot;:\[\]/);
  await send(12,tap(again.callback_data));
  assert.match(await brief(),/reconsider&quot;:\[\{&quot;id&quot;:1/);
  assert.equal((await db.prepare('SELECT state FROM leads WHERE id=1').first()).state,'hold');
  assert.match((await send(13,msg('/missed'))).text,/Review requested/);
  await send(14,tap(clear.callback_data));
  assert.doesNotMatch((await send(15,msg('/missed'))).text,/Review requested|The demo matters|Worth posting/);
  assert.match((await send(16,msg('/examples'))).text,/No selection/);
  await choose(17);
  await send(18,tap(again.callback_data));
  const draft = {id:1,version:1,state:'draft',event:'demo-device',reason:'Confirmed test device',
    body:'🛠 **Тест на телефоне**\nДемо работает без сети.', evidence:'https://demo.example/proof'};
  assert.equal((await submit('batch',[draft])).status,303);
  assert.match(await brief(),/reconsider&quot;:\[\]/);
  assert.match((await send(19,msg('/drafts'))).text,/Тест на телефоне/);
  for (const [i,button] of [agree,clear,again].entries())
    assert.match((await send(20+i,tap(button.callback_data))).text,/Refresh/);
  assert.match((await send(23,msg(why+'Old note'))).text,/Refresh/);
  assert.match((await send(24,msg('/examples'))).text,/Worth posting/);
  assert.match((await send(25,msg('/missed'))).text,/No skipped/);
});

test('skip cards show evidence, page between decisions and omit internal text links',async t=>{
  const {send,editor} = await setup(t);
  const {submit,brief} = await editor();
  await send(1,msg('Excerpt',{forward_origin:{type:'hidden_user'}}));
  await send(2,msg('https://forum.example/b'));
  const skip = {id:2,version:0,state:'skip',reason:'Old report',headline:'Mobile release',
    evidence:'https://demo.example/news?utm_medium=forum'};
  assert.equal((await submit('batch',[{...skip,evidence:'javascript:bad'}])).status,400);
  assert.equal((await submit('batch',[{...skip,headline:'x'.repeat(161)}])).status,400);
  const rows = [{id:1,version:0,state:'hold',reason:'Find a primary source'},skip];
  assert.equal((await submit('batch',rows)).status,303);
  assert.equal((await submit('batch',rows)).status,303);
  const card = await send(3,msg('/missed'));
  assert.match(card.text,/Skipped · #2\n\nMobile release/);
  assert.match(card.text,/\/missed_2/);
  const [links,[agree,worth],[again]] = card.reply_markup.inline_keyboard;
  assert.deepEqual(links.map(x=>x.url),['https://forum.example/b','https://demo.example/news']);
  const next = await send(4,msg('/missed_2'));
  assert.match(next.text,/Excerpt/);
  assert.doesNotMatch(JSON.stringify(next),/urn:curio:|"url":/);
  await send(5,tap(worth.callback_data));
  await send(6,tap(agree.callback_data));
  await send(7,msg('/pause'));
  await send(8,tap(again.callback_data));
  assert.equal((await submit('batch',[{...skip,version:1}])).status,423);
  assert.match(await brief(),/Good decision/);
  assert.match(await brief(),/Mobile release/);
  assert.doesNotMatch((await send(9,msg('/examples'))).text,/Worth posting/);
  assert.match((await send(10,msg('/status'))).text,/Skipped · 1/);
});


test('draft ratings are visible, current on demand and isolated by revision',async t=>{
  const {db,send,editor} = await setup(t);
  await send(1,msg('https://demo.example/item'));
  const {submit} = await editor();
  const draft = { id:1,version:0,state:'draft',event:'tool-offline',reason:'Offline mode',
    body:'🛠 **Offline mode**\nTry it on a laptop.',evidence:'https://demo.example/item' };
  assert.equal((await submit('batch',[draft])).status,303);
  const card = await send(2,msg('/draft_1'));
  const keys = card.reply_markup.inline_keyboard.flat();
  const click = label=>tap(keys.find(b=>b.text===label).callback_data);
  const show = click('My ratings');
  const clear = click('Clear ratings');
  const checks = r=>r.reply_markup.inline_keyboard.flat().filter(b=>b.text.startsWith('✓')).map(b=>b.text);
  assert.deepEqual(checks(card),[]);
  assert.match((await send(3,show)).text,/No ratings yet/);
  const first = await send(4,click('❤️ Love it'));
  assert.equal(first.show_alert,false);
  const second = await send(5,click('✍️ Rewrite'));
  assert.equal(second.text,'Saved · ❤️ Love it · ✍️ Rewrite');
  const live = await send(6,show);
  assert.equal(live.show_alert,true);
  assert.match(live.text,/❤️ Love it · ✍️ Rewrite/);
  assert.equal(await send(6,show),null);
  const refreshed = await send(7,msg('/draft_1'));
  assert.deepEqual(checks(refreshed),['✓ ❤️ Love it','✓ ✍️ Rewrite']);
  assert.match(refreshed.text,/❤️ Love it · ✍️ Rewrite/);
  assert.match((await send(8,msg('/drafts'))).text,/❤️ Love it · ✍️ Rewrite/);
  await send(9,click('👍 Useful'));
  assert.deepEqual(checks(await send(10,msg('/draft_1'))),['✓ 👍 Useful','✓ ✍️ Rewrite']);
  assert.doesNotMatch((await send(11,show)).text,/Love it/);
  assert.equal((await submit('batch',[{...draft,version:1}])).status,303);
  assert.match((await send(12,show)).text,/Draft changed/);
  assert.match((await send(13,clear)).text,/Draft changed/);
  assert.deepEqual(checks(await send(14,msg('/draft_1'))),[]);
  assert.doesNotMatch((await send(15,msg('/drafts'))).text,/Useful|Rewrite/);
  assert.equal((await db.prepare('SELECT count(*) n FROM feedback WHERE version=1').first()).n,2);
});

test('trial status is private, empty reviews count once per hour, manual polling stays off',async t=>{
  const start = new Date();
  start.setUTCMinutes(0,0,0);
  const {send,editor} = await setup(t,{TG_OWNER_ID:String(owner),TG_WEBHOOK_SECRET:secret,
    CURIO_TRIAL_UTC:start.toISOString()});
  const {brief,submit} = await editor();
  assert.match(await brief(),/Timed collection active/);
  assert.equal((await submit('collect')).status,403);
  assert.equal((await submit('batch',[])).status,303);
  assert.equal((await submit('batch',[])).status,303);
  assert.equal(await send(1,msg('/trial',{from:{id:99}})),null);
  assert.match((await send(2,msg('/trial'))).text,/Saved batches · 1   Quiet · 1/);
  assert.match((await send(3,msg('/status'))).text,/Collection setting · on/);
});

test('ranked drafts reach only the private shortlist, with versioned feedback and no outbound requests',async t=>{
  const {db,send,editor} = await setup(t);
  await send(1,msg('https://demo.example/clip'));
  const {submit} = await editor();
  const rank = {verified:true, wow:5,usefulness:5,relevance:5,novelty:5,presentation:5,
    occurred:new Date(Math.floor(Date.now()/1000)*1000).toISOString().replace('.000Z','Z'),
    need:'video',asset:'video',rights:'https://demo.example/terms',
    preview:{mime:'video/mp4',bytes:30000,credit:'Example Lab'}};
  const draft = {id:1,version:0,state:'draft',event:'demo-release',reason:'Visible improvement',
    body:'🎬 **Видео**\nНовый режим.',evidence:'https://demo.example/proof',media:'https://demo.example/movie',rank};
  assert.equal((await submit('batch',[{...draft,rank:{...rank,wow:9}}])).status,400);
  assert.equal((await submit('batch',[draft])).status,303);
  assert.equal((await submit('batch',[draft])).status,303);
  assert.equal((await db.prepare('SELECT count(*) n FROM draft_rank').first()).n,1);
  // Fixed midday clock for the simulation. The webhook also runs against the actual clock.
  const {today} = await import('../curio/selection.js');
  const midday = Date.parse('2026-03-01T09:00:00Z')/1000;
  const report = () => today(db,midday);
  const card = await send(2,msg('/draft_1'));
  assert.match(card.text,/100\/100 · video preview/);
  assert.equal(card.reply_markup.inline_keyboard[0][2].url,rank.rights);
  assert.equal(await send(3,msg('/today',{from:{id:99}})),null);
  const result = await send(4,msg('/today'));
  assert.match(result.text,/Curio · Today/);
  assert.equal(result.chat_id,owner);
  await db.prepare('UPDATE leads SET reviewed=?').bind(midday).run();
  await db.prepare('UPDATE draft_rank SET details=?').bind(JSON.stringify({...rank,occurred:'2026-03-01T08:00:00Z'})).run();
  assert.match(await report(),/\/draft_1 · Видео/);
  assert.match(await report(),/Preview \/media_1_1/);
  await send(5,tap('vote:1:1:dislike'));
  assert.doesNotMatch(await report(),/\/draft_1/);
  await send(6,tap('vote:1:1:like'));
  assert.match(await report(),/12:00/);
  await send(7,tap('vote:1:1:repeat'));
  assert.doesNotMatch(await report(),/\/draft_1/);
  await send(8,tap('vote:1:1:clear'));
  await send(9,msg('/pause'));
  assert.match(await report(),/Paused · Preview only/);
  assert.doesNotMatch(await report(),/12:00/);
  await send(10,msg('/resume',{message_id:2}));
  assert.equal((await submit('batch',[{...draft,version:1,rank:undefined}])).status,303);
  assert.match((await send(11,msg('/today'))).text,/1 unranked/);
  assert.doesNotMatch((await send(12,msg('/draft_1'))).text,/video preview/);
});

test('native private media, formatting, owner-only commands, stale versions and link fallback',async t=>{
  const {send,editor} = await setup(t);
  const {submit} = await editor();
  await send(1,msg('https://demo.example/launch'));
  const base = {id:1,state:'draft',event:'demo-launch',reason:'New capability',
    body:'🎬 **Новый 🎥 режим**\nТест <b> & _ *',evidence:'https://demo.example/launch'};
  const common = {verified:true, wow:5,usefulness:5,relevance:5,novelty:5,presentation:5,
    occurred:'2026-03-01T08:00:00Z',rights:'https://demo.example/terms'};
  const cases = [
    ['video','video/mp4','sendVideo','video'],
    ['image','image/jpeg','sendPhoto','photo'],
    ['audio','audio/mpeg','sendAudio','audio']
  ];
  let id = 1;
  for (const [version,[asset,mime,method,field]] of cases.entries()) {
    const rank = {...common,need:asset,asset,preview:{bytes:4500,mime,credit:'Example Lab',
      chat_id:999,method:'sendDocument'}};
    const media = 'https://demo.example/' + asset;
    const draft = {...base,version,media,rank};
    if (version === 1) draft.body += 'Слово '.repeat(300);
    assert.equal((await submit('batch',[draft])).status,303);
    const command = '/media_1_' + (version+1);
    const card = await send(++id,msg('/draft_1'));
    assert.equal(card.method,'sendMessage');
    assert.ok(card.text.includes(command));
    const extract = (text,e) => text.slice(e.offset,e.offset+e.length);
    assert.equal(extract(card.text,card.entities.find(e=>e.type==='bold')),'Новый 🎥 режим');
    assert.equal(await send(++id,msg(command,{from:{id:99}})),null);
    assert.equal(await send(++id,msg(command,{chat:{type:'group',id:owner}})),null);
    assert.equal((await send(++id,msg(command,{forward_origin:{type:'user'}}))).method,'sendMessage');
    const sample = await send(++id,msg(command));
    assert.equal(sample.method,method);
    assert.equal(sample[field],media);
    assert.equal(sample.chat_id,owner);
    assert.equal(sample.protect_content,true);
    assert.equal(sample.parse_mode,undefined);
    assert.equal(sample.link_preview_options,undefined);
    assert.equal(sample.text,undefined);
    assert.ok(sample.caption.length<=1024);
    assert.equal(extract(sample.caption,sample.caption_entities.find(e=>e.type==='bold')),'Новый 🎥 режим');
    assert.match(sample.caption,/Credit · Example Lab/);
    if (version===1) assert.doesNotMatch(sample.caption,/Слово/);
    else assert.ok(sample.caption.includes('Тест <b> & _ *'));
    assert.deepEqual(sample.reply_markup,card.reply_markup);
    assert.equal(await send(id,msg(command)),null);
    if (version) assert.match((await send(++id,msg('/media_1_1'))).text,/Draft changed/);
    const vote = sample.reply_markup.inline_keyboard[1][0].callback_data;
    assert.match((await send(++id,tap(vote))).text,/Love it/);
  }
  const link = {...common,rights:null,need:'video',asset:'link'};
  assert.equal((await submit('batch',[{...base,version:3,media:'https://demo.example/watch',rank:link}])).status,303);
  const fallback = await send(++id,msg('/media_1_4'));
  assert.equal(fallback.method,'sendMessage');
  assert.match(fallback.text,/No inline sample/);
  assert.doesNotMatch(fallback.text,/\/media_/);
  assert.equal(fallback.reply_markup.inline_keyboard[0][1].url,'https://demo.example/watch');
});

test('provider wait is visible privately without exposing validators or marking an attempt',async t=>{
  const {db,send} = await setup(t);
  await db.prepare("INSERT INTO source_delays VALUES('github',unixepoch()+3600,1)").run();
  assert.equal(await send(1,msg('/sources',{from:{id:99}})),null);
  const response = await send(2,msg('/sources'));
  assert.equal(response.text.match(/Provider wait until/g).length,3);
  assert.equal(response.text.match(/Never checked/g).length,4);
  assert.doesNotMatch(response.text.split('arXiv')[1],/Provider wait/);
  assert.equal((await db.prepare("SELECT count(*) n FROM sources").first()).n,0);
});

test('pairing requires direct owner confirmation, has a fixed expiry and supports revocation',async t=>{
  const {request,send,db}=await setup(t);
  const first=await request('/brief');
  const cookie=first.headers.get('set-cookie').split(';')[0];
  const id=(await first.text()).match(/<code>([0-9a-f]{64})<\/code>/)[1];
  const visit=()=>request('/brief',{headers:{cookie}});
  const pair='/pair '+id;
  assert.equal(await send(1,msg(pair,{from:{id:99}})),null);
  await send(2,msg(pair,{forward_origin:{type:'user'}}));
  assert.equal((await db.prepare('SELECT count(*) n FROM editor_requests').first()).n,0);
  const key=async n=>(await send(n,msg(pair))).reply_markup.inline_keyboard[0][1].callback_data;
  const old=await key(3),current=await key(4);
  assert.match((await send(5,tap(old))).text,/expired/);
  assert.equal(await send(6,tap(current,{id:99})),null);
  assert.match(await (await visit()).text(),/Approval required/);
  assert.match((await send(7,tap(current))).text,/Approved for 365/);
  const ttl=async()=>db.prepare('SELECT expires,expires-unixepoch() AS seconds FROM editors').first();
  const grant=await ttl();
  assert.ok(grant.seconds<=31536000 && grant.seconds>31535900);
  const next=await visit();
  assert.match(next.headers.get('set-cookie'),/HttpOnly; Secure; SameSite=Lax; Max-Age=3153\d{4}/);
  assert.doesNotMatch(await next.text(),/Approval required/);
  assert.equal((await ttl()).expires,grant.expires);
  const revoke='/revoke_'+id.slice(0,16);
  assert.ok((await send(8,msg('/browsers'))).text.includes(revoke));
  const pending=await key(9);
  assert.match((await send(10,msg(revoke))).text,/Revoked/);
  assert.match((await send(11,tap(pending))).text,/expired/);
  assert.match((await send(12,tap(current))).text,/expired/);
  assert.match(await (await visit()).text(),/Approval required/);
  const expiring=await key(13);
  await db.prepare('UPDATE editor_requests SET expires=0').run();
  assert.match((await send(14,tap(expiring))).text,/expired/);
  assert.match((await send(15,msg('/browsers'))).text,/No active/);
});

test('only the private owner sees health and quiet reviews count once per hour',async t=>{
  const {send,editor,db}=await setup(t);
  assert.equal(await send(1,msg('/health',{from:{...user,id:77}})),null);
  assert.equal(await send(2,msg('/health',{chat:{type:'group',id:owner}})),null);
  const initial=await send(3,msg('/health'));
  assert.equal(initial.chat_id,owner);
  assert.match(initial.text,/Approved browsers · 0/);
  assert.match(initial.text,/Last saved review · none/);
  assert.match(initial.text,/Private alerts · off/);
  const {submit}=await editor();
  for(let i=0;i<2;i++) assert.equal((await submit('batch')).status,303);
  const report=await send(4,msg('/health'));
  assert.match(report.text,/Approved browsers · 1/);
  assert.match(report.text,/Last saved review · 20\d\d-/);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM submissions WHERE count=0").first()).n,1);
});

test('desk, owner report and health use the same selected feeds',async t=>{
  const {editor,send}=await setup(t,{TG_OWNER_ID:String(owner),TG_WEBHOOK_SECRET:secret,
    NEWS_FEEDS:'deepmind,huggingface'});
  const {brief}=await editor();
  for (const text of [await brief(),(await send(1,msg('/sources'))).text]){
    assert.match(text,/Google DeepMind/);
    assert.match(text,/Hugging Face Blog/);
    assert.doesNotMatch(text,/OpenAI News/);
  }
  assert.match((await send(2,msg('/health'))).text,/of 6 overdue/);
});
