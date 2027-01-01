import { health } from './health.js';
import { inspectChannel } from './permissions.js';
import { mode, preview, confirm, outbox, launchCutoff } from './publisher.js';
import { trialReport, trialHour } from './trial.js';
import { answer, labels, savedRatings } from './assistant.js';
import { lead, link, registry } from './sources.js';

const positive = n => Number.isSafeInteger(n) && n > 0;
const headers = { 'Cache-Control':'private, no-store', 'X-Content-Type-Options':'nosniff' };
const empty = (status = 200) => new Response(null, {status, headers});
const json = value => Response.json(value, {headers});

function configured(env) {
  return typeof env.TG_OWNER_ID === 'string' && /^[1-9]\d{0,15}$/.test(env.TG_OWNER_ID) &&
    positive(Number(env.TG_OWNER_ID)) && /^[a-zA-Z0-9_-]{32,256}$/.test(env.TG_WEBHOOK_SECRET || '');
}

function authentic(request, secret) {
  const encoder = new TextEncoder();
  const a = encoder.encode(request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '');
  const b = encoder.encode(secret);
  return a.length === b.length && crypto.subtle.timingSafeEqual(a,b);
}

// Telegram calls us. A single method in the HTTP response needs no bot token here.
// Deduplicate in the same transaction as the mutation, even for concurrent retries.
async function once(db, id, statement) {
  const ops = [db.prepare('INSERT INTO handled(update_no) VALUES(?)').bind(id)];
  if (statement) ops.push(...(Array.isArray(statement) ? statement : [statement]));
  ops.push(db.prepare('DELETE FROM handled WHERE received < unixepoch()-259200'));
  try {
    const results = await db.batch(ops);
    return {changed: statement ? results[1].meta.changes : 0};
  } catch (error) {
    if (await db.prepare('SELECT 1 FROM handled WHERE update_no=?').bind(id).first()) return null;
    throw error;
  }
}

// Guard the write inside the same D1 batch as the webhook receipt. An old card
// must never rate a later decision, even if a review lands during the request.
function decision(db, id, version, action, update, note = null) {
  const values = {
    agree: ['verdict=?','agree','Saved · Good decision'],
    worth: ['verdict=?','worth','Saved · Worth posting'],
    again: ['requested=?',1,'Requested · Dot will see this on its next review.'],
    note: ['note=?',note,'Explanation saved. Open /profile to review.'],
    clear: ['verdict=NULL,note=NULL,requested=?',0,'Feedback and review request cleared.']
  };
  const [assignment,value,notice] = values[action];
  const column = action === 'clear' ? 'requested' : assignment.split('=')[0];
  return {
    statement: db.prepare(`INSERT INTO decisions(lead_id,version,state,reason,${column},changed,update_no)
      SELECT id,version,state,reason,?,unixepoch(),? FROM leads
      WHERE id=? AND version=? AND state IN ('hold','skip')
      ON CONFLICT(lead_id,version) DO UPDATE SET ${assignment},
        changed=excluded.changed,update_no=excluded.update_no
      WHERE excluded.update_no>decisions.update_no OR decisions.changed<unixepoch()-86400`)
      .bind(value,update,Number(id),Number(version),value),
    notice: n => n ? notice : 'Decision changed. Refresh /missed.'
  };
}

function vote(db, query, update) {
  const grant = query.data?.match?.(/^editor:([a-f0-9-]{36}):(7|365|cancel)$/);
  if (grant) {
    const [,nonce,choice]=grant;
    const consume=db.prepare('DELETE FROM editor_requests WHERE nonce=?').bind(nonce);
    if (choice==='cancel') return {statement:consume,notice:()=> 'Request closed. Check /browsers.'};
    return {
      statement:[db.prepare(`INSERT INTO editors(fingerprint,expires)
        SELECT fingerprint,unixepoch()+? FROM editor_requests WHERE nonce=? AND expires>unixepoch()
        ON CONFLICT(fingerprint) DO UPDATE SET expires=excluded.expires`).bind(Number(choice)*86400,nonce),consume],
      alert:true,notice:n=>n ? 'Approved for '+choice+' days. Reload the paired browser now. See /browsers.' :
        'Request expired or already used. See /browsers.'
    };
  }
  const card = query.data?.match?.(/^decision:([1-9]\d{0,14}):([1-9]\d{0,9}):(agree|worth|again|clear)$/);
  if (card) return decision(db,card[1],card[2],card[3],update);
  const match = query.data?.match?.(/^vote:([1-9]\d{0,14}):([1-9]\d{0,9}):(love|like|dislike|rewrite|repeat|clear|show)$/);
  if (!match) return {notice:()=> 'This button is no longer available.'};
  const [,id,version,code] = match;
  const current = async () => savedRatings(db,Number(id),Number(version));
  const stale = 'Draft changed. Refresh via /drafts.';
  if (code === 'show') return {
    alert:true,
    notice:async () => {
      const ratings = await current();
      return ratings === null ? stale : 'Draft #' + id + ' · My ratings\n' + ratings;
    }
  };
  const notice = async n => {
    if (!n) return 'Refresh the draft via /drafts.';
    const ratings = await current();
    return ratings === null ? stale : 'Saved · ' + ratings;
  };
  if (code === 'clear') return {
    statement: db.prepare(`DELETE FROM feedback WHERE lead_id=? AND version=?
      AND EXISTS(SELECT 1 FROM leads WHERE id=feedback.lead_id
        AND version=feedback.version AND state='draft')`).bind(Number(id),Number(version)),
    notice: async n => n ? 'Ratings cleared for this version.' : (await current()) === null ? stale : 'No ratings to clear.'
  };
  return {
    statement: db.prepare(`INSERT INTO feedback(lead_id,version,dimension,rating,update_no)
      SELECT id,version,?,?,? FROM leads WHERE id=? AND version=? AND state='draft'
      ON CONFLICT(lead_id,version,dimension) DO UPDATE SET
      rating=excluded.rating, changed=unixepoch(), update_no=excluded.update_no
      WHERE excluded.update_no>feedback.update_no OR feedback.changed<unixepoch()-86400`)
      .bind(labels[code][0],code,update,Number(id),Number(version)),
    notice
  };
}

function extract(message, text) {
  const entities = message.text ? message.entities : message.caption_entities;
  const candidates = [];
  if (Array.isArray(entities)) for (const e of entities) {
    if (e.type === 'text_link') candidates.push(e.url);
    if (e.type === 'url') candidates.push(text.slice(e.offset,e.offset+e.length));
  }
  candidates.push(...(text.match(/https:\/\/[^\s<>"\]]+/gi) || []).map(s => s.replace(/[.,!?;]+$/,'')));
  const origin = message.forward_origin;
  if (origin?.type === 'channel' && /^[a-zA-Z0-9_]{5,32}$/.test(origin.chat?.username || '') &&
      positive(origin.message_id)) candidates.push('https://t.me/' + origin.chat.username + '/' + origin.message_id);
  for (const candidate of candidates) {
    try { return link(candidate); } catch { /* Try the next explicit link. */ }
  }
}

async function discovery(db, message, raw) {
  const url = extract(message,raw);
  const title = raw.replace(/https?:\/\/\S+/gi,' ').replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069\s]+/g,' ')
    .trim().slice(0,480);
  const notice = n => n ? '🔎 Queued for review. Nothing sent.' : 'Already in Curio.';
  if (url) return {statement:lead(db,'Telegram',title || new URL(url).hostname,url),notice};
  if (message.forward_origin && title) {
    // An internal key deduplicates a short forwarded excerpt. Never turn it into a link.
    const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(title));
    const key = 'urn:curio:' + Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
    return {statement:db.prepare(`INSERT INTO leads(source,title,url) VALUES('Telegram',?,?)
      ON CONFLICT(url) DO NOTHING`).bind(title,key),notice};
  }
  return {notice:()=> 'Send an HTTPS link, forward a post with text or open /help.'};
}

async function publisherCheck(env) {
  if (env.configurationConflict) return 'Channel settings · '+env.configurationIssue+' No post sent.';
  if ((mode(env)==='manual' || env.rehearsal) && env.REQUIRE_PRIVATE_CHANNEL===true)
    return 'Private channel · '+await inspectChannel(env)+' · No post sent.';
  if (!env.CURIO_MANUAL_SANDBOX && !env.CURIO_TRIAL_UTC && env.PUBLISHER_CHANNEL_ID && env.PUBLISHER_BOT_ID) {
    const result=await inspectChannel(env,fetch,true);
    if (result!=='permissions-match') return 'Channel check · '+result+' · No post sent.';
    return 'Verified · '+env.PUBLISHER_CHANNEL_TITLE+' ('+env.PUBLISHER_CHANNEL_ID+')\n'+
      'Publisher · '+(env.PUBLISHER_BOT_USERNAME ? '@'+env.PUBLISHER_BOT_USERNAME : env.PUBLISHER_BOT_ID)+
      '\npermissions-match · '+mode(env)+' · No post sent by this check.';
  }
  return 'Publisher unavailable. Check /outbox.';
}

async function action(db, message, update, env) {
  const raw = message.text || message.caption || '';
  // Forwards, bot-supplied content and captions can never act as commands.
  const input = typeof raw === 'string' ? raw : '';
  const command = !message.forward_origin && !message.via_bot && !message.sender_chat &&
    !message.is_automatic_forward && message.text && input.startsWith('/') ? input.trim() : '';
  // The private picker is informational only. Its result never selects a
  // destination, creates a lead or changes a stored setting.
  if (command==='/channelid') return {notice:()=>({
    text:'Choose a channel to see its ID. This cannot connect a channel or publish.',
    reply_markup:{keyboard:[[{text:'Show channel ID',request_chat:{
      request_id:41,chat_is_channel:true,request_title:true
    }}]],resize_keyboard:true,one_time_keyboard:true}
  })};
  if (message.chat_shared && !message.forward_origin && !message.via_bot) {
    const {chat_id:id,title,request_id}=message.chat_shared;
    const valid=request_id===41 && Number.isSafeInteger(id) && /^-100\d{1,12}$/.test(String(id));
    const label=typeof title==='string' ? title.replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,' ').slice(0,128) : '';
    return {notice:()=>({
      text:valid ? 'Selected channel · '+(label || 'Title unavailable')+'\nID · '+id+
        '\nFor reference only. Nothing connected or sent.' : 'No channel ID available. Use /channelid again.',
      reply_markup:{remove_keyboard:true}
    })};
  }
  // Never save a forwarded pairing ID or channel confirmation as an editorial lead.
  if (!command && /^\/(?:pair|testonce|revoke_\w+)(?:@\w+)?(?:\s|$)/i.test(input.trim()))
    return {notice:()=> 'Private command ignored. Send it directly in this chat.'};
  if (!command) return discovery(db,message,input);
  if (/^\/testonce(?:\s|$)/.test(command)) {
    // The supplied ID can only confirm the encrypted target. Never route with it.
    const expected=command.match(/^\/testonce\s+(-[1-9]\d{0,15})$/)?.[1];
    const now=Math.floor(Date.now()/1000);
    const start=Date.parse('2027-01-01T00:00:00Z')/1000;
    const end=Date.parse('2027-01-01T19:00:00Z')/1000;
    if (mode(env)!=='manual' || !env.CURIO_MANUAL_SANDBOX || env.REQUIRE_PRIVATE_CHANNEL!==true ||
        !expected || expected!==env.PUBLISHER_CHANNEL_ID || !positive(message.date) ||
        message.date>now+5 || now-message.date>120 || now<start || now>=end-300)
      return {notice:()=> 'Test unavailable or destination mismatch. Check /outbox.'};
    return {
      statement:db.prepare(`INSERT INTO sandbox_once(slot,channel,username,starts,ends,after_id,control_no)
        SELECT 1,?,?,?,?,coalesce((SELECT max(id) FROM leads),0),message_no FROM controls
        WHERE slot=1 AND paused=0 AND NOT EXISTS (SELECT 1 FROM publications WHERE status IN ('sending','unknown'))
        ON CONFLICT(slot) DO NOTHING`).bind(env.PUBLISHER_CHANNEL_ID,env.PUBLISHER_BOT_USERNAME,now,end),
      notice:n=>n ? 'One private automatic attempt enabled until 22:00 MSK. /pause cancels. See /outbox.' :
        'Test already used or blocked. Check /outbox.'
    };
  }
  if (command==='/browsers') {
    return {notice:async()=>{
      const rows=(await db.prepare(`SELECT substr(fingerprint,1,16) AS id,
        datetime(expires,'unixepoch','+3 hours') AS until_msk FROM editors
        WHERE expires>unixepoch() ORDER BY expires LIMIT 30`).all()).results;
      return ['Approved editors · Moscow time',...rows.map(r=>r.id+' · until '+r.until_msk+'\n/revoke_'+r.id),
        !rows.length && 'No active editors.', 'Use /pair with a full browser ID.'].filter(Boolean).join('\n\n');
    }};
  }
  const revoke=command.match(/^\/revoke_([0-9a-f]{16})$/);
  if (revoke) return {
    statement:[db.prepare(`UPDATE editors SET expires=0 WHERE substr(fingerprint,1,16)=? AND expires>unixepoch()
        AND (SELECT count(*) FROM editors WHERE substr(fingerprint,1,16)=? AND expires>unixepoch())=1`)
        .bind(revoke[1],revoke[1]),
      db.prepare('DELETE FROM editor_requests WHERE substr(fingerprint,1,16)=?').bind(revoke[1])],
    notice:n=>n ? 'Revoked. Future requests from this browser are blocked. /browsers' : 'No unique active match. Check /browsers.'
  };
  if (/^\/pair(?:\s|$)/.test(command)) {
    const id=command.match(/^\/pair\s+([0-9a-f]{64})$/)?.[1];
    if (!id) return {notice:()=> 'Send /pair followed by a space and the complete 64-character ID from your intended browser. Never send a cookie.'};
    const nonce=crypto.randomUUID();
    const button=(text,value)=>({text,callback_data:'editor:'+nonce+':'+value});
    return {
      statement:[db.prepare(`INSERT INTO editor_requests(fingerprint,nonce,expires) VALUES(?,?,unixepoch()+600)
        ON CONFLICT(fingerprint) DO UPDATE SET nonce=excluded.nonce,expires=excluded.expires`).bind(id,nonce),
        db.prepare('DELETE FROM editor_requests WHERE expires<=unixepoch()')],
      notice:()=>({text:'Approve this editor? Compare the entire ID first.\n\n'+id+
        '\n\nCan see private feedback and change drafts. Ranked stories can publish when automation is active. Replaces any previous expiry. Confirm within 10 minutes.',
        reply_markup:{inline_keyboard:[[button('7 days','7'),button('1 year','365'),button('Cancel','cancel')]]}})
    };
  }
  const why = command.match(/^\/why_([1-9]\d{0,14})_([1-9]\d{0,9})(?:\s+([\s\S]+))?$/);
  if (why) {
    const note = (why[3] || '').replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069\s]+/g,' ').trim();
    if (!note || note.length > 300)
      return {notice:()=> 'Add 1–300 characters after ' + command.split(/\s/)[0] + ' and send again.'};
    return decision(db,why[1],why[2],'note',update,note);
  }
  if (command === '/pause' || command === '/resume') {
    if (!positive(message.date) || !positive(message.message_id)) return {notice:()=> 'Check /status.'};
    return {command, statement:db.prepare(`UPDATE controls SET paused=?,changed=?,message_no=?
      WHERE slot=1 AND (changed<? OR (changed=? AND message_no<?))`)
      .bind(Number(command==='/pause'),message.date,message.message_id,message.date,message.date,message.message_id)};
  }
  const remove = command.match(/^\/forget_([1-9]\d{0,14})$/);
  if (remove) return {command:'/interests',statement:db.prepare('DELETE FROM interests WHERE id=?').bind(Number(remove[1]))};
  const watch = command.match(/^\/watch\s+(?:(7d|30d)\s+)?(.+)$/);
  if (watch) {
    const topic = watch[2].trim();
    if (!topic || topic.length>120 || /^(\d+d\b)|https?:\/\//i.test(topic))
      return {notice:()=> 'Use up to 120 characters. Try /watch 7d Models for Mac'};
    const expires = watch[1] ? Math.floor(Date.now()/1000) + parseInt(watch[1],10)*86400 : null;
    return {
      statement:db.prepare(`INSERT INTO interests(topic,expires) SELECT ?,?
        WHERE (SELECT count(*) FROM interests WHERE expires IS NULL OR expires>unixepoch())<12
        OR EXISTS(SELECT 1 FROM interests WHERE topic=? AND (expires IS NULL OR expires>unixepoch()))
        ON CONFLICT(topic) DO UPDATE SET expires=excluded.expires`).bind(topic,expires,topic),
      notice: n => n ? 'Added · ' + topic + '  /interests' : 'All 12 slots are full. Remove a topic via /interests.'
    };
  }
  return {command};
}

export async function webhook(request, env) {
  if (!configured(env)) return empty(404);
  if (request.method!=='POST') return empty(405);
  if (!authentic(request,env.TG_WEBHOOK_SECRET)) return empty(403);
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return empty(415);
  const limit = 131072;
  if (!request.body || Number(request.headers.get('content-length'))>limit) return empty(413);
  // A proxy can stream a request without a Content-Length header.
  const decoder = new TextDecoder();
  let bytes = 0, raw = '';
  for await (const chunk of request.body) {
    if ((bytes += chunk.byteLength) > limit) return empty(413);
    raw += decoder.decode(chunk, {stream:true});
  }
  let update;
  try { update = JSON.parse(raw + decoder.decode()); }
  catch { return empty(400); }
  if (!positive(update?.update_id)) return empty(400);
  const cb = update.callback_query;
  const message = cb ? cb.message : update.message;
  const owner = Number(env.TG_OWNER_ID);
  const from = cb ? cb.from : message?.from;
  if (message?.chat?.type!=='private' || message.chat.id!==owner || from?.id!==owner ||
      from.is_bot || message.business_connection_id || (cb && (typeof cb.id!=='string' ||
      !cb.id || !message.from?.is_bot || message.forward_origin))) return empty();
  const db = env.DB;
  const plan = cb ? vote(db,cb,update.update_id) : await action(db,message,update.update_id,env);
  const result = await once(db,update.update_id,plan.statement);
  if (!result) return empty();
  if (cb && typeof cb.data==='string' && /^publish:[a-f0-9-]{36}$/.test(cb.data)) {
    const text=await confirm(env,cb.data.slice(8));
    return json({method:'answerCallbackQuery',callback_query_id:cb.id,text,show_alert:true});
  }
  if (cb) return json({method:'answerCallbackQuery',callback_query_id:cb.id,
    text:await plan.notice(result.changed),show_alert:plan.alert === true});
  const post=plan.command?.match(/^\/post_([1-9]\d{0,14})_([1-9]\d{0,9})$/);
  const reply = post ? await preview(env,Number(post[1]),Number(post[2])) :
    plan.command==='/health' ? await health(env) :
    plan.command==='/outbox' ? await outbox(env) :
    plan.command==='/checkpublisher' ? await publisherCheck(env) :
    plan.notice ? await plan.notice(result.changed) :
    plan.command === '/trial' ? await trialReport(db,env,mode(env)) :
    await answer(db,plan.command,env.CURIO_TRIAL_UTC ? trialHour(env) !== null : env.COLLECT==='on',mode(env),registry(env),launchCutoff(env));
  if (reply.method) {
    // The formatter chooses one media method. Never accept a destination
    // from a draft, link, incoming command or callback.
    return json({...reply,chat_id:owner,protect_content:true});
  }
  return json({method:'sendMessage',protect_content:false,link_preview_options:{is_disabled:true},
    ...(typeof reply==='string' ? {text:reply} : reply),chat_id:owner});
}
