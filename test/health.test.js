import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, host } from './desk-fixture.js';
import { health, monitor, healthCron } from '../curio/health.js';
import { notify } from '../notifier/worker.js';

const now=Date.parse('2026-04-04T06:10:00Z')/1000;
const stamp=n=>new Date(n*1000).toISOString().replace('.000Z','Z');

async function desk(t) {
  const app=await fixture();
  t.after(()=>app.close());
  const db=app.db;
  const calls=[];
  const env={DB:db,HEALTH_FROM_UTC:stamp(now-12000),
    OWNER_ALERTS:{fetch:async(url,init)=>{
      assert.equal(url,'https://alerts.internal/notify');
      calls.push(init.body);
      return new Response(null,{status:204});
    }}};
  const check=(at=now,extra={},cron=healthCron,scheduled=at)=>
    monitor({...env,...extra},{cron,scheduledTime:scheduled*1000},at);
  const quiet=at=>db.prepare("INSERT INTO submissions VALUES(?,'example',0,?)").bind(String(at),at).run();
  const approve=()=>db.prepare('INSERT INTO editors VALUES(?,?)').bind('a'.repeat(64),now+86400).run();
  return {env,check,db,calls,quiet,approve};
}

test('disabled, paused, trial, future and stale timers cannot alert or dispatch',async t=>{
  const {db,calls,check}=await desk(t);
  for(const start of [undefined,'bad',stamp(now+1)]) await check(now,{HEALTH_FROM_UTC:start});
  await check(now,{CURIO_TRIAL_UTC:stamp(now)});
  await check(now,{OWNER_ALERTS:null});
  await check(now,{},'other');
  await check(now,{},healthCron,now-300);
  await check(now,{},healthCron,now+1);
  await db.prepare('UPDATE controls SET paused=1').run();
  await check();
  assert.deepEqual(calls,[]);
  assert.equal((await db.prepare('SELECT count(*) n FROM health_alerts').first()).n,0);
  assert.equal((await db.prepare('SELECT count(*) n FROM publications').first()).n,0);
});

test('one notice per incident across concurrent checks, recovery and another missing review',async t=>{
  const {calls,check,quiet,approve}=await desk(t);
  await Promise.all([check(),check()]);
  await check(now+3600);
  assert.deepEqual(calls,['editor,reviews']);
  await approve();
  await quiet(now+3601);
  await check(now+5400);
  await check(now+12600);
  assert.equal(calls.length,1);
  await check(now+12601);
  assert.deepEqual(calls,['editor,reviews','reviews']);
});

test('quiet reviews, activation and resume allow a grace period. A stuck send remains locked',async t=>{
  const {calls,check,db,approve,env}=await desk(t);
  await approve();
  await check(now,{HEALTH_FROM_UTC:stamp(now-1)});
  await db.prepare('UPDATE controls SET changed=?').bind(now-300).run();
  await check();
  assert.deepEqual(calls,[]);
  await db.prepare("INSERT INTO leads(id,url,title,source) VALUES(1,'https://example.org','private','Manual')").run();
  await db.prepare("INSERT INTO publications(event,lead_id,version,fingerprint,reserved,status) VALUES('sample',1,1,'example',?,'sending')").bind(now-299).run();
  await check();
  assert.deepEqual(calls,[]);
  await check(now+1);
  assert.deepEqual(calls,['delivery']);
  await db.prepare("UPDATE publications SET status='unknown'").run();
  const text=await health(env,now+2);
  assert.match(text,/Delivery unresolved/);
  assert.doesNotMatch(text,/example.org|private/);
  assert.equal((await db.prepare('SELECT status FROM publications').first()).status,'unknown');
});

test('multiple missed source intervals and failed notices are distinct from a quiet review',async t=>{
  const {calls,check,db,approve,quiet,env}=await desk(t);
  await approve();
  await quiet(now);
  await check();
  await check(now,{COLLECT:'on',OWNER_ALERTS:{fetch:async()=>{throw Error('offline');}}});
  assert.match(await health(env,now),/Unconfirmed alerts · 1/);
  await check(now+3599,{COLLECT:'on'});
  assert.deepEqual(calls,[]);
  await check(now+3600,{COLLECT:'on'});
  await check(now+7200,{COLLECT:'on'});
  assert.deepEqual(calls,['sources']);
  assert.equal((await db.prepare('SELECT delivered FROM health_alerts').first()).delivered,1);
});

test('a later quiet review creates a new receipt outside the trial',async t=>{
  // Exercise the Worker with controlled wall time, preserving same-hour replays.
  for (const at of [now,now+3600]) {
    const app=await fixture('off',undefined,{},at);
    try {
      const first=await app.request('/brief');
      const cookie=first.headers.get('set-cookie').split(';')[0];
      await app.approve((await first.text()).match(/<code>([0-9a-f]{64})<\/code>/)[1]);
      const brief=await (await app.request('/brief',{headers:{cookie}})).text();
      const revision=brief.match(/name="revision" value="([a-f0-9]+)"/)[1];
      const body=new URLSearchParams({action:'batch',rows:'[]',revision}).toString();
      const res=await app.request('/brief',{method:'POST',body,headers:{cookie,origin:host,
        'Content-Type':'application/x-www-form-urlencoded','Content-Length':String(body.length)}});
      assert.equal(res.status,303);
      const entry=await app.db.prepare('SELECT digest FROM submissions').first();
      const {createHash}=await import('node:crypto');
      const receipt=JSON.stringify([revision,[],Math.floor(at/3600)*3600000]);
      assert.equal(entry.digest,createHash('sha256').update(receipt).digest('hex'));
    } finally { await app.close(); }
  }
});

test('private notifier accepts only fixed codes and checks the owner receipt',async()=>{
  const env={TG_OWNER_ID:'42',MANAGEMENT_BOT_ID:'12',MANAGEMENT_BOT_TOKEN:'12:'+'x'.repeat(33)};
  const calls=[];
  const send=(body,extra={},receipt=42)=>notify(new Request('https://alerts.internal/notify',
    {method:'POST',body}),{...env,...extra},async(url,init)=>{
    assert.equal(init.redirect,'manual');
    assert.ok(url.endsWith('/sendMessage'));
    calls.push(JSON.parse(init.body));
    return Response.json({ok:true,result:{chat:{type:'private',id:receipt},message_id:1}});
  });
  assert.equal((await send('editor',{TG_OWNER_ID:'-42'})).status,503);
  assert.equal((await send('editor',{MANAGEMENT_BOT_ID:'14'})).status,503);
  for(const body of ['','editor,editor','arbitrary message','{"chat_id":123}'])
    assert.equal((await send(body)).status,400);
  assert.equal(calls.length,0);
  assert.equal((await send('reviews,delivery')).status,204);
  assert.equal(calls[0].chat_id,42);
  assert.equal(calls[0].disable_notification,true);
  assert.match(calls[0].text,/\/outbox/);
  assert.equal((await send('editor',{},43)).status,502);
});
