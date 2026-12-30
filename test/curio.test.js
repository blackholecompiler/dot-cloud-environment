import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, host } from './desk-fixture.js';

async function open(t, ...args) {
  const desk = await fixture(...args);
  t.after(() => desk.close());
  const {request, approve} = desk;
  const first = await request('/brief');
  const id = (await first.text()).match(/<code>([0-9a-f]{64})<\/code>/)[1];
  const cookie = first.headers.get('set-cookie').split(';')[0];
  const get = async (path = '/brief') => (await request(path, {headers:{cookie}})).text();
  await approve(id);
  const page = await get();
  assert.match(page,/Editorial brief for Dot/);
  assert.doesNotMatch(page,/\p{Script=Cyrillic}/u);
  assert.doesNotMatch(await get('/'),/\p{Script=Cyrillic}/u);
  const revision = page.match(/name="revision" value="([a-f0-9]+)"/)[1];
  const post = (values, origin = host) => {
    const body = new URLSearchParams({revision, ...values}).toString();
    return request('/brief', { method:'POST', body, headers:{
      origin, cookie, 'content-type':'application/x-www-form-urlencoded', 'content-length':String(body.length)
    }});
  };
  return {...desk, get, post, batch: rows => post({action:'batch', rows:JSON.stringify(rows)})};
}

test('editor access, untrusted leads, stale form after revocation', async t => {
  const { db, post, get, revoke, batch } = await open(t);
  const lead = {action:'add',title:'<script>bad()</script>',url:'https://demo.example/item?utm_source=a#news'};
  assert.equal((await post(lead,'null')).status,403);
  assert.equal((await post({...lead,revision:'old'})).status,409);
  assert.equal((await post({...lead,url:'javascript:alert(1)'})).status,400);
  assert.equal((await post({action:'collect'})).status,403);
  assert.equal((await post(lead)).status,303);
  assert.equal((await post({...lead,url:'https://demo.example/item'})).headers.get('location'),'/brief?added=0');
  assert.match(await get('/'), /&lt;script&gt;/);
  assert.doesNotMatch(await get(), /<script>/);
  await revoke();
  const denied = await batch([{id:1,version:0,state:'skip',reason:'Duplicate'}]);
  assert.equal(denied.status,403);
  assert.match(await denied.text(),/Browser not approved/);
  assert.match(await get(),/Approval required/);
  assert.equal((await db.prepare('SELECT state FROM leads').first()).state,'new');
});

test('batch validation, retry, event duplicates, stale edits and rollback', async t => {
  const {db, post, batch, get} = await open(t);
  for (const id of [1,2,3]) await post({action:'add',title:'Модель ' + id,url:'https://demo.example/' + id});
  const draft = { id:1, version:0, state:'draft', event:'model-free', reason:'Available to try',
    body:'🎁 **Модель доступна бесплатно**\nТестовый доступ на один день.', evidence:'https://example.org/news?utm_medium=ads' };
  const hold = {id:2, version:0, state:'hold', reason:'Check the deadline'};
  assert.equal((await batch([])).status,303);
  assert.equal((await batch([{...draft,body:'bad'}])).status,400);
  assert.equal((await batch([draft,draft])).status,400);
  const retries = await Promise.all([batch([draft]),batch([draft])]);
  assert.deepEqual(retries.map(r=>r.status),[303,303]);
  assert.equal((await batch([hold,{...draft,id:3}])).status,409);
  assert.equal((await batch([hold,{...draft,state:'skip'}])).status,409);
  assert.equal((await db.prepare('SELECT version FROM leads WHERE id=2').first()).version,0);
  assert.equal((await batch([hold,{...draft,id:3,event:'model-local'}])).status,303);
  const saved = await db.prepare('SELECT * FROM leads WHERE id=1').first();
  assert.equal(saved.version,1);
  assert.equal(saved.evidence,'https://example.org/news');
  assert.match(saved.handbook,/^[0-9a-f]{16}$/);
  assert.match(await get('/?state=draft'),/Модель доступна бесплатно/);
  assert.match(await get('/brief?state=hold'),/Check the deadline/);
  const english = {...draft, id:2, version:1, event:'model-preview', body:'🎁 **Model preview**\nTry it for a day.'};
  assert.equal((await batch([english])).status,303);
  const mixed = await get('/?state=draft');
  assert.match(mixed,/Model preview/);
  assert.match(mixed,/Модель доступна бесплатно/);
  assert.match(mixed,/Review lead/);
});

test('fixed source URLs, isolated failure, Atom, repeat polling and cooldown', async t => {
  const calls = [];
  const {db,post,get} = await open(t,'on', async req => {
    calls.push(req.url);
    if (req.url.includes('anomalyco')) return Response.redirect('https://untrusted.example/',302);
    if (req.url.includes('Comfy-Org')) return new Response(null,{status:429});
    if (req.url.includes('ollama')) return Response.json([
      {tag_name:'v1',html_url:'https://github.com/ollama/ollama/releases/tag/v1',published_at:'2026-01-01T00:00:00Z'},
      {prerelease:true}, {draft:true}
    ]);
    return new Response(`<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
      <title>Results</title><entry><id>http://arxiv.org/abs/2601.01234v2</id>
      <title> Test &amp; models </title><published>2026-01-01T00:00:00Z</published></entry></feed>`);
  });
  const poll = () => post({action:'collect',url:'https://untrusted.example'});
  assert.equal((await poll()).status,303);
  await poll();
  const stats = await db.prepare('SELECT name,state,added FROM sources').all();
  assert.equal(calls.length,4,JSON.stringify(stats.results));
  assert.ok(calls.every(s=>['api.github.com','export.arxiv.org'].includes(new URL(s).hostname)));
  const brief = await get();
  assert.match(brief,/HTTP 429/);
  assert.match(brief,/HTTP 302/);
  assert.match(brief,/https:\/\/arxiv.org\/abs\/2601.01234/);
  assert.match(brief,/Test &amp; models/);
  assert.match(brief,/ollama\/ollama · v1/);
  await db.prepare('UPDATE sources SET attempted=0').run();
  await db.prepare('UPDATE source_delays SET retry_at=0').run();
  await poll();
  assert.equal(calls.length,8);
  assert.equal((await db.prepare('SELECT count(*) n FROM leads').first()).n,2);
  assert.equal((await db.prepare('SELECT sum(added) n FROM sources').first()).n,0);
});

test('bounded trial claims 48 half hours once, records pauses and failures, stops at expiry', async t=>{
  const {collectSlot,trialHour,trialReport} = await import('../curio/trial.js');
  const app = await fixture();
  t.after(()=>app.close());
  const db=app.db;
  const start = Date.UTC(2025,0,1,1);
  const env = {DB:db,CURIO_TRIAL_UTC:new Date(start).toISOString()};
  const half = 1800000;
  let calls = 0;
  const run = async () => [
    {name:'ollama/ollama',state:++calls===1 ? 'HTTP 429' : 'ok',added:calls===2 ? 3 : 0},
    {name:'arXiv · cs.AI',state:calls===1 ? 'provider wait' : 'cooldown'}
  ];
  const check = (i,time=start+i*half) => collectSlot(env,start+i*half,time,run);
  await check(-1);
  await check(0,start+half);
  await check(48);
  await check(0,start+365*86400000);
  await collectSlot({DB:db},start,start,run);
  assert.equal(calls,0);
  await Promise.all([check(0),check(0)]);
  assert.equal(calls,1);
  await db.prepare('UPDATE controls SET paused=1').run();
  await check(1);
  await db.prepare('UPDATE controls SET paused=0').run();
  for(let i=2;i<48;i++) await check(i);
  assert.equal(calls,47);
  assert.equal(trialHour(env,start+47*half),23);
  assert.equal(trialHour(env,start+48*half),null);
  const report = await trialReport(db,env);
  assert.match(report,/48\/48/);
  assert.match(report,/Partial · 1/);
  assert.match(report,/Paused · 1/);
  assert.match(report,/OK · 46/);
  assert.ok(report.includes('ollama/ollama · 46 OK · 1 failed · 0 deferred · +3'));
  assert.ok(report.includes('arXiv · cs.AI · 0 OK · 0 failed · 1 deferred · +0'));
});

test('Atom metadata after self-closing categories reaches the inbox',async t=>{
  // Synthetic entries follow the field order in a cs.AI API response.
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
    <feed xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/"
      xmlns:arxiv="http://arxiv.org/schemas/atom" xmlns="http://www.w3.org/2005/Atom">
    <id>https://arxiv.org/api/fixture</id><title>Results</title>
    <link href="https://arxiv.org/api/query" type="application/atom+xml"/>
    <opensearch:totalResults>2</opensearch:totalResults>
    ${[1,2].map(n=>`<entry>
      <id>http://arxiv.org/abs/2601.0123${n}v1</id><title>Samples &amp; tests ${n}</title>
      <updated>2026-01-03T00:00:00Z</updated>
      <link rel="alternate" href="https://demo.example/ignored"/>
      <summary>Untrusted description</summary>
      <category term="cs.LG"/><category term="cs.AI"/>
      <published>2026-01-02T00:00:00Z</published>
      <arxiv:primary_category term="cs.AI"/><author><name>Example</name></author>
    </entry>`).join('')}</feed>`;
  const {db,post} = await open(t,'on',req=>req.url.includes('arxiv.org') ?
    new Response(xml,{headers:{'Content-Type':'application/atom+xml'}}) : Response.json([]));
  assert.equal((await post({action:'collect'})).status,303);
  const state = await db.prepare("SELECT state FROM sources WHERE name LIKE 'arXiv%'").first();
  assert.equal(state.state,'ok');
  const rows = (await db.prepare('SELECT url,title,published FROM leads ORDER BY url').all()).results;
  assert.equal(rows.length,2);
  assert.equal(rows[1].title,'Samples & tests 2');
  assert.equal(rows[0].url,'https://arxiv.org/abs/2601.01231');
  assert.equal(rows[0].published,Date.parse('2026-01-02T00:00:00Z')/1000);
});

test('provider wait is shared across GitHub sources, survives a new poll and clears on recovery',async t=>{
  let blocked = true;
  const calls = [];
  const {db,post,get} = await open(t,'on',req=>{
    calls.push(req.url);
    assert.equal(req.headers.has('authorization'),false);
    if (req.url.includes('arxiv.org')) return new Response(
      '<feed xmlns:opensearch="urn:fixture"><opensearch:totalResults>0</opensearch:totalResults></feed>');
    if (blocked) return new Response('Do not retain this body',{status:403,headers:{
      'x-ratelimit-remaining':'0','x-ratelimit-reset':String(Math.floor(Date.now()/1000)+3600)
    }});
    return Response.json([]);
  });
  const poll = () => post({action:'collect'});
  await poll();
  assert.equal(calls.length,2);
  assert.match(calls[1],/arxiv/);
  const page = await get();
  assert.match(page,/HTTP 403 · rate limited/);
  assert.match(page,/Provider wait until/);
  assert.doesNotMatch(page,/Do not retain/);
  await db.prepare('UPDATE sources SET attempted=0').run();
  await poll();
  assert.equal(calls.length,3);
  assert.match(calls[2],/arxiv/);
  blocked = false;
  await db.prepare('UPDATE source_delays SET retry_at=0').run();
  await poll();
  assert.equal(calls.length,6);
  assert.equal((await db.prepare("SELECT count(*) n FROM sources WHERE state='ok'").first()).n,4);
  assert.doesNotMatch(await get(),/Provider wait until/);
});

test('ETag follows its successful source only, errors retain last success, 304 does not duplicate',async t=>{
  let phase = 0;
  const tags = [];
  const {db,post,get} = await open(t,'on',req=>{
    const tag = req.headers.get('if-none-match');
    if (!req.url.includes('ollama')) {
      tags.push(tag);
      if (req.url.includes('anomalyco')) return new Response(null,{status:403});
      if (req.url.includes('arxiv.org')) return new Response('<html>bad</html>');
      return Response.json([]);
    }
    tags.push(tag);
    if (phase===0) return Response.json([{tag_name:'v2',html_url:'https://github.com/ollama/ollama/releases/tag/v2',
      published_at:'2026-01-03T02:00:00Z'}],{headers:{etag:'W/"fixture"'}});
    if (phase===1) return new Response('invalid',{headers:{etag:'"bad"'}});
    return new Response(null,{status:304});
  });
  const poll = async () => {
    await db.prepare('UPDATE sources SET attempted=0').run();
    await post({action:'collect'});
    return db.prepare("SELECT * FROM sources WHERE name='ollama/ollama'").first();
  };
  const first = await poll();
  assert.equal(first.added,1);
  assert.match(await get(),/HTTP 403 · access denied/);
  assert.match(await get(),/invalid feed · expected Atom XML/);
  phase++;
  const second = await poll();
  assert.match(second.state,/invalid feed/);
  assert.equal(second.succeeded,first.succeeded);
  phase++;
  const last = await poll();
  assert.equal(last.state,'ok');
  assert.equal(last.added,0);
  assert.equal((await db.prepare('SELECT count(*) n FROM leads').first()).n,1);
  assert.deepEqual(tags,[null,null,null,null,'W/"fixture"',null,null,null,'W/"fixture"',null,null,null]);
});

test('rate-limit hints respect reset, Retry-After, provider isolation and increasing delays', async()=>{
  const {delayFor} = await import('../curio/sources.js');
  const now = 1767225600;
  const wait = (status,headers={},streak=0,provider='github') =>
    delayFor(new Response(null,{status,headers}),provider,now,streak)?.until;
  assert.equal(wait(403),undefined);
  assert.equal(wait(403,{'x-ratelimit-remaining':'2'}),undefined);
  assert.equal(wait(429,{'retry-after':'5400'}),now+5400);
  assert.equal(wait(503,{'retry-after':new Date((now+7200)*1000).toUTCString()}),now+7200);
  const exhausted = {'x-ratelimit-remaining':'0','x-ratelimit-reset':String(now+3800)};
  assert.equal(wait(200,exhausted),now+3801);
  assert.equal(wait(403,exhausted,0,'arxiv'),undefined);
  assert.equal(wait(429,{'retry-after':'garbage'},2),now+7200);
});

test('batch errors identify position and field, never echo user data or partially apply',async t=>{
  const {db,batch,post} = await open(t);
  await post({action:'add',title:'Example',url:'https://demo.example/item'});
  const first = {id:1,version:0,state:'hold',reason:'Check dates'};
  const second = {id:2,version:0,state:'draft',event:'demo-release',body:'⚡ **A change**\nCheck it today.',
    evidence:'https://demo.example/news',reason:'Private example'};
  for (const [invalid,field] of [[{event:'private example'},'event'],[{body:'private example'},'body'],
    [{evidence:'private example'},'evidence'],[{rank:{verified:true,wow:9}},'rank.wow'],
    [{rank:'private example'},'JSON syntax of rank']]) {
    const res = await batch([first,{...second,...invalid}]);
    assert.equal(res.status,400);
    const msg = await res.text();
    assert.match(msg,/Decision 2 of 2/);
    assert.ok(msg.includes(field));
    assert.doesNotMatch(msg,/private example/i);
  }
  assert.equal((await db.prepare('SELECT version FROM leads').first()).version,0);
  assert.equal((await db.prepare('SELECT count(*) n FROM submissions').first()).n,0);
});
