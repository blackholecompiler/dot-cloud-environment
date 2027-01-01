import { mediaCommand, previewInfo } from './media.js';
import { link } from './sources.js';

const weights = { wow:6, usefulness:5, relevance:4, novelty:3, presentation:2 };
const day = 86400;
const moscow = 3*3600;
export const midnight = now => Math.floor((now + moscow)/day)*day - moscow;
const clock = time => new Date((time + moscow)*1000).toISOString().slice(11,16);

function instant(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value.replace('Z','.000Z')) throw Error('UTC timestamp');
  return value;
}

// Copy known inputs in fixed order so JSON key order never changes a retry receipt.
// Verification and rights are editor attestations. No remote URL is fetched here.
export function readRank(input, draft) {
  if (!input || input.verified !== true || draft.body.startsWith('👀')) throw Error('verification');
  const rank = { verified:true };
  for (const key of Object.keys(weights)) {
    const n = input[key];
    if (!Number.isInteger(n) || n < 0 || n > 5) throw Error(key);
    rank[key] = n;
  }
  const { need, asset } = input;
  if (!['text','image','video','audio'].includes(need) ||
      !['none','link','image','video','audio'].includes(asset) ||
      (need === 'text' && draft.body.startsWith('🎬')) ||
      Boolean(draft.media) !== (asset !== 'none')) throw Error('media');
  rank.need = need;
  rank.asset = asset;
  if (asset !== 'none' && asset !== 'link') {
    rank.rights = link(input.rights);
  } else if (input.rights != null) throw Error('rights');
  if (input.preview != null) rank.preview = previewInfo(rank,draft.media,input.preview);
  rank.occurred = instant(input.occurred);
  if (input.expires != null) {
    rank.expires = instant(input.expires);
    if (rank.expires <= rank.occurred) throw Error('expired');
  }
  return rank;
}

export function score(rank) {
  const base = Object.entries(weights).reduce((sum,[key,w]) => sum + w * rank[key],0);
  // A poster is useful for a clip, but cannot demonstrate motion or sound.
  const penalty = rank.need === 'text' ? 0 : rank.asset === 'none' ? 38 :
    !rank.preview ? 23 : rank.asset === rank.need ? 0 : 12;
  return { points:Math.max(0,base-penalty), penalty };
}

export function describe(rank) {
  const {points,penalty} = score(rank);
  const asset = rank.asset === 'none' ? 'text only' : !rank.preview ? 'demo link' : rank.asset + ' preview';
  return points + '/100 · ' + asset + (penalty ? ' (−' + penalty + ' for missing ' + rank.need + ')' : '');
}

// Eligible stories have a common order but only the review view has six slots.
export function ranked(rows, now) {
  const start = midnight(now);
  const eligible = [];
  let unranked = 0, excluded = 0;
  for (const r of rows) {
    if (r.reviewed < start || r.reviewed > now) continue;
    if (!r.details) { unranked++; continue; }
    const rank = JSON.parse(r.details);
    const occurred = Date.parse(rank.occurred)/1000;
    const until = Math.min(occurred + day, rank.expires ? Date.parse(rank.expires)/1000 : Infinity);
    if (r.blocked || occurred > now || until <= now || rank.verified !== true) { excluded++; continue; }
    const {points} = score(rank);
    eligible.push({...r,rank,points,until,ready:Math.ceil(Math.max(occurred,r.reviewed)/60)*60});
  }
  eligible.sort((a,b) => b.points-a.points || b.reviewed-a.reviewed || b.id-a.id);
  return {eligible,unranked,excluded};
}

export function simulate(rows, now) {
  const {eligible,unranked,excluded} = ranked(rows,now);
  const start = midnight(now);
  // Keep the higher-ranked choice if two candidates cannot both fit.
  let selected = [];
  for (const r of eligible) {
    if (r.points < 80 || selected.length === 6) break;
    if (selected.some(p=>p.event === r.event)) continue;
    const trial = replay([...selected,r],start);
    if (trial) selected = trial;
  }
  return {selected, reserve:eligible.length-selected.length, unranked, excluded};
}

function replay(picks,start) {
  let next = start + 9*3600;
  const pending = new Set(picks);
  const times = new Map();
  while (pending.size) {
    next = Math.max(next,Math.min(...Array.from(pending,r=>r.ready)));
    const r = picks.find(p=>pending.has(p) && p.ready <= next);
    if (next >= r.until || next >= start + day || (next >= start + 22*3600 && r.points < 90)) return null;
    times.set(r,clock(next));
    pending.delete(r);
    next += 45*60;
  }
  return picks.map(r=>({...r,time:times.get(r)}));
}

export async function reviewedToday(db, now, unsent=false, cutoff=0) {
  const [control, drafts] = await db.batch([
    db.prepare('SELECT paused,changed,message_no FROM controls WHERE slot=1'),
    db.prepare(`SELECT l.id,l.version,l.media,l.event,l.reviewed,l.body,l.evidence,k.details,
      EXISTS(SELECT 1 FROM feedback f WHERE f.lead_id=l.id AND f.version=l.version
        AND f.rating IN ('dislike','repeat')) AS blocked
      FROM leads l LEFT JOIN draft_rank k ON k.lead_id=l.id AND k.version=l.version
      WHERE l.state='draft' AND l.reviewed BETWEEN ? AND ? AND l.discovered>=?
        ${unsent ? 'AND NOT EXISTS (SELECT 1 FROM publications p WHERE p.lead_id=l.id OR p.event=l.event)' : ''}`).bind(Math.max(midnight(now),cutoff),now,cutoff)
  ]);
  return {rows:drafts.results,control:control.results[0]};
}

export async function shortlist(db,now,cutoff=0) {
  const {rows,control}=await reviewedToday(db,now,true,cutoff);
  return {...simulate(rows,now),control};
}

export async function today(db, now = Math.floor(Date.now()/1000), mode = 'off', cutoff=0) {
  const {selected,reserve,unranked,excluded,control} = await shortlist(db,now,cutoff);
  const stop = control.paused;
  const date = new Date((now+moscow)*1000).toISOString().slice(0,10);
  return [
    'Curio · Today · ' + date + ' MSK',
    stop ? 'Paused · Preview only' : 'Simulated times · Publishing ' + mode,
    ...(mode==='automatic' && !stop ? ['Other qualifying drafts can also post. See /outbox.'] : []),
    ...(mode !== 'off' && !stop ? ['Open /post_ID_VERSION to preview. Nothing sends on open. See /outbox.'] : []),
    'Top 6 · Quiet hours 00:00–09:00 MSK',
    '',
    ...selected.map(r=>{
      const title = r.body.split('**')[1]?.split('\n')[0] || 'Draft';
      const command = mediaCommand(r,r.rank);
      return '/draft_' + r.id + ' · ' + Array.from(title).slice(0,96).join('') +
        '\n' + describe(r.rank) + (stop ? '' : ' · ' + r.time) +
        (command ? '\nPreview ' + command : '') +
        (mode !== 'off' && !stop ? '\nChannel preview /post_' + r.id + '_' + r.version : '');
    }),
    ...(selected.length ? [] : ['No picks yet.']),
    '',
    selected.length + ' selected · ' + reserve + ' reserve · ' + unranked + ' unranked · ' + excluded + ' excluded',
    'All drafts /drafts · Holds and skips /missed'
  ].join('\n');
}
