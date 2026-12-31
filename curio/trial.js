import { collect, sources } from './sources.js';

const halfHour = 1800000;
const day = 48 * halfHour;

// The release injects an absolute UTC start. Cron expressions alone repeat yearly.
export function windowStart(env) {
  const start = Date.parse(env.CURIO_TRIAL_UTC || '');
  return Number.isFinite(start) && start % 3600000 === 0 ? start : null;
}

export function trialHour(env, now = Date.now()) {
  const start = windowStart(env);
  if (start === null || now < start || now >= start + day) return null;
  return Math.floor((now-start)/3600000);
}

export async function collectSlot(env, scheduled, now = Date.now(), run = collect) {
  const start = windowStart(env);
  if (trialHour(env,now) === null || trialHour(env,scheduled) === null ||
      !Number.isFinite(scheduled) || scheduled > now || now-scheduled >= halfHour) return;
  const slot = start + Math.floor((scheduled-start)/halfHour)*halfHour;
  const db = env.DB;
  const claimed = await db.prepare(`INSERT INTO trial_checks(slot,state)
    SELECT ?, CASE WHEN paused THEN 'paused' ELSE 'running' END FROM controls WHERE slot=1
    ON CONFLICT(slot) DO NOTHING RETURNING state`).bind(slot/1000).first();
  if (claimed?.state !== 'running') return;
  // A killed invocation stays visible as running. Never retry a whole slot blindly.
  const results = await run(db);
  const state = results.some(x=>x.state !== 'ok' && x.state !== 'cooldown') ? 'partial' : 'ok';
  await db.prepare('UPDATE trial_checks SET state=?,results=?,finished=unixepoch() WHERE slot=?')
    .bind(state,JSON.stringify(results),slot/1000).run();
}

export async function trialReport(db,env,mode='off') {
  const start = windowStart(env);
  if (start === null) return 'No collection trial configured.';
  const begin = start/1000, end = (start+day)/1000;
  const [slots,batches,history] = await db.batch([
    db.prepare(`SELECT state,count(*) AS n FROM trial_checks WHERE slot>=? AND slot<? GROUP BY state`).bind(begin,end),
    db.prepare(`SELECT count(*) AS total,count(CASE WHEN count=0 THEN 1 END) AS quiet
      FROM submissions WHERE created>=? AND created<?`).bind(begin,end),
    db.prepare('SELECT results FROM trial_checks WHERE slot>=? AND slot<? AND results IS NOT NULL').bind(begin,end)
  ]);
  const n = Object.fromEntries(slots.results.map(r=>[r.state,r.n]));
  const b = batches.results[0];
  const counts = new Map(sources.map(({name})=>[name,{ok:0,failed:0,wait:0,added:0}]));
  for (const row of history.results) {
    for (const result of JSON.parse(row.results)) {
      const c = counts.get(result.name);
      if (!c || result.state === 'cooldown') continue;
      if (result.state === 'provider wait') c.wait++;
      else if (result.state === 'ok') { c.ok++; c.added += result.added || 0; }
      else c.failed++;
    }
  }
  const phase = Date.now()<start ? 'Pending' : Date.now()<start+day ? 'Active' : 'Finished';
  return [
    'Curio · 24-hour trial · ' + phase,
    'Start · ' + new Date(start).toISOString().slice(0,16).replace('T',' ') + ' UTC',
    'Collector slots recorded · ' + slots.results.reduce((sum,r)=>sum+r.n,0) + '/48',
    'OK · ' + (n.ok||0) + '   Partial · ' + (n.partial||0),
    'Paused · ' + (n.paused||0) + '   Unfinished · ' + (n.running||0),
    'Saved batches · ' + b.total + '   Quiet · ' + b.quiet,
    ...Array.from(counts,([name,c])=>name + ' · ' + c.ok + ' OK · ' + c.failed + ' failed · ' + c.wait + ' deferred · +' + c.added),
    'Batch counts include manual reviews. Check Scheduled for actual Dot runs and /sources for coverage.',
    'Publishing ' + mode
  ].join('\n');
}
