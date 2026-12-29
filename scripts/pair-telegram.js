// Run only on a trusted, disposable runner. No credentials in arguments or output.
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const endpoint = 'https://curio-desk.siegfried-316.workers.dev/telegram';
const allowed = ['message','callback_query'];
class Stop extends Error {}
function check(ok, reason) { if (!ok) throw new Stop(reason); }

export async function connect(env, send = fetch, wait = ms => new Promise(resolve=>setTimeout(resolve,ms))) {
  const values = (env.CURIO_BOT_SETUP || '').trim().split(/\s+/);
  const token = values.find(v=>/^[1-9]\d{4,15}:[A-Za-z0-9_-]{30,100}$/.test(v));
  const code = values.find(v=>/^curio_[a-f0-9]{24}$/.test(v));
  check(values.length===2 && code && token,'Check the two setup fields.');
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  check(/^[0-9a-f]{32}$/i.test(account) && env.CURIO_DEPLOY_TOKEN,'Missing deployment settings.');
  const cf = 'https://api.cloudflare.com/client/v4/accounts/' + account + '/workers/scripts/curio-desk/secrets';
  const base = 'https://api.telegram.org/bot' + token + '/';
  async function request(url, init, label) {
    const readOnly = init.method==='GET' || ['getMe','getWebhookInfo','getUpdates'].includes(label);
    for (let attempt=0;;attempt++) {
      try {
        return await send(url,{...init,signal:AbortSignal.timeout(10000),redirect:'manual'});
      } catch (error) {
        if (readOnly && attempt<3) {
          await wait(1000 * (attempt+1));
          continue;
        }
        const code = error?.cause?.code;
        const reason = ['ECONNRESET','ETIMEDOUT','UND_ERR_SOCKET','ENETUNREACH','EAI_AGAIN','ENOTFOUND'].includes(code)
          ? code : 'transport';
        throw new Stop(label + ' request uncertain (' + reason + '). Inspect state before retrying.');
      }
    }
  }
  async function api(url, method, data, label, auth=false) {
    const headers = {'Content-Type':'application/json'};
    if (auth) headers.Authorization = 'Bearer ' + env.CURIO_DEPLOY_TOKEN;
    const r = await request(url, {method,headers,body:data ? JSON.stringify(data) : undefined}, label);
    check(r.ok, label + ' rejected (HTTP ' + r.status + ').');
    const result = await r.json().catch(()=>null);
    check(result && (auth ? result.success : result.ok)===true, label + ' could not be verified.');
    return result.result;
  }
  const tg = (method,data={})=>api(base+method,'POST',data,method);
  const bot = await tg('getMe');
  check(bot?.is_bot && String(bot.id)===token.split(':')[0],'Bot identity mismatch.');
  async function pending() {
    let hook = await tg('getWebhookInfo');
    check(hook?.url==='','An existing webhook is configured. No replacement allowed.');
    // No offset or changes to allowed_updates during inspection.
    const updates = await tg('getUpdates',{limit:100,timeout:hook.pending_update_count===0 ? 5 : 0});
    if (hook.pending_update_count===0 && updates?.length) {
      hook = await tg('getWebhookInfo');
      check(hook?.url==='','An existing webhook is configured. No replacement allowed.');
    }
    if (!updates?.length && hook.allowed_updates?.length && !hook.allowed_updates.includes('message')) {
      throw new Stop('Private messages are excluded by the current Telegram subscription. No changes made.');
    }
    check(Array.isArray(updates),'Invalid Telegram update list.');
    if (updates.length!==1 || hook.pending_update_count!==1) {
      const match = updates.filter(u=>u.message?.text==='/start '+code);
      const last = updates.at(-1)?.message;
      const sameChat = !!last && updates.every(u=>u.message?.chat?.type==='private' &&
        u.message?.chat?.id===last.chat.id && u.message?.from?.id===last.chat.id);
      const earlier = updates.slice(0,-1);
      const starts = earlier.filter(u=>u.message?.text==='/start').length;
      const count = Number.isSafeInteger(hook.pending_update_count) ? hook.pending_update_count : 'unknown';
      throw new Stop('Queue inspection: reported=' + count + ', returned=' + updates.length +
        ', proofs=' + match.length + ', lastMatches=' + (last?.text==='/start '+code) +
        ', samePrivateSender=' + sameChat + ', earlierStartCommands=' + starts + '. No updates discarded.');
    }
    const message = updates?.[0]?.message;
    check(updates?.length===1 && message?.chat?.type==='private' &&
      message.from?.is_bot===false && Number.isSafeInteger(message.from.id) && message.from.id>0 &&
      message.chat.id===message.from.id && !message.forward_origin && !message.via_bot &&
      !message.sender_chat && !message.business_connection_id && !message.is_automatic_forward &&
      message.text==='/start '+code && Math.abs(Date.now()/1000-message.date)<3600,
      'No matching fresh private pairing message. No updates discarded.');
    return {owner:String(message.from.id),id:updates[0].update_id};
  }
  console.log('Token verified. Inspecting the existing webhook and pending queue.');
  const pair = await pending();
  console.log('Private pairing proof verified. Checking Worker configuration.');
  const prior = await api(cf,'GET',null,'Read Worker secret names',true);
  check(Array.isArray(prior) && !prior.some(s=>s.name==='TG_OWNER_ID'||s.name==='TG_WEBHOOK_SECRET'),
    'Existing Telegram settings detected. Refusing to overwrite.');
  const credential = randomBytes(32).toString('hex');
  const secret = (name,text)=>({type:'secret_text',name,text});
  const secrets = {
    TG_OWNER_ID:secret('TG_OWNER_ID',pair.owner),
    TG_WEBHOOK_SECRET:secret('TG_WEBHOOK_SECRET',credential)
  };
  await api(cf+'-bulk','PATCH',{secrets},'Set private Worker bindings',true);
  console.log('Private bindings created. Checking Worker readiness.');
  let ready = false;
  for (let n=0;n<12;n++) {
    // When enabled the webhook rejects GET before authentication. No bot material is sent here.
    const probe = await request(endpoint,{method:'GET'},'Worker readiness');
    if (probe.status===405) {ready=true;break;}
    await wait(2500);
  }
  check(ready,'Worker bindings not yet verified. Registration stopped.');
  const latest = await pending();
  check(latest.id===pair.id && latest.owner===pair.owner,'Pairing changed. Registration stopped.');
  console.log('Pairing rechecked. Registering the webhook once.');
  const result = await tg('setWebhook',{url:endpoint,allowed_updates:allowed,max_connections:1,
    drop_pending_updates:false,secret_token:credential});
  check(result===true,'Registration result uncertain. Check webhook status.');
  console.log('Registration acknowledged. Verifying delivery state.');
  for(let n=0;n<10;n++) {
    const state = await tg('getWebhookInfo');
    check(state.url===endpoint && state.max_connections===1 &&
      allowed.every(v=>state.allowed_updates?.includes(v)) && state.allowed_updates.length===2,
      'Unexpected webhook configuration. Inspect before retrying.');
    if (state.pending_update_count===0) return;
    await wait(2000);
  }
  throw new Stop('Webhook configured. Pending update remains. Check Worker health.');
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    await connect(process.env);
    console.log('Private webhook verified. Telegram has no pending updates. Confirm the reply in the private chat.');
  } catch (error) {
    // Transport errors can contain the token-bearing URL. Never print raw exceptions.
    console.error(error instanceof Stop ? error.message : 'Unexpected setup failure. Inspect state before retrying.');
    process.exitCode = 1;
  }
}
