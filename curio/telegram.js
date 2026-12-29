import { answer, labels } from './assistant.js';
import { lead, link } from './sources.js';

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
  if (statement) ops.push(statement);
  ops.push(db.prepare('DELETE FROM handled WHERE received < unixepoch()-259200'));
  try {
    const results = await db.batch(ops);
    return {changed: statement ? results[1].meta.changes : 0};
  } catch (error) {
    if (await db.prepare('SELECT 1 FROM handled WHERE update_no=?').bind(id).first()) return null;
    throw error;
  }
}

function vote(db, query, update) {
  const match = query.data?.match?.(/^vote:([1-9]\d{0,14}):([1-9]\d{0,9}):(love|like|dislike|rewrite|repeat|clear)$/);
  if (!match) return {notice:()=> 'Кнопка недоступна.'};
  const [,id,version,code] = match;
  const notice = n => n ? 'Сохранено · ' + labels[code][1] : 'Обновите черновик через /drafts.';
  if (code === 'clear') return {
    statement: db.prepare('DELETE FROM feedback WHERE lead_id=? AND version=?').bind(Number(id),Number(version)),
    notice: n => n ? 'Оценки этой версии сброшены.' : 'Нет оценок для сброса.'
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
  const notice = n => n ? '🔎 В очереди на проверку. Публикация отключена.' : 'Уже есть в редакции.';
  if (url) return {statement:lead(db,'Telegram',title || new URL(url).hostname,url),notice};
  if (message.forward_origin && title) {
    // An internal key deduplicates a short forwarded excerpt. Never turn it into a link.
    const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(title));
    const key = 'urn:curio:' + Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
    return {statement:db.prepare(`INSERT INTO leads(source,title,url) VALUES('Telegram',?,?)
      ON CONFLICT(url) DO NOTHING`).bind(title,key),notice};
  }
  return {notice:()=> 'Пришлите ссылку HTTPS, перешлите новость с текстом или откройте /help.'};
}

async function action(db, message) {
  const raw = message.text || message.caption || '';
  // Forwards, bot-supplied content and captions can never act as commands.
  const input = typeof raw === 'string' ? raw : '';
  const command = !message.forward_origin && !message.via_bot && !message.sender_chat &&
    !message.is_automatic_forward && message.text && input.startsWith('/') ? input.trim() : '';
  if (!command) return discovery(db,message,input);
  if (command === '/pause' || command === '/resume') {
    if (!positive(message.date) || !positive(message.message_id)) return {notice:()=> 'Проверьте /status.'};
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
      return {notice:()=> 'Укажите тему до 120 символов. Пример · /watch 7d Модели для Mac'};
    const expires = watch[1] ? Math.floor(Date.now()/1000) + parseInt(watch[1],10)*86400 : null;
    return {
      statement:db.prepare(`INSERT INTO interests(topic,expires) SELECT ?,?
        WHERE (SELECT count(*) FROM interests WHERE expires IS NULL OR expires>unixepoch())<12
        OR EXISTS(SELECT 1 FROM interests WHERE topic=? AND (expires IS NULL OR expires>unixepoch()))
        ON CONFLICT(topic) DO UPDATE SET expires=excluded.expires`).bind(topic,expires,topic),
      notice: n => n ? 'Добавлено · ' + topic + '  /interests' : 'Все 12 мест заняты. Удалите тему через /interests.'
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
  const plan = cb ? vote(db,cb,update.update_id) : await action(db,message);
  const result = await once(db,update.update_id,plan.statement);
  if (!result) return empty();
  if (cb) return json({method:'answerCallbackQuery',callback_query_id:cb.id,text:plan.notice(result.changed)});
  const reply = plan.notice ? plan.notice(result.changed) : await answer(db,plan.command,env.COLLECT==='on');
  return json({method:'sendMessage',chat_id:owner,protect_content:true,link_preview_options:{is_disabled:true},
    ...(typeof reply==='string' ? {text:reply} : reply)});
}
