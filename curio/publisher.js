import { readCapture, photoForm } from './captures.js';
import { inspectChannel } from './permissions.js';
import { midnight, ranked, readRank, reviewedToday, shortlist } from './selection.js';
import { channelPost } from './media.js';
import { link } from './sources.js';

export const publisherCron = '*/5 6-20 * * *';
// This test timer can never invoke the production publisher directly.
export const rehearsalCron = '*/5 6-18 1 1 *';
const dailyLimit = 12;
const seconds = () => Math.floor(Date.now()/1000);
const stale = 'Preview expired or changed. Reopen /today.';
const blocked = 'Already reserved or blocked by a delivery limit. Check /outbox.';
const uncertain = 'Delivery uncertain. Check the channel and /outbox. Do not retry.';
const disabled = 'Channel sending is disabled.';

export function mode(env) {
  if (env.PUBLISH_MODE === 'preview') return 'preview';
  const automatic = env.PUBLISH_MODE==='automatic' && Number.isFinite(startTime(env)) &&
    /^[1-9]\d{0,15}$/.test(env.TG_OWNER_ID||'') && Number.isSafeInteger(Number(env.TG_OWNER_ID)) &&
    /^[a-zA-Z0-9_-]{32,256}$/.test(env.TG_WEBHOOK_SECRET||'');
  return (automatic || env.PUBLISH_MODE==='manual') && !env.CURIO_TRIAL_UTC &&
    env.PUBLISHER_TOKEN && env.PUBLISHER_BOT_ID && env.PUBLISHER_CHANNEL_ID &&
    typeof env.PUBLISHER_CHANNEL_TITLE === 'string' &&
    /^[^\x00-\x1f\u202a-\u202e\u2066-\u2069]{1,60}$/u.test(env.PUBLISHER_CHANNEL_TITLE)
    ? env.PUBLISH_MODE : 'off';
}

// Only a separate, time-limited operator grant can temporarily supersede
// the private manual mode. All state is rechecked in the reservation below.
export async function rehearsal(env, now=seconds()) {
  if (mode(env)!=='manual' || env.REQUIRE_PRIVATE_CHANNEL!==true ||
      !env.CURIO_MANUAL_SANDBOX || !env.PUBLISHER_BOT_USERNAME) return env;
  const grant=await env.DB.prepare(`SELECT t.* FROM sandbox_once t JOIN controls c
    ON c.slot=t.slot AND c.paused=0 AND c.message_no=t.control_no
    WHERE t.slot=1 AND t.starts<=? AND t.ends>? AND t.channel=? AND lower(t.username)=lower(?)
    AND NOT EXISTS (SELECT 1 FROM publications WHERE reserved>=t.starts)`)
    .bind(now,now,env.PUBLISHER_CHANNEL_ID,env.PUBLISHER_BOT_USERNAME).first();
  if (!grant) return env;
  return {...env,PUBLISH_MODE:'automatic',rehearsal:grant,
    PUBLISH_FROM_UTC:new Date(grant.starts*1000).toISOString().replace('.000Z','Z')};
}

function startTime(env) {
  const value = env.PUBLISH_FROM_UTC;
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value)) return NaN;
  const ms=Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString()===value.replace('Z','.000Z') ? ms/1000 : NaN;
}

// Editing a trial lead after launch must never turn it into a live candidate.
// The private rehearsal has its own immutable high-water mark.
export function launchCutoff(env) {
  return mode(env)==='automatic' && !env.rehearsal ? startTime(env) : 0;
}

function windowError(row,now) {
  if (row.reviewed < midnight(now) || now >= row.until || row.ready > now) return stale;
  const time = now - midnight(now);
  if (time < 9*3600) return 'Quiet hours until 09:00 MSK. Check /today later.';
  if (time >= 22*3600 && row.points < 90) return 'After 22:00 MSK a post needs at least 90 points.';
  return '';
}

async function candidate(env,id,version,now) {
  const {selected,control} = await shortlist(env.DB,now,launchCutoff(env));
  if (control.paused) return {error:'Paused. No channel sends.'};
  const row = selected.find(r=>r.id===id && r.version===version);
  if (!row) return {error:'Outside the current shortlist. Open /today.'};
  return render(env,row,control);
}

async function render(env,row,control) {
  const {version}=row;
  const rank = readRank(row.rank,row);
  const post = channelPost({...row,evidence:link(row.evidence),media:row.media && link(row.media)},rank);
  if (!post) return {error:'Shorten the caption and credit to 1024 characters before posting.'};
  // Bind the card to the reviewed payload, rights, event and destination.
  const snapshot = JSON.stringify([row.event,row.id,version,rank,post,env.PUBLISHER_BOT_ID,
    env.PUBLISHER_CHANNEL_ID,env.PUBLISHER_CHANNEL_TITLE]);
  const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(snapshot));
  const fingerprint = Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
  const photo=rank.capture ? await readCapture(env.DB,row.id,version,rank.capture) : null;
  if (rank.capture && (!photo || photo.length!==rank.preview.bytes))
    return {error:'Screenshot unavailable. Check the desk.'};
  return {row,control,post,fingerprint,photo};
}

export async function preview(env,id,version,now=seconds()) {
  const state = mode(env);
  if (state==='off') return disabled;
  if (state==='manual' && await env.DB.prepare(`SELECT 1 FROM publications p JOIN leads l
    ON p.lead_id=l.id OR p.event=l.event WHERE l.id=?`).bind(id).first()) return blocked;
  const {error,row,control,post,fingerprint} = await candidate(env,id,version,now);
  if (error) return error;
  // Webhook replies cannot carry a multipart photo. Keep stored images private.
  if (row.rank.capture) {
    post.method='sendMessage';
    post.text='Screenshot preview in the private desk · Caption only here\n\n'+post.caption;
    delete post.caption;
    delete post.caption_entities;
    post.link_preview_options={is_disabled:true};
  }
  if (state!=='manual') return post;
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
  const state=mode(env);
  const production=env.CURIO_CHANNEL && !env.configurationConflict;
  const cutoff=launchCutoff(env);
  return ['Channel publishing · '+state,
    env.configurationConflict && 'Conflicting or invalid settings. Delivery disabled.',
    production && 'Target · '+env.PUBLISHER_CHANNEL_TITLE+' ('+env.PUBLISHER_CHANNEL_ID+') · /checkpublisher',
    production && state==='preview' && 'Staged only · No delivery enabled.',
    cutoff && 'New leads and reviews from '+new Date((cutoff+10800)*1000).toISOString().slice(0,19).replace('T',' ')+' MSK',
    cutoff && 'Earlier receipts include private tests. Spacing and the daily limit include those sends.',
    env.rehearsal && 'Private test · one new post at most · stops by '+
      new Date((env.rehearsal.ends+10800)*1000).toISOString().slice(5,16).replace('T',' ')+' MSK · /pause cancels', 'Up to '+dailyLimit+' per day · 45 min apart · Quiet 00:00–09:00 MSK',
    mode(env)==='manual' ? 'Preview via /today. Publish buttons expire within 10 minutes.' :
      mode(env)==='automatic' ? 'Automatic selection from all eligible drafts. /today shows six highlights.' :
      'No channel sends.',
    ...lines, !lines.length && 'No delivery attempts.',
    rows.some(r=>['sending','unknown'].includes(r.status)) &&
      'Check the destination before any further send. Unresolved attempts block delivery.'
  ].filter(Boolean).join('\n');
}

// One atomic conditional write decides all competing approvals, including
// different events. A crash following this write must never unlock a retry.
async function reserve(db,item,now,card,trial,cutoff) {
  const {row,control,fingerprint}=item;
  const result = await db.prepare(`INSERT INTO publications(event,lead_id,version,fingerprint,reserved,status)
    SELECT l.event,l.id,l.version,?,?,'sending'
    FROM leads l JOIN controls c ON c.slot=1 AND c.paused=0 AND c.changed=? AND c.message_no=?
    JOIN draft_rank k ON k.lead_id=l.id AND k.version=l.version
    WHERE l.id=? AND l.version=? AND l.state='draft' AND l.event=? AND k.details=? AND l.reviewed=?
      AND l.body=? AND l.evidence=? AND l.media IS ? AND l.discovered>=?
      AND (? IS NULL OR EXISTS (SELECT 1 FROM post_cards p WHERE p.nonce=? AND p.expires>?
        AND p.fingerprint=? AND p.lead_id=l.id AND p.version=l.version AND p.changed=c.changed
        AND p.message_no=c.message_no))
      AND (? IS NULL OR EXISTS (SELECT 1 FROM sandbox_once t WHERE t.slot=1 AND t.starts=?
        AND t.starts<=? AND t.ends=? AND t.ends>? AND c.message_no=t.control_no
        AND t.channel=? AND t.username=? AND l.id>t.after_id AND l.reviewed>=t.starts
        AND NOT EXISTS (SELECT 1 FROM publications WHERE reserved>=t.starts)))
      AND NOT EXISTS (SELECT 1 FROM feedback f WHERE f.lead_id=l.id AND f.version=l.version
        AND f.rating IN ('dislike','repeat'))
      AND NOT EXISTS (SELECT 1 FROM publications WHERE status IN ('sending','unknown'))
      AND NOT EXISTS (SELECT 1 FROM publications WHERE status='sent' AND finished>?)
      AND (SELECT count(*) FROM publications WHERE status='sent' AND finished>=?)<?
    ON CONFLICT DO NOTHING`).bind(fingerprint,now,control.changed,control.message_no,
      row.id,row.version,row.event,row.details,row.reviewed,row.body,row.evidence,row.media??null,cutoff,
      card?.nonce??null,card?.nonce??null,now,fingerprint,
      trial?.starts??null,trial?.starts??null,now,trial?.ends??null,now,
      trial?.channel??null,trial?.username??null,now-2700,midnight(now),dailyLimit).run();
  return result.meta.changes===1;
}

async function deliver(env,post,transport,photo) {
  const {method,...body}=post;
  try {
    const response = await transport('https://api.telegram.org/bot'+env.PUBLISHER_TOKEN+'/'+method,{
      method:'POST',redirect:'manual',signal:AbortSignal.timeout(8000),
      ...(photo ? {body:photoForm(post,env.PUBLISHER_CHANNEL_ID,photo)} :
        {headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,chat_id:env.PUBLISHER_CHANNEL_ID})})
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
  const item=await candidate(env,card.lead_id,card.version,clock());
  if (item.error || item.fingerprint!==card.fingerprint) return item.error || stale;
  return dispatch(env,item,transport,clock,card);
}

// Both paths share the single reservation and send. Nothing in an incoming
// request can select automatic mode or supply a destination.
async function dispatch(env,item,transport,clock,card) {
  const db=env.DB;
  const {row,fingerprint,post}=item;
  const now=clock();
  const reason=windowError(row,now);
  if (reason) return reason;
  if (!await reserve(db,item,now,card,env.rehearsal,launchCutoff(env))) return blocked;
  try {
    // Recheck the live clock immediately before dispatch. No fallback send.
    const at=clock();
    const result = (card && at>=card.expires) || (env.rehearsal && at>=env.rehearsal.ends) || windowError(row,at) ? {status:'rejected'} :
      await deliver(env,post,transport,item.photo);
    const saved=await db.prepare(`UPDATE publications SET status=?,message_id=?,finished=?
      WHERE event=? AND fingerprint=? AND status='sending'`)
      .bind(result.status,result.id??null,clock(),row.event,fingerprint).run();
    if (saved.meta.changes!==1 || result.status==='unknown') return uncertain;
    return result.status==='sent' ? 'Published · message '+result.id+' · /outbox' :
      'No confirmed post. Attempt locked. Check /outbox.';
  } catch { return uncertain; }
}

async function automaticPick(env,now) {
  const {rows,control}=await reviewedToday(env.DB,now,true,launchCutoff(env));
  if (control.paused) return null;
  const {eligible}=ranked(rows,now);
  for (const row of eligible) {
    if (row.points<80) break;
    if (env.rehearsal && row.id<=env.rehearsal.after_id) continue;
    if (row.reviewed<startTime(env) || windowError(row,now)) continue;
    try {
      const item=await render(env,row,control);
      if (item.post) return item;
    } catch { /* Invalid evidence or media must not block other stories. */ }
  }
  return null;
}

// A fresh scheduled invocation can send at most one item. The event clock
// only limits replay. Eligibility and delivery always use the current clock.
export async function publishNext(env,event,transport=fetch,clock=seconds) {
  if (mode(env)!=='automatic' || event.cron!==(env.rehearsal ? rehearsalCron : publisherCron)) return disabled;
  const now=clock(), scheduled=event.scheduledTime/1000;
  if (!Number.isSafeInteger(event.scheduledTime) || scheduled>now || now-scheduled>=300 ||
      scheduled<startTime(env) || (env.rehearsal && now>=env.rehearsal.ends) || now-midnight(now)<9*3600) return 'Outside window.';
  const available=await env.DB.prepare(`SELECT 1 FROM controls WHERE slot=1 AND paused=0
    AND NOT EXISTS (SELECT 1 FROM publications WHERE status IN ('sending','unknown'))
    AND NOT EXISTS (SELECT 1 FROM publications WHERE status='sent' AND finished>?)
    AND (SELECT count(*) FROM publications WHERE status='sent' AND finished>=?)<?`)
    .bind(now-2700,midnight(now),dailyLimit).first();
  if (!available) return blocked;
  const choice=await automaticPick(env,now);
  if (!choice) return 'No eligible stories.';
  const check=await inspectChannel(env,transport);
  if (check!=='permissions-match') return 'Channel check failed · '+check+'. No send.';
  // Selection, draft or pause state can change during the Telegram checks.
  const current=await automaticPick(env,clock());
  if (!current || current.fingerprint!==choice.fingerprint ||
      current.control.changed!==choice.control.changed ||
      current.control.message_no!==choice.control.message_no || clock()-scheduled>=300) return stale;
  return dispatch(env,current,transport,clock,null);
}
