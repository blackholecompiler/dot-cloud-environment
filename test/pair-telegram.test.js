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
        return ok({id:123456,is_bot:true});
      case 'getWebhookInfo':
        if(options.transient && inspections++===0) throw new Error(url);
        if(options.arriving && inspections++===0) return ok({url:'',pending_update_count:0});
        return ok({url:options.url || '',pending_update_count:options.pending ?? 1,...(webhook ?
          {...webhook,pending_update_count:0} : {})});
      case 'getUpdates': return ok([{update_id:12,message}]);
      case 'secrets': return Response.json({success:true,result:options.bound ? [{name:'TG_OWNER_ID'}] : []});
      case 'secrets-bulk':return Response.json({success:true,result:{}});
      case 'telegram':return new Response(null,{status:options.notReady ? 404 : 405});
      case 'setWebhook':
        if(options.uncertain) throw new Error(url);
        webhook=data;return ok(true);
      default:throw Error('Unexpected request');
    }
  };
  return {calls,run:()=>connect(env,send,async()=>{})};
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
