import { sources } from './sources.js';

const utc = t => t ? new Date(t*1000).toISOString().slice(0,16).replace('T',' ') + ' UTC' : '—';
const short = (s,n) => Array.from(s).slice(0,n).join('');
export const labels = {
  love:['topic','❤️ Love it'], like:['topic','👍 Useful'], dislike:['topic','👎 Skip'],
  rewrite:['writing','✍️ Rewrite'], repeat:['duplicate','♻️ Duplicate']
};

export async function paused(db) {
  return (await db.prepare('SELECT paused FROM controls WHERE slot=1').first()).paused === 1;
}

// These private hints are available only inside the authenticated editor brief.
export async function context(db) {
  const [topics, votes] = await db.batch([
    db.prepare(`SELECT id,topic,expires FROM interests WHERE expires IS NULL OR expires>unixepoch()
      ORDER BY id DESC LIMIT 12`),
    db.prepare(`SELECT l.title,l.event,f.dimension,f.rating FROM feedback f JOIN leads l
      ON l.id=f.lead_id AND l.version=f.version WHERE l.state='draft'
      ORDER BY f.changed DESC,f.rowid DESC LIMIT 12`)
  ]);
  return { interests: topics.results, feedback: votes.results };
}

const help = [
  'Curio · Private desk',
  'Send a link or forward a story for review. Publishing is off.',
  '/drafts — review and rate drafts',
  '/missed — browse held and skipped leads',
  '/status — check queue and pause status',
  '/sources — check sources',
  '/stats — ratings',
  '/profile — interests and recent ratings',
  '/watch 7d Local models — add an interest',
  '/interests — manage your list',
  '/pause and /resume — pause or resume collection and review'
].join('\n');

async function list(db, kind, page) {
  const drafts = kind === 'drafts';
  const filter = drafts ? "state='draft'" : "state IN ('skip','hold')";
  const rows = (await db.prepare(`SELECT id,title,state,reason FROM leads WHERE ${filter}
    ORDER BY reviewed DESC,id DESC LIMIT 6 OFFSET ?`).bind((page-1)*5).all()).results;
  if (!rows.length) return drafts ? 'No drafts yet.' : 'No skipped or held leads.';
  const lines = rows.slice(0,5).map(r => drafts ? '/draft_' + r.id + ' · ' + short(r.title,120) :
    (r.state === 'hold' ? 'On hold' : 'Skipped') + ' · ' + short(r.title,120) + '\n' + short(r.reason,160));
  if (rows.length > 5) lines.push('Next → /' + kind + '_' + (page+1));
  return lines.join('\n\n');
}

async function draft(db, id) {
  const r = await db.prepare("SELECT * FROM leads WHERE id=? AND state='draft'").bind(id).first();
  if (!r) return 'Draft unavailable. Refresh /drafts.';
  const button = code => ({ text: labels[code]?.[1] || 'Clear ratings',
    callback_data: ['vote',r.id,r.version,code].join(':') });
  const urls = [{ text:'Original source ↗', url:r.evidence }];
  if (r.media) urls.push({text:'Demo ↗',url:r.media});
  return {
    text: 'Draft #' + id + ' · Private preview\n\n' + r.body.replace(/\*\*([^*\n]+)\*\*/, '$1'),
    reply_markup: {inline_keyboard:[
      urls, ['love','like','dislike'].map(button), ['rewrite','repeat'].map(button), [button('clear')]
    ]}
  };
}

async function status(db, collect) {
  const counts = (await db.prepare('SELECT state,count(*) AS n FROM leads GROUP BY state').all()).results;
  const n = Object.fromEntries(counts.map(r=>[r.state,r.n]));
  const last = await db.prepare('SELECT max(created) AS stamp FROM submissions').first();
  const issues = await db.prepare("SELECT count(*) AS n FROM sources WHERE state!='ok'").first();
  return [
    (await paused(db)) ? '⏸ Review paused' : 'Review enabled',
    'Collection setting · ' + (collect ? 'on' : 'off'),
    'Channel publishing is off',
    'Inbox · ' + (n.new || 0) + '   On hold · ' + (n.hold || 0),
    'Drafts · ' + (n.draft || 0) + '   Skipped · ' + (n.skip || 0),
    'Last saved batch · ' + utc(last.stamp),
    'Incomplete or failed checks · ' + issues.n + '   /sources'
  ].join('\n');
}

export async function answer(db, command, collect) {
  const item = command.match(/^\/draft_([1-9]\d{0,14})$/);
  if (item) return draft(db,Number(item[1]));
  const queue = command.match(/^\/(drafts|missed)(?:_([1-9]\d{0,5}))?$/);
  if (queue) return list(db,queue[1],Number(queue[2] || 1));
  switch (command) {
    case '/pause': case '/resume': case '/status': return status(db,collect);
    case '/sources': {
      const rows = (await db.prepare('SELECT * FROM sources').all()).results;
      return sources.map(feed => {
        const s = rows.find(r=>r.name===feed.name);
        return feed.name + '\n' + (s ? s.state + ' · +' + s.added + ' · ' + utc(s.attempted) +
          '\nLast success · ' + utc(s.succeeded) : 'Never checked');
      }).join('\n\n');
    }
    case '/stats': {
      const rows = (await db.prepare('SELECT rating,count(*) AS n FROM feedback GROUP BY rating').all()).results;
      return 'Ratings across all versions\n' + (rows.map(r=>labels[r.rating][1] + ' · ' + r.n).join('\n') ||
        'No ratings yet. Open /drafts.');
    }
    case '/profile': case '/interests': {
      const {interests,feedback} = await context(db);
      const topics = interests.map(r=>r.topic + (r.expires ? ' · until ' + utc(r.expires) : '') +
        '  /forget_' + r.id);
      const text = ['Interests · ' + topics.length + ' of 12', ...topics,
        'Add · /watch 7d Local models', 'Use 7d or 30d, or omit the duration to keep the topic.'];
      if (command === '/profile') text.push('Recent ratings on current drafts',
        ...feedback.slice(0,6).map(r=>labels[r.rating][1] + ' · ' + short(r.title,80)));
      return text.join('\n');
    }
    default: return help;
  }
}
