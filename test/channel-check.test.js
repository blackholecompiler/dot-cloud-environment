import { inspectSandbox, sandboxSettings } from '../scripts/inspect-sandbox.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectChannel } from '../scripts/check-channel.js';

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

async function check({ me = bot, hook = {url:''}, target = chat, member = admin, config = env } = {}) {
  const calls = [];
  const status = await inspectChannel(config, async (url, opts) => {
    calls.push([url, opts.method, opts.redirect, JSON.parse(opts.body)]);
    return Response.json({ ok: true, result: [me, hook, target, member][calls.length - 1] });
  });
  return { status, calls };
}

test('permission check reads only the pinned bot and channel with redirects disabled', async () => {
  const base = 'https://api.telegram.org/bot42:synthetic/';
  const result = await check();
  assert.equal(result.status, 'permissions-match');
  assert.deepEqual(result.calls, [
    [base+'getMe', 'POST', 'manual', {}],
    [base+'getWebhookInfo', 'POST', 'manual', {}],
    [base+'getChat', 'POST', 'manual', { chat_id: '-100123' }],
    [base+'getChatMember', 'POST', 'manual', { chat_id: '-100123', user_id: 42 }]
  ]);
});

test('reject invalid private configuration before contacting Telegram', async () => {
  for (const patch of [
    { PUBLISHER_TOKEN: undefined }, { PUBLISHER_TOKEN: '42:bad/sendMessage' },
    { PUBLISHER_BOT_ID: '43' }, { PUBLISHER_CHANNEL_ID: '@alias' },
    { PUBLISHER_CHANNEL_ID: '1' }, { PUBLISHER_CHANNEL_ID: '-9999999999999999' },
    { PUBLISHER_CHANNEL_TITLE: ' ' }
  ]) assert.deepEqual(await check({ config: { ...env, ...patch } }),
    { status: 'invalid-configuration', calls: [] });
});

test('stop at the first identity or channel mismatch', async () => {
  for (const me of [{ ...bot, id: 43 }, { ...bot, is_bot: false }]) {
    const result = await check({ me });
    assert.equal(result.status, 'bot-mismatch');
    assert.equal(result.calls.length, 1);
  }
  for (const patch of [{ id: -100124 }, { title: 'Other' }, { type: 'supergroup' }]) {
    const result = await check({ target: { ...chat, ...patch } });
    assert.equal(result.status, 'channel-mismatch');
    assert.equal(result.calls.length, 3);
  }
  assert.equal((await check({ member: { ...admin, user: { ...bot, id: 43 } } })).status, 'bot-mismatch');
});

test('reject missing, broader and unrecognized administrator permissions', async () => {
  for (const patch of [
    { status: 'creator' }, { status: 'member' }, { can_post_messages: false },
    { can_manage_chat: undefined }, { can_invite_users: undefined }, { is_anonymous: true },
    { can_edit_messages: true }, { can_manage_direct_messages: true },
    { can_delete_messages: true }, { can_promote_members: true },
    { can_post_stories: true }, { can_send_welcome_messages: true }, { can_future: true }
  ]) assert.equal((await check({ member: { ...admin, ...patch } })).status, 'check-permissions');
});

test('API failures produce a constant result without leaking secrets or retrying', async () => {
  for (const reply of [
    () => { throw Error(env.PUBLISHER_TOKEN); },
    () => new Response('bad json'), () => new Response('', { status: 429 }),
    () => Response.json({ ok: false, description: env.PUBLISHER_TOKEN })
  ]) {
    let calls = 0;
    assert.equal(await inspectChannel(env, async () => { calls++; return reply(); }),
      'verification-unavailable');
    assert.equal(calls, 1);
  }
});

test('a publisher cannot be connected to another webhook', async () => {
  for (const hook of [{ url:'https://existing.example/telegram' }, {}]) {
    const result = await check({ hook });
    assert.equal(result.status,'webhook-attached');
    assert.equal(result.calls.length,2);
  }
});

const sample=['@fictional_bot','Test desk','https://t.me/c/12345/1','42:'+'x'.repeat(35)];
test('sandbox accepts only an exact private post link and performs no writes',async()=>{
  const input=sample.join('\r\n');
  assert.equal(sandboxSettings(input).PUBLISHER_CHANNEL_ID,'-1000000012345');
  for(const link of ['https://t.me/+invite','https://t.me/c/12345','https://t.me/c/12345/1?comment=7',
      'https://other.example/c/12345/1','https://t.me/c/0/1']) {
    const bad=sample.with(2,link).join('\n');
    assert.equal(await inspectSandbox(bad,()=>assert.fail()),'invalid-configuration');
  }
  assert.equal(sandboxSettings(input+'\nother'),null);
  const target={type:'channel',title:sample[1],id:-1000000012345};
  for(const [name,channel,expected] of [
    ['incorrect_bot',target,'bot-mismatch'],
    ['fictional_bot',{...target,username:'public'},'expected-private-channel'],
    ['fictional_bot',{...target,title:'Other'},'channel-mismatch'],
    ['fictional_bot',target,'permissions-match']
  ]) {
    const methods=[];
    const result=await inspectSandbox(input,async (url,opts)=>{
      const method=url.split('/').pop();
      methods.push(method);
      const data={getMe:{...bot,username:name},getWebhookInfo:{url:''},getChat:channel,getChatMember:admin};
      if(!url.startsWith('https://api.telegram.org/bot') || opts.redirect!=='manual' || !Object.hasOwn(data,method))
        throw Error('unexpected request');
      if (method==='getChat' && JSON.parse(opts.body).chat_id!==String(target.id)) throw Error('wrong chat');
      return Response.json({ok:true,result:data[method]});
    });
    assert.equal(result,expected);
    if(expected==='permissions-match') assert.deepEqual(methods,['getMe','getWebhookInfo','getChat','getChatMember']);
  }
});

test('diagnostic output identifies missing fields and extra rights without arbitrary API data',async()=>{
  const results=[bot,{url:''},chat,{...admin,can_edit_messages:true,
    can_send_welcome_messages:undefined,can_private_field:true,custom_title:'private'}];
  const status=await inspectChannel(env,async()=>Response.json({ok:true,result:results.shift()}),true);
  assert.equal(status,'check-permissions unconfirmed-can_send_welcome_messages extra-can_edit_messages unrecognized-right');
});
