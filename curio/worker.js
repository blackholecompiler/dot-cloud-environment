import { maxPng, readCapture, upload } from './captures.js';
import { channelPost } from './media.js';
import { monitor, healthCron } from './health.js';
import { publisherBindings } from './permissions.js';
import { publishNext, publisherCron, rehearsal, rehearsalCron } from './publisher.js';
import { readRank } from './selection.js';
import { collectSlot, trialHour, windowStart } from './trial.js';
import { webhook } from './telegram.js';
import { paused } from './assistant.js';
import policy from '../editorial/handbook.md';
import { collect, lead, link } from './sources.js';
import { pairing, desk } from './view.js';

const cookieName = '__Host-curio';
const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
async function digest(text) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
}

function reply(status, message, headers = {}) {
  return new Response(message, { status, headers: {
    'Cache-Control': 'private, no-store', 'Referrer-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
    ...headers
  }});
}
const html = { 'Content-Type': 'text/html; charset=utf-8' };
const back = path => reply(303, null, { Location: path });

// Return only static field hints. Never reflect draft content or raw exceptions.
class InvalidDecision extends Error {}

function field(name, s, max) {
  if (typeof s !== 'string' || !s.trim() || s.length > max)
    throw new InvalidDecision(name + ' requires 1–' + max + ' characters.');
  return s.trim();
}

function urlField(name, value) {
  try { return link(value); }
  catch { throw new InvalidDecision(name + ' requires an HTTPS URL without credentials or a custom port (max 1024 characters).'); }
}

function review(row,capture) {
  const { id, version, state, reason } = row ?? {};
  if (!Number.isSafeInteger(id) || id < 1) throw new InvalidDecision('Use the positive integer id from the brief.');
  if (!Number.isSafeInteger(version) || version < 0) throw new InvalidDecision('Use the integer version from the brief.');
  if (!['hold','skip','draft'].includes(state)) throw new InvalidDecision('Set state to hold, skip or draft.');
  const item = { id, version, state, reason: field('reason',reason,400) };
  if (capture && (state!=='draft' || !row.rank || row.media))
    throw new InvalidDecision('Attach one screenshot to a ranked text draft with no media URL.');
  if (state !== 'draft') {
    if (row.headline) item.headline = field('headline',row.headline,160).replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069\s]+/g,' ').trim();
    if (row.evidence) item.evidence = urlField('evidence',row.evidence);
    return item;
  }
  item.event = field('event',row.event,100).toLowerCase();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)+$/.test(item.event))
    throw new InvalidDecision('event needs two or more hyphen-separated parts using a–z and 0–9, e.g. editor-release.');
  item.body = field('body',row.body,3000);
  if (!/^(?:⚡|🎁|🛠|🖥|🚀|🧠|🎬|🔎|👀)\ufe0f?\s+\*\*[^*\n]+\*\*\s+[\s\S]+$/u.test(item.body) ||
      !/[\p{L}]/u.test(item.body.split('**').slice(2).join('')))
    throw new InvalidDecision('Start body with one handbook emoji, a space, **Headline** and a separate sentence.');
  if (/https?:\/\//i.test(item.body))
    throw new InvalidDecision('Remove links from body. Use the evidence and media fields.');
  item.evidence = urlField('evidence',row.evidence);
  item.media = row.media ? urlField('media',row.media) : null;
  if (row.rank != null && row.rank !== '') {
    try {
      const input=typeof row.rank === 'string' ? JSON.parse(row.rank) : row.rank;
      if (input?.capture!==undefined) throw Error('capture');
      if (capture) {
        if (input?.need!=='text' || input.asset!=='image' || input.preview) throw Error('capture');
        input.capture=capture.digest;
        input.preview={bytes:capture.bytes,mime:'image/png',credit:capture.credit};
      }
      item.rank=readRank(input,item);
      if (capture && !channelPost(item,item.rank)) throw Error('caption');
    }
    catch (error) {
      const hint = error.message;
      if (error instanceof SyntaxError) throw new InvalidDecision('Check the JSON syntax of rank.');
      if (/^(wow|usefulness|novelty|relevance|presentation)$/.test(hint))
        throw new InvalidDecision('rank.' + hint + ' needs a whole number from 0 to 5.');
      const hints = new Map([
        ['caption','Shorten the caption including credit to 1024 characters.'],
        ['capture','Use the screenshot form with need text, asset image and no preview, capture or media field.'],
        ['category','Use rank.category news, reset, tool, demo or research.'],
        ['ownerPick','Optional rank.ownerPick must be boolean and cannot extend resets.'],
        ['verification','Only rank verified drafts. Omit rank for leaks or unverified stories.'],
        ['media','Check rank.need and rank.asset. Use a media URL unless asset is none. 🎬 requires non-text media.'],
        ['rights','Supply rank.rights only for image, video or audio assets.'],
        ['link','rank.rights needs an HTTPS link to reuse terms.'],
        ['media preview','Check rank.preview MIME type, bytes, credit and direct URL. Omit preview if uncertain.'],
        ['UTC timestamp','Use UTC seconds for rank.occurred and optional rank.expires, e.g. 2026-01-01T10:00:00Z.'],
        ['expired','rank.expires must be later than rank.occurred.']
      ]);
      throw new InvalidDecision(hints.get(hint) || 'Check rank against the handbook example.');
    }
  }
  return item;
}

async function submit(db, rows, revision, path, quietSlot = null, capture = null) {
  if (!Array.isArray(rows) || rows.length > 10) return reply(400, 'Submit a JSON array with up to 10 decisions.');
  const items = [];
  for (const [index,row] of rows.entries()) {
    try { items.push(review(row,capture)); }
    catch (error) {
      const hint = error instanceof InvalidDecision ? error.message : 'Check the decision fields.';
      return reply(400, 'Decision ' + (index+1) + ' of ' + rows.length + ' · ' + hint + ' No changes saved.');
    }
  }
  const ids = [...new Set(items.map(r => r.id))];
  if (ids.length !== items.length) return reply(400, 'Use each lead ID only once per batch.');
  // A quiet review gets a separate receipt each hour. Replays within it remain idempotent.
  const receipt = !items.length && quietSlot !== null ? [revision,items,quietSlot] : [revision,items];
  const key = await digest(JSON.stringify(receipt));
  const replay = () => db.prepare('SELECT digest FROM submissions WHERE digest=?').bind(key).first();
  if (await replay()) return back(path + '?saved=' + items.length);
  if (ids.length) {
    const found = await db.prepare('SELECT id,source FROM leads WHERE id IN (' + ids.map(() => '?').join(',') + ')')
      .bind(...ids).all();
    if (found.results.length !== ids.length) return reply(409, 'Lead missing. Refresh the list.');
    const sources=new Map(found.results.map(r=>[r.id,r.source]));
    if (items.some(r=>r.rank?.ownerPick && sources.get(r.id)!=='Telegram'))
      return reply(400,'Use rank.ownerPick only for a lead submitted in the owner chat. No changes saved.');
  }
  // The CHECK constraint rejects -1 and rolls back the entire batch on a stale edit.
  const statements = items.map(r => db.prepare(`UPDATE leads SET
    version=CASE WHEN version=? THEN version+1 ELSE -1 END,
    state=?, reason=?, event=?, evidence=?, body=?, media=?, handbook=?, reviewed=unixepoch()
    WHERE id=?`).bind(r.version, r.state, r.reason, r.event ?? null, r.evidence ?? null,
      r.body ?? null, r.media ?? null, revision, r.id));
  for (const r of items) if (r.rank) {
    statements.push(db.prepare('INSERT INTO draft_rank(lead_id,version,details) VALUES(?,?,?)')
      .bind(r.id,r.version+1,JSON.stringify(r.rank)));
  }
  if (capture) {
    const r=items[0];
    statements.push(db.prepare(`INSERT INTO captures(lead_id,version,digest,png)
      VALUES(?,?,?,?)`).bind(r.id,r.version+1,capture.digest,capture.png));
  }
  // A new version consumes the previous review request without erasing its feedback.
  for (const r of items) if (r.state !== 'draft' && r.headline) {
    statements.push(db.prepare(`INSERT INTO decisions(lead_id,version,state,reason,headline)
      VALUES(?,?,?,?,?)`).bind(r.id,r.version+1,r.state,r.reason,r.headline));
  }
  statements.push(db.prepare('INSERT INTO submissions(digest,handbook,count) VALUES(?,?,?)')
    .bind(key, revision, items.length));
  try { await db.batch(statements); }
  catch (error) {
    if (await replay()) return back(path + '?saved=' + items.length);
    if (/constraint/i.test(error.message)) return reply(409, 'This list changed or a draft already covers the event. Refresh the list before trying again. No changes were saved.');
    throw error;
  }
  return back(path + '?saved=' + items.length);
}

async function handle(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (url.protocol !== 'https:') return reply(403, 'HTTPS required.');
  if (path === '/telegram') return webhook(request,env);
  if (!['/', '/brief', '/capture'].includes(path)) return reply(404, 'Unknown route.');
  if (!['GET','POST'].includes(request.method)) return reply(405, 'Use GET or POST.');
  const post = request.method === 'POST';
  if (post && request.headers.get('Origin') !== url.origin) return reply(403, 'Unexpected origin.');
  const token = request.headers.get('Cookie')?.split(';').map(s => s.trim())
    .find(s => s.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
  const known = /^[0-9a-f]{64}$/.test(token);
  const session = known ? token : hex(crypto.getRandomValues(new Uint8Array(32)));
  const fingerprint = await digest(url.origin + '/' + session);
  const db = env.DB;
  const approval = known && await db.prepare('SELECT expires-unixepoch() AS remaining FROM editors WHERE fingerprint=? AND expires>unixepoch()')
    .bind(fingerprint).first();
  const cookie = age => cookieName+'='+session+'; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age='+age;
  if (!approval) {
    if (post || path==='/capture') return reply(403, 'Browser not approved.');
    const extra = known ? {} : { 'Set-Cookie': cookie(172800) };
    return reply(200, pairing(fingerprint), { ...html, ...extra });
  }
  const revision = (await digest(policy)).slice(0, 16);
  if (path==='/capture') {
    if (!post) {
      const id=Number(url.searchParams.get('id')),version=Number(url.searchParams.get('version'));
      if (![id,version].every(n=>Number.isSafeInteger(n) && n>0)) return reply(400,'Invalid draft.');
      const bytes=await readCapture(db,id,version);
      return bytes ? reply(200,bytes,{'Content-Type':'image/png','X-Content-Type-Options':'nosniff',
        'Cross-Origin-Resource-Policy':'same-origin'}) : reply(404,'Screenshot unavailable.');
    }
    const size=Number(request.headers.get('Content-Length'));
    if (!Number.isSafeInteger(size) || size<1 || size>maxPng+32768) return reply(413,'Invalid upload size.');
    if (request.headers.get('Content-Type')?.split(';')[0]!=='multipart/form-data') return reply(415,'Use the screenshot form.');
    if (await paused(db)) return reply(423,'Review is paused.');
    let form,row,capture;
    try {
      form=await request.formData();
      if (form.get('revision')!==revision) return reply(409,'Refresh the handbook.');
      if (form.get('permission')!=='confirmed') return reply(400,'Confirm reuse rights and check for private details.');
      row=JSON.parse(form.get('decision'));
      capture=await upload(form.get('photo'));
      capture.credit=form.get('credit');
    } catch { return reply(400,'Check the decision JSON and static RGB or RGBA PNG (up to 768 KiB).'); }
    return submit(db,[row],revision,'/brief',null,capture);
  }
  const enabled = !env.CURIO_TRIAL_UTC && env.COLLECT === 'on';
  // Refresh only the browser's retention. A GET never extends the server grant.
  if (!post) return reply(200, await desk(db, url, policy, revision, enabled, env),
    {...html,'Set-Cookie':cookie(Math.min(365*86400,Math.max(172800,approval.remaining)))});
  if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/x-www-form-urlencoded')
    return reply(415, 'Use the form.');
  const size = Number(request.headers.get('Content-Length'));
  if (!Number.isSafeInteger(size) || size < 1 || size > 131072) return reply(413, 'Invalid size.');
  const form = new URLSearchParams(await request.text());
  if (form.get('revision') !== revision) return reply(409, 'The handbook changed. Refresh the page.');
  if (form.get('action') !== 'add' && await paused(db))
    return reply(423, 'Review is paused. You can still add links.');
  switch (form.get('action')) {
    case 'collect':
      if (!enabled) return reply(403, 'Collection disabled.');
      await collect(db,env);
      return back(path);
    case 'add': {
      let statement;
      try { statement = lead(db, 'Manual', form.get('title'), form.get('url')); }
      catch { return reply(400, 'Check the title and HTTPS link.'); }
      const result = await statement.run();
      return back(path + '?added=' + result.meta.changes);
    }
    case 'review': {
      const row = Object.fromEntries(form);
      return submit(db, [{ ...row, id: Number(row.id), version: Number(row.version) }], revision, path);
    }
    case 'batch': {
      let rows;
      try { rows = JSON.parse(form.get('rows')); }
      catch { return reply(400, 'Check the JSON syntax.'); }
      const hour = trialHour(env);
      return submit(db, rows, revision, path, hour === null ? Math.floor(Date.now()/3600000)*3600000 : windowStart(env) + hour*3600000);
    }
    default: return reply(400, 'Unknown action.');
  }
}

export default {
  async fetch(request, env) {
    try { return await handle(request, await rehearsal(publisherBindings(env))); }
    catch { return reply(503, 'Curio is temporarily unavailable. Check your saved decisions before trying again.'); }
  },
  async scheduled(event, env) {
    if (event.cron===healthCron) return monitor(env,event);
    if (event.cron===rehearsalCron) {
      const current=await rehearsal(publisherBindings(env));
      if (current.rehearsal) await publishNext(current,event);
      return;
    }
    if (event.cron===publisherCron) {
      // A missed cleanup never extends read access or blocks regular delivery.
      if (new Date(event.scheduledTime).getUTCMinutes()===0)
        await env.DB.prepare('DELETE FROM captures WHERE created<=unixepoch()-172800').run().catch(()=>{});
      await publishNext(publisherBindings(env),event);
      return;
    }
    if (env.CURIO_TRIAL_UTC) return collectSlot(env,event.scheduledTime);
    if (event.cron==='0,30 * * * *' && env.COLLECT === 'on' && !await paused(env.DB))
      await collect(env.DB,env);
  }
};
