import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './desk-fixture.js';
import { preview, confirm, outbox, mode, publishNext, publisherCron } from '../curio/publisher.js';

const env = { PUBLISHER_TOKEN: '42:synthetic', PUBLISHER_BOT_ID: '42',
  PUBLISHER_CHANNEL_ID: '-100123', PUBLISHER_CHANNEL_TITLE: 'Fictional test channel' };
const bot = { id: 42, is_bot: true };
const chat = { id: -100123, title: env.PUBLISHER_CHANNEL_TITLE, type: 'channel' };
const admin = {
  status: 'administrator', user: bot, can_post_messages: true, can_manage_chat: true,
  can_be_edited: false, is_anonymous: false, can_edit_messages: false,
  can_delete_messages: false, can_manage_video_chats: false, can_restrict_members: false,
  can_promote_members: false, can_change_info: false, can_invite_users: false,
  can_post_stories: false, can_edit_stories: false, can_delete_stories: false,
  can_send_welcome_messages: false
};


const noon = Date.parse('2026-03-01T09:00:00Z')/1000;
const clock = () => noon;
const secret = 'fixture-only-'.repeat(3);
const manual = {...env,PUBLISH_MODE:'manual',TG_OWNER_ID:'100',TG_WEBHOOK_SECRET:secret};
const rank = {verified:true,wow:5,usefulness:5,relevance:5,novelty:5,presentation:5,
  need:'text',asset:'none',occurred:'2026-03-01T06:00:00Z'};
const body = '⚡ **Новые лимиты 🎉**\nПроверьте баланс <b> & _';
async function desk(t,bindings=manual,outbound=null,at=noon) {
  const calls=[];
  const app=await fixture('off',outbound || (req=>{calls.push(req.url);return new Response(null,{status:500});}),bindings,at);
  t.after(async()=>{ await app.close(); assert.deepEqual(calls,[]); });
  const DB=app.db;
  const seed=async(id=1,details=rank,media=null,copy=body,reviewed=noon-120)=>{
    await DB.prepare(`INSERT INTO leads(id,url,title,source,state,version,event,evidence,body,media,reviewed,discovered)
      VALUES(?,?,'Title','Demo','draft',1,?,'https://source.example/story',?,?,?,?)`)
      .bind(id,'https://source.example/'+id,'event-'+id,copy,media,reviewed,reviewed).run();
    await DB.prepare('INSERT INTO draft_rank VALUES(?,1,?)').bind(id,JSON.stringify(details)).run();
  };
  const owner={id:100,is_bot:false},chat={id:100,type:'private'};
  const msg=(text,extra={})=>({message:{chat,from:owner,text,...extra}});
  const tap=(data,from=owner,extra={})=>({callback_query:{data,id:'cb',from,
    message:{chat,from:{id:99,is_bot:true},message_id:7,...extra}}});
  const send=async(update_id,update,key=secret)=>{
    const response=await app.request('/telegram',{method:'POST',
      headers:{'Content-Type':'application/json','X-Telegram-Bot-Api-Secret-Token':key},
      body:JSON.stringify({update_id,...update})});
    if (response.status===403) return 403;
    assert.equal(response.status,200);
    const raw=await response.text();
    return raw ? JSON.parse(raw) : null;
  };
  return {cfg:{...bindings,DB},seed,DB,send,msg,tap,tick:app.tick};
}

function api({onCheck,reply,permissions=admin}={}) {
  const sent=[];
  const transport=async(url,init)=>{
    const method=url.split('/').pop();
    const ok=result=>Response.json({ok:true,result});
    if (method==='getMe') return ok(bot);
    if (method==='getWebhookInfo') return ok({url:''});
    if (method==='getChat') return ok(chat);
    if (method==='getChatMember') { await onCheck?.(); return ok(permissions); }
    sent.push({method,body:JSON.parse(init.body),redirect:init.redirect,url});
    if (reply) return reply();
    return ok({chat,message_id:70});
  };
  return {sent,transport};
}
async function card(cfg,id=1,at=noon) {
  const p=await preview(cfg,id,1,at);
  assert.equal(typeof p,'object',String(p));
  const btn=p.reply_markup.inline_keyboard.at(-1)[0];
  assert.match(btn.text,/Publish .*Fictional test channel/);
  assert.ok(btn.callback_data.length<=64);
  return btn.callback_data.slice(8);
}

test('disabled by default, preview cannot send, no channel approval from a forward',async t=>{
  const {cfg,seed,send,msg,tap,DB}=await desk(t,{...manual,PUBLISH_MODE:'preview'});
  await seed();
  assert.equal(mode(env),'off');
  assert.equal(mode({...manual,CURIO_TRIAL_UTC:'trial'}),'off');
  assert.equal(mode({...manual,PUBLISHER_TOKEN:''}),'off');
  const p=await preview(cfg,1,1,noon);
  assert.equal(p.reply_markup.inline_keyboard.length,1);
  assert.match(await confirm(cfg,'unused'),/disabled/);
  assert.match((await send(1,msg('/outbox'))).text,/preview/);
  assert.equal((await send(2,msg('/post_1_1',{forward_origin:{type:'user'}}))).reply_markup,undefined);
  assert.match((await send(3,tap('publish:'+crypto.randomUUID()))).text,/disabled/);
  assert.equal((await DB.prepare('SELECT count(*) n FROM post_cards').first()).n,0);
});

test('owner-only webhook, forged or stale callbacks and update redelivery',async t=>{
  const {cfg,seed,send,tap,msg}=await desk(t);
  await seed();
  const data='publish:'+await card(cfg);
  assert.equal(await send(1,tap(data),'wrong'),403);
  assert.equal(await send(2,tap(data,{id:333})),null);
  assert.equal(await send(3,tap(data,undefined,{chat:{id:100,type:'group'}})),null);
  assert.equal(await send(4,tap(data,undefined,{forward_origin:{type:'user'}})),null);
  assert.equal(await send(5,msg('/post_1_1',{from:{id:444}})),null);
  const bogus=tap('publish:'+crypto.randomUUID());
  assert.match((await send(6,bogus)).text,/expired/);
  assert.equal(await send(6,bogus),null);
  assert.match((await send(7,msg('/status'))).text,/manual/);
});

test('two approvals of one draft send once and never leak private controls',async t=>{
  const {cfg,seed,DB}=await desk(t);
  await seed();
  const a=await card(cfg),b=await card(cfg);
  const {sent,transport}=api();
  const results=await Promise.all([a,b].map(n=>confirm(cfg,n,transport,clock)));
  assert.equal(results.filter(s=>s.includes('Published')).length,1);
  assert.equal(sent.length,1);
  const p=sent[0];
  assert.equal(p.redirect,'manual');
  assert.equal(p.url,'https://api.telegram.org/bot42:synthetic/sendMessage');
  assert.equal(p.body.chat_id,env.PUBLISHER_CHANNEL_ID);
  assert.equal(p.body.text,body.replaceAll('**',''));
  assert.equal(p.body.entities[0].length,'Новые лимиты 🎉'.length);
  assert.doesNotMatch(JSON.stringify(p.body),/callback_data|publish:|vote:|Private|parse_mode/);
  assert.match(await outbox(cfg),/sent · message 70/);
  await DB.prepare('UPDATE leads SET version=2 WHERE id=1').run();
  await DB.prepare('INSERT INTO draft_rank VALUES(1,2,?)').bind(JSON.stringify(rank)).run();
  assert.match(await preview(cfg,1,2,noon+2800),/reserved/);
  await DB.prepare("UPDATE leads SET state='hold' WHERE id=1").run();
  await seed(2);
  await DB.prepare("UPDATE leads SET event='event-1' WHERE id=2").run();
  assert.match(await preview(cfg,2,1,noon+2800),/reserved/);
});

test('off by one boundaries, daily cap and racing independent stories',async t=>{
  const {cfg,seed,DB}=await desk(t);
  const start=noon-10800;
  await seed(1,{...rank,occurred:'2026-03-01T04:30:00Z'},null,body,start-600);
  assert.match(await preview(cfg,1,1,start-1),/Quiet/);
  await card(cfg,1,start);
  await seed(2);
  const a=await card(cfg),b=await card(cfg,2);
  const {sent,transport}=api();
  await Promise.all([a,b].map(n=>confirm(cfg,n,transport,clock)));
  assert.equal(sent.length,1);
  const next=3-(await DB.prepare('SELECT lead_id FROM publications').first()).lead_id;
  const ticket=await card(cfg,next,noon+2699);
  assert.match(await confirm(cfg,ticket,transport,()=>noon+2699),/blocked/);
  assert.match(await confirm(cfg,ticket,transport,()=>noon+2700),/Published/);
  for (let i=3;i<=13;i++) {
    await seed(i);
    const at=noon+(i-1)*2700;
    const result=await confirm(cfg,await card(cfg,i,at),transport,()=>at);
    assert.match(result,i===13 ? /blocked/ : /Published/);
  }
  assert.equal(sent.length,12);
});

test('stale approvals fail after edits, destination changes, expiry, negative feedback and pause',async t=>{
  const {cfg,seed,DB}=await desk(t);
  await seed();
  const key=await card(cfg);
  const {sent,transport}=api();
  assert.match(await confirm(cfg,key,transport,()=>noon+600),/expired/);
  assert.match(await confirm({...cfg,PUBLISHER_CHANNEL_ID:'-123'},key,transport,clock),/check failed/);
  assert.match(await confirm(cfg,key,api({permissions:{...admin,can_delete_messages:true}}).transport,clock),/check failed/);
  const pause=api({onCheck:()=>DB.prepare('UPDATE controls SET paused=1,changed=1').run()});
  assert.match(await confirm(cfg,key,pause.transport,clock),/Paused/);
  assert.equal(pause.sent.length,0);
  await DB.prepare('UPDATE controls SET paused=0,changed=2').run();
  assert.match(await confirm(cfg,key,transport,clock),/expired/);
  const next=await card(cfg);
  await DB.prepare("UPDATE leads SET body=body||' changed'").run();
  assert.match(await confirm(cfg,next,transport,clock),/changed/);
  await DB.prepare('UPDATE leads SET body=?').bind(body).run();
  await DB.prepare("INSERT INTO feedback(lead_id,version,dimension,rating,update_no) VALUES(1,1,'topic','dislike',1)").run();
  assert.match(await confirm(cfg,next,transport,clock),/shortlist/);
  await DB.prepare('DELETE FROM feedback').run();
  await DB.prepare('UPDATE leads SET version=version+1').run();
  assert.match(await confirm(cfg,next,transport,clock),/shortlist/);
  assert.equal(sent.length,0);
});

test('reject weak, late and expired drafts, including a card crossing 22:00',async t=>{
  const {cfg,seed}=await desk(t);
  await seed(1,{...rank,wow:3});
  await seed(2,{...rank,wow:0});
  await seed(3,{...rank,expires:'2026-03-01T09:00:00Z'});
  const late=noon+36000;
  const key=await card(cfg,1,late-1);
  const {transport,sent}=api();
  assert.match(await confirm(cfg,key,transport,()=>late),/90 points/);
  for(const id of [2,3]) assert.match(await preview(cfg,id,1,noon),/shortlist/);
  assert.equal(sent.length,0);
});

test('uncertain, mismatched and rejected results cannot trigger a duplicate or fallback',async t=>{
  const {cfg,seed,DB}=await desk(t);
  await seed(); await seed(2);
  for(const [status,reply] of [
    ['unknown',()=>{throw Error('test timeout');}],
    ['unknown',()=>new Response('gateway',{status:502})],
    ['unknown',()=>Response.redirect('https://unrelated.example/',307)],
    ['unknown',()=>Response.json({ok:true,result:{chat:{...chat,id:-999},message_id:4}})],
    ['rejected',()=>Response.json({ok:false,error_code:400},{status:400})]
  ]) {
    const {sent,transport}=api({reply});
    const key=await card(cfg);
    const second=await card(cfg,2);
    await confirm(cfg,key,transport,clock);
    await confirm(cfg,key,transport,clock);
    assert.match(await outbox(cfg),new RegExp(status));
    if(status==='unknown') assert.match(await confirm(cfg,second,transport,clock),/blocked/);
    assert.equal(sent.length,1);
    // Simulate process death before recording a result.
    await DB.prepare("UPDATE publications SET status='sending',finished=NULL").run();
    assert.match(await confirm(cfg,second,transport,clock),/blocked/);
    assert.equal(sent.length,1);
    await DB.prepare('DELETE FROM publications').run();
  }
});

test('image, video and audio keep attribution and exact captions, never a partial post',async t=>{
  const {cfg,seed}=await desk(t);
  let id=0;
  for(const [asset,mime,method,field] of [
    ['image','image/jpeg','sendPhoto','photo'],['video','video/mp4','sendVideo','video'],
    ['audio','audio/mpeg','sendAudio','audio']
  ]) {
    id++;
    const url='https://demo.example/sample'+id;
    const details={...rank,asset,need:asset,rights:'https://demo.example/rights',
      preview:{bytes:512,mime,credit:'Example Studio'}};
    await seed(id,details,url);
    const at=noon+id*3000;
    const {sent,transport}=api();
    const p=await preview(cfg,id,1,at);
    await confirm(cfg,await card(cfg,id,at),transport,()=>at);
    assert.equal(sent.length,1);
    assert.equal(sent[0].method,method);
    assert.equal(sent[0].body[field],url);
    assert.equal(sent[0].body.caption,p.caption);
    assert.match(p.caption,/Example Studio/);
    assert.equal(sent[0].body.reply_markup.inline_keyboard.length,1);
    assert.equal(sent[0].body.reply_markup.inline_keyboard[0][1].url,details.rights);
    if(id===1) await seed(4,details,url,body+'a'.repeat(1000));
  }
  assert.match(await preview(cfg,4,1,noon),/1024/);
});

test('private webhook through real Worker and D1 approves exactly one intercepted channel post',async t=>{
  const {sent,transport}=api();
  const intercepted=async req=>transport(req.url,{body:await req.text(),redirect:req.redirect});
  const {seed,send,msg,tap}=await desk(t,manual,intercepted);
  await seed();
  const today=await send(1,msg('/today'));
  assert.match(today.text,/\/post_1_1/);
  const card=await send(2,msg('/post_1_1'));
  assert.equal(card.chat_id,100);
  assert.equal(card.protect_content,true);
  const action=card.reply_markup.inline_keyboard.at(-1)[0].callback_data;
  assert.equal(sent.length,0);
  assert.equal(await send(3,tap(action,{id:808,is_bot:false})),null);
  const receipt=await send(4,tap(action));
  assert.equal(receipt.method,'answerCallbackQuery');
  assert.match(receipt.text,/Published/);
  assert.equal(await send(4,tap(action)),null);
  assert.match((await send(5,tap(action))).text,/reserved/);
  assert.equal(sent.length,1);
  assert.equal(sent[0].body.chat_id,env.PUBLISHER_CHANNEL_ID);
  assert.equal(sent[0].body.text,card.text);
  assert.match((await send(6,msg('/outbox'))).text,/sent · message 70/);
});

test('cloud runtime never follows redirects on publisher credentials',async t=>{
  const hosts=[];
  const intercepted=async req=>{
    hosts.push(new URL(req.url).hostname);
    return Response.redirect('https://unrelated.example/',307);
  };
  const {seed,send,msg,tap}=await desk(t,manual,intercepted);
  await seed();
  const p=await send(1,msg('/post_1_1'));
  const action=p.reply_markup.inline_keyboard.at(-1)[0].callback_data;
  assert.match((await send(2,tap(action))).text,/verification-unavailable/);
  assert.deepEqual(hosts,['api.telegram.org']);
});

const auto={...manual,PUBLISH_MODE:'automatic',PUBLISH_FROM_UTC:'2026-03-01T05:30:00Z'};
const event=at=>({cron:publisherCron,scheduledTime:at*1000});
const run=(cfg,transport,at=noon)=>publishNext(cfg,event(at),transport,()=>at);

test('automatic scheduler publishes from the full day while /today shows just six highlights',async t=>{
  const {sent,transport}=api();
  const intercepted=async req=>transport(req.url,{body:await req.text(),redirect:req.redirect});
  const {cfg,seed,send,msg,tick,DB}=await desk(t,auto,intercepted);
  for(let id=1;id<=13;id++) await seed(id);
  const top=(await send(1,msg('/today'))).text;
  assert.equal(top.match(/\/draft_\d+/g).length,6);
  assert.match(top,/automatic/);
  const p=await send(2,msg('/post_13_1'));
  assert.doesNotMatch(JSON.stringify(p),/publish:/);
  assert.equal(sent.length,0);
  await tick(noon*1000,publisherCron);
  assert.equal(sent.length,1);
  assert.equal((await DB.prepare('SELECT lead_id FROM publications').first()).lead_id,13);
  assert.match(await run(cfg,transport,noon+2699),/blocked/);
  for(let i=1;i<=12;i++) {
    const result=await run(cfg,transport,noon+i*2700);
    assert.match(result,i===12 ? /blocked/ : /Published/);
  }
  assert.equal(sent.length,12);
  assert.match((await send(3,msg('/outbox'))).text,/Up to 12 per day/);
});

test('manual, preview, disabled and trial modes never publish from a timer',async t=>{
  const {cfg,seed}=await desk(t,auto);
  await seed();
  const fail=async()=>{throw Error('unexpected network')};
  for (const patch of [{PUBLISH_MODE:'manual'},{PUBLISH_MODE:'preview'},{PUBLISH_MODE:'off'},
    {PUBLISH_FROM_UTC:undefined},{PUBLISH_FROM_UTC:'invalid'},{CURIO_TRIAL_UTC:'any'}])
    assert.match(await run({...cfg,...patch},fail),/disabled/);
  assert.match(await run({...cfg,PUBLISH_FROM_UTC:'2026-03-01T09:10:00Z'},fail),/Outside/);
  assert.match(await run({...cfg,PUBLISH_FROM_UTC:'2026-03-01T08:59:30Z'},fail),/No eligible/);
  assert.match(await publishNext(cfg,event(noon-300),fail,clock),/Outside/);
  assert.match(await publishNext(cfg,{...event(noon),cron:'* * * * *'},fail,clock),/disabled/);
  assert.match(await confirm(cfg,'unused',fail,clock),/disabled/);
});

test('automatic selection honors quiet hours, freshness, score, pause and concurrent ticks',async t=>{
  const {cfg,seed,DB}=await desk(t,auto);
  const early=noon-10800;
  await seed(1,{...rank,occurred:'2026-03-01T05:00:00Z'},null,body,early-600);
  await seed(2,{...rank,wow:0});
  await seed(3,{...rank,expires:'2026-03-01T08:59:00Z'});
  await seed(4,{...rank,wow:3});
  const {sent,transport}=api();
  assert.match(await run(cfg,transport,early-1),/Outside/);
  const pause=api({onCheck:()=>DB.prepare('UPDATE controls SET paused=1,changed=1').run()});
  await run(cfg,pause.transport,early);
  assert.equal(pause.sent.length,0);
  assert.match(await run(cfg,transport),/blocked/);
  await DB.prepare('UPDATE controls SET paused=0,changed=2').run();
  const downvote=api({onCheck:()=>DB.prepare("INSERT INTO feedback(lead_id,version,dimension,rating,update_no) VALUES(1,1,'topic','dislike',1)").run()});
  await run(cfg,downvote.transport);
  assert.equal(downvote.sent.length,0);
  assert.match(await run(cfg,transport,noon+36000),/No eligible/);
  assert.equal(sent.length,0);
  await Promise.all([run(cfg,transport),run(cfg,transport)]);
  assert.equal(sent.length,1);
  assert.equal((await DB.prepare('SELECT lead_id FROM publications').first()).lead_id,4);
});

test('ambiguous automatic sends stop future delivery until reconciled',async t=>{
  const {cfg,seed}=await desk(t,auto);
  await seed(); await seed(2);
  const {sent,transport}=api({reply:()=>{throw Error('timeout')}});
  assert.match(await run(cfg,transport),/uncertain/);
  assert.match(await run(cfg,transport,noon+3600),/blocked/);
  assert.equal(sent.length,1);
});

test('private rehearsal is manual only and rechecks the channel on approval',async t=>{
  const calls=[];
  const cfg={TG_OWNER_ID:'100',TG_WEBHOOK_SECRET:secret,
    CURIO_MANUAL_SANDBOX:['@fictional_bot',chat.title,'https://t.me/c/12345/1','42:'+'x'.repeat(35)].join('\n')};
  let visible=false;
  const target={...chat,id:-1000000012345};
  const {seed,send,msg,tap,tick}=await desk(t,cfg,async req=>{
    const method=req.url.split('/').pop();
    calls.push(method);
    const data={getMe:{...bot,username:'fictional_bot'},getWebhookInfo:{url:''},
      getChat:visible ? {...target,username:'public'} : target,getChatMember:admin,
      sendMessage:{chat:target,message_id:7}};
    if(method==='sendMessage') assert.equal((await req.json()).chat_id,String(target.id));
    return Response.json({ok:true,result:data[method]});
  });
  await seed();
  await tick(noon*1000,publisherCron);
  assert.match((await send(1,msg('/outbox'))).text,/manual/);
  const a=(await send(2,msg('/post_1_1'))).reply_markup.inline_keyboard.at(-1)[0];
  assert.ok(a.text.includes(String(target.id)));
  assert.deepEqual(calls,[]);
  assert.match((await send(3,msg('/checkpublisher'))).text,/permissions-match/);
  assert.deepEqual(calls,['getMe','getWebhookInfo','getChat','getChatMember']);
  visible=true;
  assert.match((await send(4,tap(a.callback_data))).text,/expected-private-channel/);
  assert.ok(!calls.includes('sendMessage'));
  visible=false;
  assert.match((await send(5,tap(a.callback_data))).text,/Published/);
  assert.equal(calls.filter(x=>x==='sendMessage').length,1);
});

test('mixed or invalid rehearsal bindings disable both modes',async()=>{
  const {publisherBindings}=await import('../curio/permissions.js');
  const config={CURIO_MANUAL_SANDBOX:'@fictional_bot|Demo|https://t.me/c/12345/1|42:'+'a'.repeat(32)};
  assert.equal(mode(publisherBindings(config)),'manual');
  for(const other of [{PUBLISH_MODE:'automatic'},{PUBLISHER_TOKEN:'other'},{PUBLISH_FROM_UTC:'x'},
    {CURIO_TRIAL_UTC:'trial'},{CURIO_MANUAL_SANDBOX:'invalid'},{CURIO_MANUAL_SANDBOX:''}])
    assert.equal(mode(publisherBindings({...config,...other})),'off');
});

test('media credit appears once and compact buttons retain their targets',async()=>{
  const {channelPost,mediaReply}=await import('../curio/media.js');
  const credit='© 2026 Example Lab / Paper (MIT)';
  const r={...rank,need:'video',asset:'video',rights:'https://demo.example/license',
    preview:{mime:'video/mp4',bytes:1000,credit}};
  const line='Видео: © 2026 Example Lab / Paper, MIT, без изменений.';
  const row={id:1,version:1,body:body+'\n\n'+line,evidence:'https://demo.example/release',
    media:'https://demo.example/paper.mp4'};
  const post=channelPost(row,r);
  for(const sample of [post,mediaReply(row,r,{})]) {
    assert.equal(sample.caption.split('Example Lab').length,2);
    assert.ok(sample.caption.endsWith(line));
  }
  assert.deepEqual(post.reply_markup.inline_keyboard[0],[
    {text:'Источник',url:row.evidence},{text:'Лицензия',url:r.rights}]);
  for(const suffix of ['', '\nВидео: Example Lab', '\nФото: © 2026 Example Lab / Paper (CC BY)'])
    assert.ok(channelPost({...row,body:body+suffix},r).caption.endsWith('Материал · '+credit));
  const long={...row,body:body+'x'.repeat(1024)+'\n'+line};
  assert.ok(mediaReply(long,r,{}).caption.endsWith('Credit · '+credit));
  assert.equal(channelPost(long,r),null);
});

test('only a new story in the approved private channel can consume the one attempt',async t=>{
  const {rehearsalCron,rehearsal}=await import('../curio/publisher.js');
  const {publisherBindings}=await import('../curio/permissions.js');
  const calls=[];
  const cfg={TG_OWNER_ID:'100',TG_WEBHOOK_SECRET:secret,
    CURIO_MANUAL_SANDBOX:['@fictional_bot',chat.title,'https://t.me/c/12345/1','42:'+'x'.repeat(35)].join('\n')};
  const target={...chat,id:-1000000012345};
  const {seed,send,msg,tick,DB}=await desk(t,cfg,async req=>{
    const method=req.url.split('/').pop();
    calls.push(method);
    const data={getMe:{...bot,username:'fictional_bot'},getWebhookInfo:{url:''},
      getChat:target,getChatMember:admin,sendMessage:{chat:target,message_id:7}};
    if(method==='sendMessage') assert.equal((await req.json()).chat_id,String(target.id));
    return Response.json({ok:true,result:data[method]});
  });
  const raw={...publisherBindings(cfg),DB};
  const fire=()=>tick(noon*1000,rehearsalCron);
  await seed(1);
  await fire();
  await DB.prepare('INSERT INTO sandbox_once VALUES(1,?,?,?,?,1,0)')
    .bind(String(target.id),'fictional_bot',noon-600,noon+5400).run();
  assert.equal(mode(await rehearsal({...raw,PUBLISHER_CHANNEL_ID:'-123'},noon)),'manual');
  assert.equal(mode(await rehearsal(raw,noon+5400)),'manual');
  assert.equal(mode(await rehearsal(raw,noon-601)),'manual');
  const armed=await rehearsal(raw,noon);
  assert.equal(mode(armed),'automatic');
  await seed(2,rank,null,body,noon-900);
  await fire();
  assert.deepEqual(calls,[]);
  await seed(3);await seed(4);
  assert.match((await send(1,msg('/outbox'))).text,/one new post/);
  await tick(noon*1000,publisherCron);
  assert.deepEqual(calls,[]);
  await Promise.all([fire(),fire()]);
  await fire();
  assert.equal(calls.filter(s=>s==='sendMessage').length,1);
  assert.deepEqual((await DB.prepare('SELECT lead_id,status FROM publications').all()).results,
    [{lead_id:4,status:'sent'}]);
  assert.match((await send(2,msg('/outbox'))).text,/manual/);
  assert.doesNotMatch((await send(3,msg('/today'))).text,/draft_4/);
  // A stale timer instance after the gap still cannot consume a second attempt.
  await DB.prepare("UPDATE publications SET status='rejected',message_id=NULL").run();
  const intercepted=async url=>{
    const m=url.split('/').pop();
    const data={getMe:{...bot,username:'fictional_bot'},getWebhookInfo:{url:''},getChat:target,getChatMember:admin};
    calls.push(m);
    return Response.json({ok:true,result:data[m]});
  };
  assert.match(await publishNext(armed,{cron:rehearsalCron,scheduledTime:(noon+3000)*1000},
    intercepted,()=>noon+3000),/blocked/);
  assert.equal(calls.filter(s=>s==='sendMessage').length,1);
  assert.equal(mode(await rehearsal(raw,noon+3000)),'manual');
});

test('pause cancels a rehearsal even after resume',async t=>{
  const {rehearsal}=await import('../curio/publisher.js');
  const {DB,send,msg,cfg}=await desk(t);
  const raw={...cfg,REQUIRE_PRIVATE_CHANNEL:true,CURIO_MANUAL_SANDBOX:'fixture',PUBLISHER_BOT_USERNAME:'fake_bot'};
  await DB.prepare('INSERT INTO sandbox_once VALUES(1,?,?,?,?,0,0)')
    .bind(env.PUBLISHER_CHANNEL_ID,'fake_bot',noon-600,noon+600).run();
  assert.equal(mode(await rehearsal(raw,noon)),'automatic');
  await send(1,msg('/pause',{message_id:1,date:noon}));
  await send(2,msg('/resume',{message_id:2,date:noon+1}));
  assert.equal(mode(await rehearsal(raw,noon+2)),'manual');
});

test('one direct owner message can only arm the pinned private destination once',async t=>{
  const when=Date.parse('2027-01-01T06:10:00Z')/1000;
  const cfg={TG_OWNER_ID:'100',TG_WEBHOOK_SECRET:secret,
    CURIO_MANUAL_SANDBOX:['@fictional_bot',chat.title,'https://t.me/c/12345/1','42:'+'x'.repeat(35)].join('\n')};
  const {DB,send,msg,seed}=await desk(t,cfg,null,when);
  await seed(7);
  const cmd='/testonce -1000000012345';
  const ask=(id,extra={})=>send(id,msg(cmd,{date:when,...extra}));
  assert.equal(await ask(1,{from:{id:99}}),null);
  await ask(2,{forward_origin:{type:'user'}});
  await ask(3,{date:when-121});
  await ask(4,{text:'/testonce -1000000012346'});
  assert.equal(await DB.prepare('SELECT * FROM sandbox_once').first(),null);
  assert.match((await ask(5)).text,/One private/);
  const row=await DB.prepare('SELECT * FROM sandbox_once').first();
  assert.equal(row.channel,'-1000000012345');
  assert.equal(row.after_id,7);
  assert.equal(row.starts,when);
  assert.equal(row.ends,Date.parse('2027-01-01T19:00:00Z')/1000);
  assert.match((await send(6,msg('/outbox'))).text,/one new post/);
  await send(7,msg('/pause',{message_id:7,date:when}));
  await send(8,msg('/resume',{message_id:8,date:when}));
  assert.match((await ask(9)).text,/already used/);
  assert.match((await send(10,msg('/outbox'))).text,/manual/);
});

const staged={
  TG_OWNER_ID:'100',TG_WEBHOOK_SECRET:secret,
  CURIO_CHANNEL:['@fictional_bot',chat.title,'-10012345','42:'+'x'.repeat(35)].join('|')
};
const live={...staged,PUBLISH_MODE:'automatic',PUBLISH_FROM_UTC:'2026-03-01T08:30:00Z'};
function channelTransport(calls,target={...chat,id:-10012345,username:'public_example'}) {
  return async req=>{
    const method=req.url.split('/').pop();
    const params=await req.json();
    calls.push({method,params});
    const result={getMe:{...bot,username:'fictional_bot'},getWebhookInfo:{url:''},
      getChat:target,getChatMember:admin,sendMessage:{chat:target,message_id:7}};
    return Response.json({ok:true,result:result[method]});
  };
}

test('private picker displays an ID but cannot change a destination, save a lead or publish',async t=>{
  const {send,msg,DB}=await desk(t,staged);
  const picker=await send(1,msg('/channelid'));
  const button=picker.reply_markup.keyboard[0][0];
  assert.deepEqual(button.request_chat,{request_id:41,chat_is_channel:true,request_title:true});
  const shared={request_id:41,chat_id:-10054321,title:'Another channel'};
  assert.equal(await send(2,msg('',{chat_shared:shared,from:{id:99}})),null);
  const answer=await send(3,msg('',{chat_shared:shared}));
  assert.match(answer.text,/Another channel.*\nID · -10054321/);
  assert.equal(answer.reply_markup.remove_keyboard,true);
  assert.doesNotMatch((await send(4,msg('',{chat_shared:{...shared,request_id:0}}))).text,/54321/);
  const out=(await send(5,msg('/outbox'))).text;
  assert.match(out,/preview/);
  assert.match(out,/-10012345/);
  assert.doesNotMatch(out,/54321|42:|xxxx/);
  assert.equal((await DB.prepare('SELECT count(*) AS n FROM leads').first()).n,0);
  assert.equal((await DB.prepare('SELECT count(*) AS n FROM publications').first()).n,0);
});

test('public channel can be checked in preview with no new sends or disclosure of credentials',async t=>{
  const calls=[];
  const {send,msg,seed,tick}=await desk(t,staged,channelTransport(calls));
  await seed();
  assert.equal(await send(1,msg('/checkpublisher',{from:{id:99}})),null);
  await send(2,msg('/checkpublisher',{forward_origin:{type:'user'}}));
  await tick(noon*1000,publisherCron);
  assert.deepEqual(calls,[]);
  const result=await send(3,msg('/checkpublisher'));
  assert.match(result.text,/permissions-match · preview/);
  assert.match(result.text,/@fictional_bot/);
  assert.doesNotMatch(result.text,/42:|xxxx/);
  assert.deepEqual(calls.map(c=>c.method),['getMe','getWebhookInfo','getChat','getChatMember']);
  assert.doesNotMatch(JSON.stringify(await send(4,msg('/post_1_1'))),/publish:/);
});

test('missing launch switches, mixed or malformed credentials cannot arm the production profile',async()=>{
  const {publisherBindings}=await import('../curio/permissions.js');
  assert.equal(mode(publisherBindings(staged)),'preview');
  assert.equal(mode(publisherBindings(live)),'automatic');
  for(const patch of [{PUBLISH_FROM_UTC:undefined},{PUBLISH_FROM_UTC:'bad'}, {PUBLISH_MODE:'manual'},
    {CURIO_CHANNEL:'bad'},{CURIO_MANUAL_SANDBOX:staged.CURIO_CHANNEL},{PUBLISHER_TOKEN:'other'},
    {CURIO_TRIAL_UTC:'trial'},{CURIO_CHANNEL:live.CURIO_CHANNEL.replace('-10012345','123')}])
    assert.equal(mode(publisherBindings({...live,...patch})),'off');
});

test('launch ignores old leads even if newly reviewed, and sends only the pinned new story once',async t=>{
  const calls=[];
  const {send,msg,seed,DB,tick}=await desk(t,live,channelTransport(calls));
  await seed(1);
  await DB.prepare('UPDATE leads SET discovered=? WHERE id=1').bind(noon-1801).run();
  assert.doesNotMatch((await send(1,msg('/today'))).text,/draft_1/);
  await tick(noon*1000,publisherCron);
  assert.deepEqual(calls,[]);
  await seed(2);
  await DB.prepare('UPDATE leads SET discovered=? WHERE id=2').bind(noon-1799).run();
  assert.match((await send(2,msg('/today'))).text,/draft_2/);
  await send(3,msg('/pause',{message_id:3,date:noon}));
  await tick(noon*1000,publisherCron);
  assert.deepEqual(calls,[]);
  await send(4,msg('/resume',{message_id:4,date:noon}));
  await Promise.all([tick(noon*1000,publisherCron),tick(noon*1000,publisherCron)]);
  const sent=calls.filter(c=>c.method==='sendMessage');
  assert.equal(sent.length,1);
  assert.equal(sent[0].params.chat_id,'-10012345');
  assert.deepEqual((await DB.prepare('SELECT lead_id,status FROM publications').all()).results,
    [{lead_id:2,status:'sent'}]);
});

test('a different channel with the same title fails preflight and automatic checks',async t=>{
  const calls=[];
  const {send,msg,seed,tick}=await desk(t,live,channelTransport(calls,{...chat,id:-10099999}));
  await seed();
  assert.match((await send(1,msg('/checkpublisher'))).text,/channel-mismatch/);
  await tick(noon*1000,publisherCron);
  assert.equal(calls.filter(c=>c.method==='sendMessage').length,0);
});

test('only explicit daily timer settings replace the private rehearsal and persist across releases',async()=>{
  const {releaseSchedule}=await import('../scripts/curio-schedule.js');
  const {rehearsalCron}=await import('../curio/publisher.js');
  const during=Date.parse('2027-01-01T08:00:00Z');
  const later=Date.parse('2028-01-01T08:00:00Z');
  assert.deepEqual(releaseSchedule('',during).triggers.crons,[rehearsalCron]);
  assert.deepEqual(releaseSchedule('off',during).triggers.crons,[]);
  assert.deepEqual(releaseSchedule('',later).triggers.crons,[]);
  assert.throws(()=>releaseSchedule('true',later));
  for (const date of [during,later])
    assert.deepEqual(releaseSchedule('on',date),{triggers:{crons:['0,30 * * * *',publisherCron]}});
});

test('production accepts outer whitespace with either separator and rejects malformed fields',async()=>{
  const {publisherBindings}=await import('../curio/permissions.js');
  const raw=staged.CURIO_CHANNEL;
  for (const value of [raw+'\n','\r\n'+raw+'\r\n',raw.replaceAll('|','\r\n')+'\r\n']) {
    const bound=publisherBindings({...staged,CURIO_CHANNEL:value});
    assert.equal(mode(bound),'preview');
    assert.equal(bound.PUBLISHER_CHANNEL_ID,'-10012345');
  }
  for (const [value,message] of [
    [raw+'|other',/four fields/],[raw.replace('@',''),/Field 1/],
    [raw.replace(chat.title,''),/Field 2/],[raw.replace('-10012345','123'),/Field 3/],
    [raw+'!',/Field 4/],[raw.replace('|','\n'),/four fields/]
  ]) {
    const bound=publisherBindings({...live,CURIO_CHANNEL:value});
    assert.equal(mode(bound),'off');
    assert.match(bound.configurationIssue,message);
    assert.doesNotMatch(bound.configurationIssue,/fictional|12345|42:|xxxx/i);
  }
});

test('only the owner gets a fixed field hint without publisher traffic',async t=>{
  const {send,msg,tick}=await desk(t,{...live,CURIO_CHANNEL:live.CURIO_CHANNEL+'!'});
  assert.equal(await send(1,msg('/checkpublisher',{from:{id:99}})),null);
  const reply=await send(2,msg('/checkpublisher'));
  assert.match(reply.text,/Field 4.*No post sent/);
  assert.doesNotMatch(reply.text,/fictional|12345|42:|xxxx/i);
  assert.match((await send(3,msg('/outbox'))).text,/Delivery disabled/);
  await tick(noon*1000,publisherCron);
});

test('27 hour visual story with a demo link competes, legacy reserve and stale news do not',async t=>{
  const calls=[];
  const {seed,tick,DB}=await desk(t,live,channelTransport(calls));
  const demo={...rank,occurred:'2026-02-28T06:00:00Z',need:'video',asset:'link',category:'demo',scoring:2};
  const link='https://demo.example/watch';
  await seed(1,demo,link);
  await seed(2,{...demo,category:'news'},link);
  await seed(3,{...demo,scoring:undefined,occurred:rank.occurred},link);
  await tick(noon*1000,publisherCron);
  const sends=calls.filter(c=>c.method==='sendMessage');
  assert.equal(sends.length,1);
  assert.deepEqual(sends[0].params.reply_markup.inline_keyboard[0].map(b=>b.url),
    ['https://source.example/story',link]);
  assert.equal((await DB.prepare('SELECT lead_id FROM publications').first()).lead_id,1);
});

test('approved browser upload remains private and sends once to the pinned channel',async t=>{
  const photos=[],calls=[];
  const service=channelTransport(calls);
  const app=await fixture('off',async req=>{
    if (!req.url.endsWith('/sendPhoto')) return service(req);
    const form=await req.formData();
    photos.push({chat:form.get('chat_id'),caption:form.get('caption'),buttons:form.get('reply_markup'),
      bytes:Buffer.from(await form.get('photo').arrayBuffer())});
    return Response.json({ok:true,result:{chat:{id:-10012345,type:'channel'},message_id:12}});
  },live,noon);
  t.after(()=>app.close());
  const {db,request,approve,tick,revoke}=app;
  const first=await request('/brief');
  const cookie=first.headers.get('set-cookie').split(';')[0];
  const editor=(await first.text()).match(/<code>([0-9a-f]{64})<\/code>/)[1];
  await approve(editor);
  const get=path=>request(path,{headers:{cookie}});
  const page=await (await get('/brief')).text();
  const revision=page.match(/name="revision" value="([a-f0-9]+)"/)[1];
  assert.match(page,/Save screenshot draft/);
  const decision={id:1,state:'draft',version:0,event:'demo-refresh',body,reason:'New quota',
    evidence:'https://demo.example/post',rank:{...rank,category:'reset',asset:'image',rights:'https://demo.example/license'}};
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFgAI/ScL1WQAAAABJRU5ErkJggg==','base64');
  const submit=async({origin='https://desk.example',photo=png,permission='confirmed',data=decision}={})=>{
    const f=new FormData();
    f.set('decision',JSON.stringify(data));
    f.set('revision',revision);
    f.set('permission',permission);
    f.set('credit','Fictional studio');
    f.set('photo',new Blob([photo],{type:'image/png'}),'proof.png');
    const req=new Request('https://desk.example/capture',{method:'POST',body:f});
    const bytes=await req.arrayBuffer();
    return request('/capture',{method:'POST',body:bytes,headers:{cookie,origin,
      'content-type':req.headers.get('content-type'),'content-length':String(bytes.byteLength)}});
  };
  await db.prepare("INSERT INTO leads(id,source,title,url,discovered) VALUES(1,'Telegram','Test','https://demo.example',?)").bind(noon-200).run();
  assert.equal((await submit({origin:'null'})).status,403);
  assert.equal((await submit({permission:''})).status,400);
  assert.equal((await submit({photo:'<svg/>'})).status,400);
  assert.equal((await submit({photo:Buffer.concat([png,Buffer.from('private')])})).status,400);
  assert.equal((await submit({data:{...decision,rank:{...decision.rank,rights:null}}})).status,400);
  assert.equal((await submit({data:{...decision,rank:{...decision.rank,capture:'0'.repeat(64)}}})).status,400);
  assert.equal((await submit({data:{...decision,body:body+'x'.repeat(1024)}})).status,400);
  await db.prepare('UPDATE controls SET paused=1').run();
  assert.equal((await submit()).status,423);
  await db.prepare('UPDATE controls SET paused=0').run();
  assert.equal((await submit()).status,303);
  assert.equal((await submit()).status,303);
  assert.equal((await db.prepare('SELECT count(*) n FROM captures').first()).n,1);
  const path='/capture?id=1&version=1';
  assert.equal((await request(path)).status,403);
  assert.equal((await get('/capture?id=1&version=2')).status,404);
  assert.deepEqual(Buffer.from(await (await get(path)).arrayBuffer()),png);
  assert.doesNotMatch(await (await get('/brief?state=draft')).text(),/iVBOR/);
  assert.equal(photos.length,0);
  await db.prepare('UPDATE leads SET reviewed=?').bind(noon-120).run();
  const card=await preview({...live,...(await import('../curio/permissions.js')).publisherBindings(live),DB:db},1,1,noon);
  assert.equal(card.method,'sendMessage');
  assert.doesNotMatch(JSON.stringify(card),/iVBOR|publish:/);
  await Promise.all([tick(noon*1000,publisherCron),tick(noon*1000,publisherCron)]);
  assert.equal(photos.length,1);
  assert.equal(photos[0].chat,'-10012345');
  assert.deepEqual(photos[0].bytes,png);
  assert.match(photos[0].caption,/Fictional studio/);
  assert.match(photos[0].buttons,/license/);
  assert.match(await (await get('/brief')).text(),/Attachments · 1 of 1/);
  await revoke();
  assert.equal((await get(path)).status,403);
  assert.equal((await submit()).status,403);
  await db.prepare('UPDATE editors SET expires=unixepoch()+3600 WHERE fingerprint=?').bind(editor).run();
  await db.prepare('UPDATE captures SET created=unixepoch()-172801').run();
  assert.equal((await get(path)).status,404);
  await tick(noon*1000,publisherCron);
  assert.equal((await db.prepare('SELECT count(*) n FROM captures').first()).n,0);
  assert.equal(photos.length,1);
});
