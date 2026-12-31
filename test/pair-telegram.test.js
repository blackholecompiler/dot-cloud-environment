import assert from 'node:assert/strict';
import test from 'node:test';
import { connect } from '../scripts/pair-telegram.js';

const code = 'curio_' + 'c'.repeat(24);
const token = '123456:' + 'f'.repeat(35);
const env = {CURIO_BOT_SETUP:code+'\n'+token, CLOUDFLARE_ACCOUNT_ID:'b'.repeat(32),CURIO_DEPLOY_TOKEN:'simulated'};
function fake(options={}) {
  const calls = [];
  let webhook, inspections=0;
  const message = {from:{id:42,is_bot:false},chat:{id:42,type:'private'},date:Math.floor(Date.now()/1000),
    text:'/start '+code,...options.message};
  const send = async (url,init)=>{
    const data = init.body && JSON.parse(init.body);
    const method = url.split('/').pop();
    calls.push({url,method,data,init});
    const ok = result=>Response.json({ok:true,result});
    switch(method) {
      case 'getMe':
        if(options.fail) throw new Error(url);
        return ok({id:123456,is_bot:true,username:options.username ?? 'fixture_bot'});
      case 'getWebhookInfo':
        if(options.transient && inspections++===0) throw new Error(url);
        if(options.arriving && inspections++===0) return ok({url:'',pending_update_count:0});
        return ok({url:options.url || '',pending_update_count:options.pending ?? 1,...(webhook ?
          {...webhook,pending_update_count:0} : {})});
      case 'getUpdates': return ok(options.updates ?? [{update_id:12,message}]);
      case 'secrets':
        if (init.method==='PUT') {
          if (options.rotationFailure) throw Error(url);
          return Response.json({success:true,result:{}});
        }
        return Response.json({success:true,result:options.prior ?? (options.bound ? [{name:'TG_OWNER_ID'}] : [])});
      case 'secrets-bulk':return Response.json({success:true,result:{}});
      case 'telegram':
        if (init.method==='POST') return new Response(null,{status:options.stale ? 403 : 400});
        return new Response(null,{status:options.notReady ? 404 : 405});
      case 'setWebhook':
        if(options.uncertain) throw new Error(url);
        webhook=data;return ok(true);
      default:throw Error('Unexpected request');
    }
  };
  return {calls,run:()=>connect(options.env ?? env,send,async()=>{})};
}

test('one private pairing sets only two Worker secrets and preserves the pending start',async()=>{
  const {calls,run}=fake();
  await run();
  const updates = calls.filter(r=>r.method==='getUpdates');
  assert.equal(updates.length,2);
  assert.ok(updates.every(r=>!('offset' in r.data)));
  const patch = calls.find(r=>r.method==='secrets-bulk');
  assert.equal(patch.init.method,'PATCH');
  const secrets = patch.data.secrets;
  assert.deepEqual(Object.keys(secrets).sort(),['TG_OWNER_ID','TG_WEBHOOK_SECRET']);
  assert.equal(secrets.TG_OWNER_ID.text,'42');
  const hooks = calls.filter(r=>r.method==='setWebhook');
  assert.equal(hooks.length,1);
  const hook=hooks[0].data;
  assert.equal(hook.secret_token,secrets.TG_WEBHOOK_SECRET.text);
  assert.match(hook.secret_token,/^[a-f0-9]{64}$/);
  assert.equal(hook.drop_pending_updates,false);
  assert.equal(hook.max_connections,1);
  assert.deepEqual(hook.allowed_updates,['message','callback_query']);
  assert.equal(hook.url,calls.find(r=>r.method==='telegram').url);
  for (const {url,init} of calls) {
    assert.equal(init.redirect,'manual');
    const origin = new URL(url).hostname;
    if(origin!=='api.telegram.org') assert.ok(!JSON.stringify({url,init}).includes(token));
    if(origin!=='api.cloudflare.com') assert.equal(init.headers?.Authorization,undefined);
  }
  assert.equal(calls.at(-1).method,'getWebhookInfo');
});

test('refuse existing integrations, unrelated updates, forwarded or stale proofs and mismatched owners',async()=>{
  for (const options of [{url:'https://existing.example/'},{pending:2},{pending:0},{bound:true},
    {message:{text:'/start'}},{message:{date:1}},{message:{forward_origin:{type:'channel'}}},
    {message:{chat:{type:'group',id:42}}},{message:{from:{id:99,is_bot:false}}}]) {
    const {calls,run}=fake(options);
    await assert.rejects(run);
    assert.ok(!calls.some(r=>['secrets-bulk','setWebhook'].includes(r.method)));
  }
});

test('stop before registration if the Worker is unavailable and redact transport failures',async()=>{
  const {calls,run}=fake({notReady:true});
  await assert.rejects(run,/Worker bindings/);
  assert.ok(!calls.some(r=>r.method==='setWebhook'));
  await assert.rejects(fake({fail:true}).run,e=>!e.message.includes(token) && e.message.includes('getMe'));
});

test('a failed read can be retried but a webhook write is never replayed',async()=>{
  const read = fake({transient:true});
  await read.run();
  assert.equal(read.calls.filter(r=>r.method==='getWebhookInfo').length,4);
  const write = fake({uncertain:true});
  await assert.rejects(write.run,e=>!e.message.includes(token) && e.message.includes('setWebhook'));
  assert.equal(write.calls.filter(r=>r.method==='setWebhook').length,1);
});

test('refresh an empty snapshot if the pairing command arrives during inspection',async()=>{
  const {calls,run}=fake({arriving:true});
  await run();
  assert.equal(calls.find(r=>r.method==='getUpdates').data.timeout,5);
  assert.equal(calls.filter(r=>r.method==='setWebhook').length,1);
});

const replace = {
  env:{...env,CURIO_BOT_SETUP:'@fixture_bot\n'+token},
  prior:['TG_OWNER_ID','TG_WEBHOOK_SECRET'].map(name=>({name,type:'secret_text'})),
  pending:0,updates:[]
};

test('switch a fresh bot without changing the owner or discarding a private Start',async()=>{
  for (const queue of [{},{pending:1,updates:undefined,message:{text:'/start'}}]) {
    const {calls,run}=fake({...replace,...queue});
    await run();
    const writes=calls.filter(r=>r.init.method==='PUT'||r.init.method==='PATCH');
    assert.equal(writes.length,1);
    const [write]=writes;
    assert.equal(write.method,'secrets');
    assert.equal(write.data.name,'TG_WEBHOOK_SECRET');
    assert.match(write.data.text,/^[a-f0-9]{64}$/);
    const probe=calls.find(r=>r.method==='telegram'&&r.init.method==='POST');
    assert.deepEqual(probe.data,{});
    assert.equal(probe.init.headers['X-Telegram-Bot-Api-Secret-Token'],write.data.text);
    const hooks=calls.filter(r=>r.method==='setWebhook');
    assert.equal(hooks.length,1);
    assert.equal(hooks[0].data.secret_token,write.data.text);
    assert.equal(hooks[0].data.drop_pending_updates,false);
    assert.equal(hooks[0].data.url,probe.url);
    assert.ok(calls.indexOf(probe)<calls.indexOf(hooks[0]));
    assert.ok(!JSON.stringify(calls).includes('TG_OWNER_ID'));
    assert.ok(calls.every(r=>r.init.redirect==='manual' &&
      (new URL(r.url).hostname==='api.telegram.org'||!JSON.stringify(r).includes(token))));
    assert.ok(calls.filter(r=>r.method==='getUpdates').every(r=>!('offset' in r.data)));
  }
});

test('reject a wrong bot, active hook, unrelated queue or missing desk before rotation',async()=>{
  for (const patch of [{username:'another_bot'},{url:'https://existing.example/'},
    {pending:1,updates:undefined,message:{text:'/pause'}},{pending:2},
    {prior:[]},{prior:replace.prior.slice(1)},{notReady:true}]) {
    const {calls,run}=fake({...replace,...patch});
    await assert.rejects(run);
    assert.ok(!calls.some(r=>['PUT','PATCH'].includes(r.init.method)||r.method==='setWebhook'));
  }
});

test('stop on uncertain rotation or a stale binding without registering the new bot',async()=>{
  for (const patch of [{rotationFailure:true},{stale:true}]) {
    const {calls,run}=fake({...replace,...patch});
    await assert.rejects(run);
    assert.equal(calls.filter(r=>r.init.method==='PUT').length,1);
    assert.ok(!calls.some(r=>r.method==='setWebhook'));
  }
});
