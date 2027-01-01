import { registry } from './sources.js';

export const healthCron = '10,40 * * * *';
const seconds = () => Math.floor(Date.now()/1000);
const msk = stamp => stamp ? new Date((stamp+10800)*1000).toISOString().slice(0,16).replace('T',' ') : 'none';
const kinds = ['editor','reviews','delivery','sources'];

function watchStart(env) {
  const value = env.HEALTH_FROM_UTC;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && ms > 0 && new Date(ms).toISOString().replace('.000Z','Z') === value &&
    ms % 1000 === 0 && !env.CURIO_TRIAL_UTC ? ms/1000 : null;
}

// Measure completed reviews, including quiet batches. An open page or a new lead
// says nothing about whether an editor could save a decision.
async function snapshot(env,now) {
  const db = env.DB;
  const [{results:[r]},feeds,attempts] = await db.batch([
    db.prepare(`SELECT paused,changed,message_no,
      (SELECT max(created) FROM submissions) AS reviewed,
      (SELECT count(*) FROM editors WHERE expires>?) AS editors,
      EXISTS(SELECT 1 FROM publications WHERE status='unknown'
        OR (status='sending' AND reserved<=?)) AS stuck,
      (SELECT max(reserved) FROM publications WHERE status='rejected') AS rejected
      FROM controls WHERE slot=1`).bind(now,now-300),
    db.prepare('SELECT name,succeeded FROM sources'),
    db.prepare('SELECT kind,delivered FROM health_alerts')
  ]);
  const start = watchStart(env);
  const watching = start !== null && now >= start;
  const since = Math.max(start || 0,r.changed);
  const collecting = env.COLLECT === 'on' && !env.CURIO_TRIAL_UTC;
  const feedsEnabled = registry(env);
  const stale = feedsEnabled.filter(feed => {
    const row = feeds.results.find(s=>s.name===feed.name);
    return now-Math.max(since,row?.succeeded || 0) >= 3*feed.seconds;
  }).length;
  const issues = {
    editor: r.editors===0,
    reviews: now-Math.max(since,r.reviewed || 0) >= 9000,
    delivery: Boolean(r.stuck || (r.rejected && r.rejected>=since && r.rejected>now-3600)),
    sources: collecting && stale>=2
  };
  return {r,watching,collecting,issues,stale,total:feedsEnabled.length,failed:attempts.results.filter(a=>!a.delivered).length};
}

export async function health(env,now=seconds()) {
  const {r,watching,collecting,issues,stale,total,failed} = await snapshot(env,now);
  const alerts = !watching || !env.OWNER_ALERTS ? 'off' : r.paused ? 'paused' : 'configured';
  return [
    'Curio · Health · Moscow time' + (r.paused ? ' · Paused' : ''),
    'Approved browsers · '+r.editors+' · /browsers',
    'Last saved review · '+msk(r.reviewed),
    'Includes quiet and manual reviews. Browser approval alone cannot confirm a running editor.',
    watching && !r.paused && issues.reviews && 'No saved review in 2½ hours. Check the scheduled editor and browser access.',
    'Source monitoring · '+(collecting ? stale+' of '+total+' overdue · /sources' : 'off'),
    r.stuck ? 'Delivery unresolved · Check the channel and /outbox before retrying.' :
      'No stuck deliveries · /outbox',
    r.rejected && 'Last rejection · '+msk(r.rejected),
    'Private alerts · '+alerts,
    failed && 'Unconfirmed alerts · '+failed
  ].filter(Boolean).join('\n');
}

// Disabled unless the operator binds the private notifier AND sets the start.
// No scheduled check touches drafts, publishing grants or delivery reservations.
export async function monitor(env,event,now=seconds()) {
  const scheduled=event.scheduledTime/1000;
  const start=watchStart(env);
  if (!env.OWNER_ALERTS || start===null || event.cron!==healthCron ||
      !Number.isSafeInteger(scheduled) || scheduled<start || scheduled>now || now-scheduled>=300) return;
  const {r,issues}=await snapshot(env,now);
  if (r.paused) return;
  const db=env.DB;
  const claims=await db.batch(kinds.map(kind=>issues[kind] ?
    db.prepare(`INSERT INTO health_alerts(kind,attempted)
      SELECT ?,? FROM controls WHERE slot=1 AND paused=0 AND message_no=?
      ON CONFLICT(kind) DO UPDATE SET attempted=excluded.attempted,delivered=0
        WHERE delivered=0 AND attempted<=?
      RETURNING kind`).bind(kind,now,r.message_no,now-3600) :
    db.prepare('DELETE FROM health_alerts WHERE kind=? AND attempted<?').bind(kind,scheduled)));
  const active=claims.flatMap(c=>c.results || []).map(x=>x.kind);
  if (!active.length) return;
  try {
    const response=await env.OWNER_ALERTS.fetch('https://alerts.internal/notify',{
      method:'POST',body:active.join(','),redirect:'manual',signal:AbortSignal.timeout(10000)
    });
    if (response.status!==204) return;
  } catch { return; }
  await db.batch(active.map(kind=>db.prepare(
    'UPDATE health_alerts SET delivered=1 WHERE kind=? AND attempted=?').bind(kind,now)));
}
