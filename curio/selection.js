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
  const rank = { verified:true, scoring:2 };
  const category=input.category===undefined ? 'news' : input.category;
  if (!['news','reset','tool','demo','research'].includes(category)) throw Error('category');
  rank.category=category;
  if (input.ownerPick!==undefined && typeof input.ownerPick!=='boolean') throw Error('ownerPick');
  if (input.ownerPick===true) {
    if (category==='reset') throw Error('ownerPick');
    rank.ownerPick=true;
  }
  for (const key of Object.keys(weights)) {
    const n = input[key];
    if (!Number.isInteger(n) || n < 0 || n > 5) throw Error(key);
    rank[key] = n;
  }
  const { need, asset } = input;
  if (input.capture!==undefined) {
    if (need!=='text' || asset!=='image' || draft.media || !input.preview ||
        typeof input.capture!=='string' || !/^[a-f0-9]{64}$/.test(input.capture)) throw Error('capture');
    rank.capture=input.capture;
  }
  if (!['text','image','video','audio'].includes(need) ||
      !['none','link','image','video','audio'].includes(asset) ||
      (need === 'text' && (draft.body.startsWith('🎬') || category==='demo')) ||
      Boolean(draft.media || rank.capture) !== (asset !== 'none')) throw Error('media');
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
  // Don't promote an old reserve just because the Worker was updated.
  if (rank.scoring!==2) {
    const penalty = rank.need === 'text' ? 0 : rank.asset === 'none' ? 38 :
      !rank.preview ? 23 : rank.asset === rank.need ? 0 : 12;
    return {points:Math.max(0,base-penalty),penalty,bonus:0};
  }
  const essential = rank.need !== 'text';
  const matching = rank.preview && rank.asset===rank.need;
  const bonus = matching ? 10 : !essential && rank.preview ? 5 : 0;
  const penalty = !essential || matching ? 0 :
    rank.asset==='link' || rank.asset===rank.need ? 5 : 20;
  return {points:Math.min(100,Math.max(0,base+bonus-penalty)),bonus,penalty};
}

export function deadline(rank,source) {
  const event=Date.parse(rank.occurred)/1000;
  let end=event+day;
  if (rank.scoring===2) {
    if (rank.category==='reset') {
      // Overnight announcements get at least the first hour of the morning.
      const start=midnight(event);
      end=Math.max(event+6*3600,event<start+9*3600 ? start+10*3600 : 0);
    } else if (rank.ownerPick && source==='Telegram') end=event+7*day;
    else if (rank.category==='demo' || rank.category==='research') end=event+3*day;
    else if (rank.category==='tool') end=event+2*day;
  }
  return Math.min(end,rank.expires ? Date.parse(rank.expires)/1000 : Infinity);
}

export function describe(rank) {
  const {points,penalty,bonus} = score(rank);
  const asset = rank.capture ? 'screenshot · view in desk' : rank.asset === 'none' ? 'text only' : !rank.preview ? 'demo link' : rank.asset + ' preview';
  return points + '/100 · ' + asset + (penalty ? ' (−' + penalty + ' for missing ' + rank.need + ')' :
    bonus ? ' (+' + bonus + ' media, capped at 100)' : '');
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
    const until = deadline(rank,r.source);
    if (!Number.isFinite(until) || r.blocked || occurred > now || until <= now || rank.verified !== true) { excluded++; continue; }
    const {points} = score(rank);
    eligible.push({...r,rank,points,until,ready:Math.ceil(Math.max(occurred,r.reviewed)/60)*60});
  }
  eligible.sort((a,b) => b.points-a.points ||
    Number(b.rank.category==='reset')-Number(a.rank.category==='reset') ||
    score(b.rank).bonus-score(a.rank).bonus || b.reviewed-a.reviewed || b.id-a.id);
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
    db.prepare(`SELECT l.id,l.version,l.source,l.media,l.event,l.reviewed,l.body,l.evidence,k.details,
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
