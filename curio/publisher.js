import { inspectChannel } from './permissions.js';
import { midnight, readRank, shortlist } from './selection.js';
import { channelPost } from './media.js';
import { link } from './sources.js';

const seconds = () => Math.floor(Date.now()/1000);
const stale = 'Preview expired or changed. Reopen /today.';
const blocked = 'Already reserved or blocked by a delivery limit. Check /outbox.';
const uncertain = 'Delivery uncertain. Check the channel and /outbox. Do not retry.';
const disabled = 'Channel sending is disabled.';

export function mode(env) {
  if (env.PUBLISH_MODE === 'preview') return 'preview';
  return env.PUBLISH_MODE === 'manual' && !env.CURIO_TRIAL_UTC &&
    env.PUBLISHER_TOKEN && env.PUBLISHER_BOT_ID && env.PUBLISHER_CHANNEL_ID &&
    typeof env.PUBLISHER_CHANNEL_TITLE === 'string' &&
    /^[^\x00-\x1f\u202a-\u202e\u2066-\u2069]{1,60}$/u.test(env.PUBLISHER_CHANNEL_TITLE)
    ? 'manual' : 'off';
}

function windowError(row,now) {
  if (row.reviewed < midnight(now) || now >= row.until || row.ready > now) return stale;
  const time = now - midnight(now);
  if (time < 9*3600) return 'Quiet hours until 09:00 MSK. Check /today later.';
  if (time >= 22*3600 && row.points < 90) return 'After 22:00 MSK a post needs at least 90 points.';
  return '';
}

async function candidate(env,id,version,now) {
  const {selected,control} = await shortlist(env.DB,now);
  if (control.paused) return {error:'Paused. No channel sends.'};
  const row = selected.find(r=>r.id===id && r.version===version);
  if (!row) return {error:'Outside the current shortlist. Open /today.'};
  const rank = readRank(row.rank,row);
  const post = channelPost({...row,evidence:link(row.evidence),media:row.media && link(row.media)},rank);
  if (!post) return {error:'Shorten the caption and credit to 1024 characters before posting.'};
  // Bind the card to the reviewed payload, rights, event and destination.
  const snapshot = JSON.stringify([row.event,row.id,version,rank,post,env.PUBLISHER_BOT_ID,
    env.PUBLISHER_CHANNEL_ID,env.PUBLISHER_CHANNEL_TITLE]);
  const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(snapshot));
  const fingerprint = Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
  return {row,control,post,fingerprint};
}

export async function preview(env,id,version,now=seconds()) {
  const state = mode(env);
  if (state==='off') return disabled;
  const {error,row,control,post,fingerprint} = await candidate(env,id,version,now);
  if (error) return error;
  if (state==='preview') return post;
  const reason = windowError(row,now);
  if (reason) return reason;
  const db = env.DB;
  if (await db.prepare('SELECT 1 FROM publications WHERE event=? OR lead_id=?')
      .bind(row.event,id).first()) return blocked;
  const nonce = crypto.randomUUID();
  await db.batch([
    db.prepare('DELETE FROM post_cards WHERE expires<=?').bind(now),
    db.prepare('INSERT INTO post_cards(nonce,lead_id,version,fingerprint,changed,message_no,expires) VALUES(?,?,?,?,?,?,?)')
      .bind(nonce,id,version,fingerprint,control.changed,control.message_no,Math.min(row.until,now+600))
  ]);
  // Only added to the private copy. Confirmation rebuilds the public payload.
  post.reply_markup.inline_keyboard.push([
    {text:'Publish #' + id + ' v' + version + ' to ' + env.PUBLISHER_CHANNEL_TITLE +
      ' (' + env.PUBLISHER_CHANNEL_ID + ')',callback_data:'publish:'+nonce}
  ]);
  return post;
}

export async function outbox(env) {
  const rows = (await env.DB.prepare(`SELECT lead_id,version,status,message_id,reserved
    FROM publications ORDER BY reserved DESC LIMIT 8`).all()).results;
  const lines = rows.map(r=>'#'+r.lead_id+' v'+r.version+' · '+r.status+
    (r.message_id ? ' · message '+r.message_id : '')+' · '+
    new Date((r.reserved+10800)*1000).toISOString().slice(5,16).replace('T',' ')+' MSK');
  return ['Channel publishing · '+mode(env), 'Up to 6 per day · 45 min apart · Quiet 00:00–09:00 MSK',
    'Preview via /today. Publish buttons expire within 10 minutes.',
    ...lines, !lines.length && 'No delivery attempts.',
    rows.some(r=>['sending','unknown'].includes(r.status)) &&
      'Check the destination before any further send. Unresolved attempts block delivery.'
  ].filter(Boolean).join('\n');
}

// One atomic conditional write decides all competing approvals, including
// different events. A crash following this write must never unlock a retry.
async function reserve(db,card,row,now) {
  const result = await db.prepare(`INSERT INTO publications(event,lead_id,version,fingerprint,reserved,status)
    SELECT l.event,l.id,l.version,p.fingerprint,?,'sending'
    FROM post_cards p JOIN leads l ON l.id=p.lead_id AND l.version=p.version
    JOIN controls c ON c.slot=1 AND c.paused=0 AND c.changed=p.changed AND c.message_no=p.message_no
    JOIN draft_rank k ON k.lead_id=l.id AND k.version=l.version
    WHERE p.nonce=? AND p.expires>? AND p.fingerprint=? AND l.state='draft'
      AND l.event=? AND k.details=? AND l.reviewed=?
      AND NOT EXISTS (SELECT 1 FROM feedback f WHERE f.lead_id=l.id AND f.version=l.version
        AND f.rating IN ('dislike','repeat'))
      AND NOT EXISTS (SELECT 1 FROM publications WHERE status IN ('sending','unknown'))
      AND NOT EXISTS (SELECT 1 FROM publications WHERE status='sent' AND finished>?)
      AND (SELECT count(*) FROM publications WHERE status='sent' AND finished>=?)<6
    ON CONFLICT DO NOTHING`).bind(now,card.nonce,now,card.fingerprint,row.event,row.details,
      row.reviewed,now-2700,midnight(now)).run();
  return result.meta.changes===1;
}

async function deliver(env,post,transport) {
  const {method,...body}=post;
  try {
    const response = await transport('https://api.telegram.org/bot'+env.PUBLISHER_TOKEN+'/'+method,{
      method:'POST',redirect:'manual',signal:AbortSignal.timeout(8000),
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({...body,chat_id:env.PUBLISHER_CHANNEL_ID})
    });
    if (response.status>=300 && response.status<400) return {status:'unknown'};
    const data = await response.json();
    if (response.status>=400 && response.status<500 && data?.ok===false &&
        data.error_code===response.status) return {status:'rejected'};
    const message = data?.result;
    if (response.ok && data?.ok===true && message?.chat?.type==='channel' &&
        message.chat.id===Number(env.PUBLISHER_CHANNEL_ID) &&
        Number.isSafeInteger(message.message_id) && message.message_id>0)
      return {status:'sent',id:message.message_id};
  } catch { /* A transport exception can contain the token. Never log or retry. */ }
  return {status:'unknown'};
}

export async function confirm(env,nonce,transport=fetch,clock=seconds) {
  if (mode(env)!=='manual') return disabled;
  const db=env.DB;
  const card=await db.prepare(`SELECT p.* FROM post_cards p JOIN controls c
    ON c.slot=1 AND c.paused=0 AND c.changed=p.changed AND c.message_no=p.message_no
    WHERE p.nonce=? AND p.expires>?`).bind(nonce,clock()).first();
  if (!card) return stale;
  if (await db.prepare('SELECT 1 FROM publications WHERE lead_id=?').bind(card.lead_id).first())
    return blocked;
  const check=await inspectChannel(env,transport);
  if (check!=='permissions-match') return 'Channel check failed · '+check+'. No send.';
  const {error,row,fingerprint,post}=await candidate(env,card.lead_id,card.version,clock());
  if (error || fingerprint!==card.fingerprint) return error || stale;
  const now=clock();
  const reason=windowError(row,now);
  if (reason) return reason;
  if (!await reserve(db,card,row,now)) return blocked;
  try {
    // Recheck the live clock immediately before dispatch. No fallback send.
    const at=clock();
    const result = at>=card.expires || windowError(row,at) ? {status:'rejected'} :
      await deliver(env,post,transport);
    const saved=await db.prepare(`UPDATE publications SET status=?,message_id=?,finished=?
      WHERE event=? AND fingerprint=? AND status='sending'`)
      .bind(result.status,result.id??null,clock(),row.event,fingerprint).run();
    if (saved.meta.changes!==1 || result.status==='unknown') return uncertain;
    return result.status==='sent' ? 'Published · message '+result.id+' · /outbox' :
      'No confirmed post. Attempt locked. Check /outbox.';
  } catch { return uncertain; }
}
