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
  assert.equal(a.protect_content,true);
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
  await send(9,tap(keys[3][0].callback_data));
  assert.equal(await count(),0);
  assert.equal((await submit('batch',[{...draft,version:1}])).status,303);
  assert.match((await send(10,vote)).text,/Refresh/);
  assert.equal(await count(),0);
  assert.match((await send(11,msg('/missed'))).text,/No skipped/);
});
