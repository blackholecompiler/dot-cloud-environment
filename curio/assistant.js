import { mediaCommand, mediaReply, storyText } from './media.js';
import { describe, today } from './selection.js';
import { registry } from './sources.js';

const utc = t => t ? new Date(t*1000).toISOString().slice(0,16).replace('T',' ') + ' UTC' : '—';
const short = (s,n) => Array.from(s).slice(0,n).join('');
export const labels = {
  love:['topic','❤️ Love it'], like:['topic','👍 Useful'], dislike:['topic','👎 Skip'],
  rewrite:['writing','✍️ Rewrite'], repeat:['duplicate','♻️ Duplicate']
};

export async function paused(db) {
  return (await db.prepare('SELECT paused FROM controls WHERE slot=1').first()).paused === 1;
}

const verdicts = {agree:'👍 Good decision',worth:'👎 Worth posting'};
const decisionRows = `SELECT l.id,d.version,d.state,d.reason,d.headline,l.title,l.url,
  d.verdict,d.note FROM decisions d JOIN leads l ON l.id=d.lead_id
  WHERE d.verdict IS NOT NULL OR d.note IS NOT NULL
  ORDER BY d.changed DESC,d.update_no DESC`;

// For older bare links use the decision summary. Never fetch a submitted URL.
function storyTitle(r) {
  if (r.headline) return r.headline;
  if (r.url?.startsWith('https://') && new URL(r.url).hostname === r.title) {
    return r.reason.split(/(?<=[.!?])\s/)[0];
  }
  return short(r.title,120);
}

function example(r) {
  return {id:r.id,version:r.version,title:storyTitle(r),decision:r.state,reason:r.reason,
    feedback:r.verdict ? verdicts[r.verdict] : null,explanation:r.note};
}

// These private hints are available only inside the authenticated editor brief.
export async function context(db) {
  const [topics, votes, examples, requests] = await db.batch([
    db.prepare(`SELECT id,topic,expires FROM interests WHERE expires IS NULL OR expires>unixepoch()
      ORDER BY id DESC LIMIT 12`),
    db.prepare(`SELECT l.title,l.event,f.dimension,f.rating FROM feedback f JOIN leads l
      ON l.id=f.lead_id AND l.version=f.version WHERE l.state='draft'
      ORDER BY f.changed DESC,f.rowid DESC LIMIT 12`),
    db.prepare(decisionRows + ' LIMIT 8'),
    db.prepare(`SELECT l.id,l.version,l.state,l.title,l.url,l.reason,l.evidence,d.headline,d.note,d.verdict
      FROM decisions d JOIN leads l ON l.id=d.lead_id AND l.version=d.version
      WHERE d.requested=1 AND l.state IN ('hold','skip') ORDER BY d.changed,l.id LIMIT 10`)
  ]);
  return { interests:topics.results, feedback:votes.results, examples:examples.results.map(example),
    reconsider:requests.results.map(r=>({...example(r),url:r.url.startsWith('https://') ? r.url : null,
      evidence:r.evidence})) };
}

const help = [
  'Curio · Private desk',
  'Send a link or forward a story for review.',
  '/channelid — look up a channel ID privately',
  '/checkpublisher — check channel permissions without sending',
  '/outbox — channel mode and recent attempts',
  '/browsers — view or revoke editor access',
  '/pair — approve an editor browser',
  '/today — see the strongest drafts and simulated times in Moscow',
  '/drafts — review and rate drafts',
  '/missed — review holds and skips, give feedback or request another look',
  '/examples — browse your selection feedback',
  '/trial — check the 24-hour trial',
  '/health — check reviews, browser access and delivery',
  '/status — check queue and pause status',
  '/sources — check sources',
  '/stats — ratings',
  '/profile — interests and recent ratings',
  '/watch 7d Local models — add an interest',
  '/interests — manage your list',
  '/pause and /resume — pause or resume collection, review and delivery'
].join('\n');

async function missed(db, page) {
  const rows = (await db.prepare(`SELECT l.*,d.headline,d.verdict,d.note,d.requested FROM leads l
    LEFT JOIN decisions d ON d.lead_id=l.id AND d.version=l.version
    WHERE l.state IN ('skip','hold') ORDER BY l.reviewed DESC,l.id DESC LIMIT 2 OFFSET ?`)
    .bind(page-1).all()).results;
  const r = rows[0];
  if (!r) return 'No skipped or held leads.';
  const title = storyTitle(r);
  const reason = r.reason.startsWith(title) ? r.reason.slice(title.length).trim() : r.reason;
  const explain = '/why_' + r.id + '_' + r.version;
  const button = (code,text) => ({text,callback_data:['decision',r.id,r.version,code].join(':')});
  const links = [];
  if (r.url.startsWith('https://')) links.push({text:'Original post ↗',url:r.url});
  if (r.evidence && r.evidence !== r.url) links.push({text:'Evidence ↗',url:r.evidence});
  const text = [
    (r.state === 'hold' ? 'On hold' : 'Skipped') + ' · #' + r.id, title,
    reason,
    verdicts[r.verdict], r.note && 'Your note · ' + r.note, r.requested && '🔄 Review requested',
    'Explain · Paste the copied command, add your reason and send.',
    [page > 1 && '← /missed_' + (page-1), rows.length > 1 && '/missed_' + (page+1) + ' →']
      .filter(Boolean).join('     ')
  ].filter(Boolean).join('\n\n');
  return {text,reply_markup:{inline_keyboard:[
    ...(links.length ? [links] : []),
    [button('agree',verdicts.agree), button('worth',verdicts.worth)],
    [button('again','🔄 Reconsider'),{text:'💬 Explain · Copy',copy_text:{text:explain + ' '}}],
    [button('clear','Clear feedback and request')]
  ]}};
}

function exampleText(r) {
  return ['#' + r.id + ' · ' + (r.decision === 'hold' ? 'On hold' : 'Skipped') + ' · ' + short(r.title,90),
    r.feedback,r.explanation].filter(Boolean).join('\n');
}

async function examples(db,page) {
  const rows = (await db.prepare(decisionRows + ' LIMIT 5 OFFSET ?').bind((page-1)*4).all()).results;
  if (!rows.length) return 'No selection feedback here. Open /missed.';
  const lines = rows.slice(0,4).map(example).map(exampleText);
  if (rows.length > 4) lines.push('Next → /examples_' + (page+1));
  return lines.join('\n\n');
}

// Include only feedback on the displayed revision. A single query gives each
// preview and its checkmarks the same snapshot, including on a concurrent edit.
const draftRows = `SELECT l.id,l.version,l.title,l.body,l.evidence,l.media,
  (SELECT k.details FROM draft_rank k WHERE k.lead_id=l.id AND k.version=l.version) AS details,
  (SELECT group_concat(f.rating) FROM feedback f
   WHERE f.lead_id=l.id AND f.version=l.version) AS ratings
  FROM leads l WHERE l.state='draft'`;

function selected(r) {
  const saved = new Set((r.ratings || '').split(','));
  return Object.keys(labels).filter(code => saved.has(code));
}

function summary(r) {
  return selected(r).map(code=>labels[code][1]).join(' · ');
}

export async function savedRatings(db,id,version) {
  const r = await db.prepare(draftRows + ' AND l.id=? AND l.version=?').bind(id,version).first();
  return r ? summary(r) || 'No ratings yet.' : null;
}

async function list(db, kind, page) {
  if (kind === 'missed') return missed(db,page);
  if (kind === 'examples') return examples(db,page);
  const rows = (await db.prepare(draftRows + ' ORDER BY l.reviewed DESC,l.id DESC LIMIT 6 OFFSET ?').bind((page-1)*5).all()).results;
  if (!rows.length) return 'No drafts yet.';
  const lines = rows.slice(0,5).map(r => '/draft_' + r.id + ' · ' +
    short(r.body?.match(/\*\*([^*\n]+)\*\*/)?.[1] || r.title,120) + (r.ratings ? '\n' + summary(r) : ''));
  if (rows.length > 5) lines.push('Next → /' + kind + '_' + (page+1));
  return lines.join('\n\n');
}

async function draft(db, id, previewVersion = null) {
  const r = await db.prepare(draftRows + ' AND l.id=?').bind(id).first();
  if (!r) return 'Draft unavailable. Refresh /drafts.';
  if (previewVersion !== null && r.version !== previewVersion)
    return 'Draft changed. Open /draft_' + id + ' for the latest preview.';
  const checked = selected(r);
  const button = code => ({ text: (checked.includes(code) ? '✓ ' : '') +
    (labels[code]?.[1] || (code === 'show' ? 'My ratings' : 'Clear ratings')),
    callback_data: ['vote',r.id,r.version,code].join(':') });
  const urls = [{ text:'Original source ↗', url:r.evidence }];
  const rank = r.details && JSON.parse(r.details);
  if (r.media) urls.push({text:rank?.rights ? 'Media ↗' : 'Demo ↗',url:r.media});
  if (rank?.rights) urls.push({text:'Reuse terms ↗',url:rank.rights});
  const keyboard = {inline_keyboard:[
    urls, ['love','like','dislike'].map(button), ['rewrite','repeat'].map(button), [button('show'),button('clear')]
  ]};
  const command = mediaCommand(r,rank);
  if (previewVersion !== null && command) return mediaReply(r,rank,keyboard);
  const prefix = 'Draft #' + id + ' · Private preview · v' + r.version + '\n' +
    (rank ? describe(rank) + '\n' : '') +
    (command ? 'Preview in Telegram · ' + command + '\n' :
      previewVersion !== null ? 'No inline sample available.\n' : '') +
    'Ratings when opened · ' + (summary(r) || 'No ratings yet') + '\n' +
    'Tap My ratings to check or /draft_' + id + ' to refresh.\n\n';
  return {...storyText(r.body,prefix),reply_markup:keyboard};
}

async function status(db, collect, mode, feeds) {
  const counts = (await db.prepare('SELECT state,count(*) AS n FROM leads GROUP BY state').all()).results;
  const n = Object.fromEntries(counts.map(r=>[r.state,r.n]));
  const last = await db.prepare('SELECT max(created) AS stamp FROM submissions').first();
  const issues = await db.prepare("SELECT count(*) AS n FROM sources WHERE state!='ok' AND name IN ("+
    feeds.map(()=>'?').join(',')+")").bind(...feeds.map(feed=>feed.name)).first();
  return [
    (await paused(db)) ? '⏸ Review and delivery paused' : 'Review enabled',
    'Collection setting · ' + (collect ? 'on' : 'off'),
    'Channel publishing is ' + mode + ' · /outbox',
    'Inbox · ' + (n.new || 0) + '   On hold · ' + (n.hold || 0),
    'Drafts · ' + (n.draft || 0) + '   Skipped · ' + (n.skip || 0),
    'Last saved batch · ' + utc(last.stamp),
    'Incomplete or failed checks · ' + issues.n + '   /sources'
  ].join('\n');
}

export async function answer(db, command, collect, mode = 'off', feeds = registry(), cutoff=0) {
  const media = command.match(/^\/media_([1-9]\d{0,14})_([1-9]\d{0,9})$/);
  if (media) return draft(db,Number(media[1]),Number(media[2]));
  const item = command.match(/^\/draft_([1-9]\d{0,14})$/);
  if (item) return draft(db,Number(item[1]));
  const queue = command.match(/^\/(drafts|missed|examples)(?:_([1-9]\d{0,5}))?$/);
  if (queue) return list(db,queue[1],Number(queue[2] || 1));
  switch (command) {
    case '/today': return today(db,undefined,mode,cutoff);
    case '/pause': case '/resume': case '/status': return status(db,collect,mode,feeds);
    case '/sources': {
      const [checks,delays] = await db.batch([
        db.prepare('SELECT * FROM sources'),
        db.prepare('SELECT provider,retry_at FROM source_delays WHERE retry_at>unixepoch()')
      ]);
      return feeds.map(feed => {
        const s = checks.results.find(r=>r.name===feed.name);
        const delay = delays.results.find(r=>r.provider===feed.provider);
        return feed.name + '\n' + (s ? s.state + ' · +' + s.added + ' · ' + utc(s.attempted) +
          '\nLast success · ' + utc(s.succeeded) : 'Never checked') +
          (delay ? '\nProvider wait until ' + utc(delay.retry_at) : '');
      }).join('\n\n');
    }
    case '/stats': {
      const rows = (await db.prepare('SELECT rating,count(*) AS n FROM feedback GROUP BY rating').all()).results;
      return 'Ratings across all versions\n' + (rows.map(r=>labels[r.rating][1] + ' · ' + r.n).join('\n') ||
        'No ratings yet. Open /drafts.');
    }
    case '/profile': case '/interests': {
      const {interests,feedback,examples:recent} = await context(db);
      const topics = interests.map(r=>r.topic + (r.expires ? ' · until ' + utc(r.expires) : '') +
        '  /forget_' + r.id);
      const text = ['Interests · ' + topics.length + ' of 12', ...topics,
        'Add · /watch 7d Local models', 'Use 7d or 30d, or omit the duration to keep the topic.'];
      if (command === '/profile') text.push('Recent ratings on current drafts',
        ...feedback.slice(0,6).map(r=>labels[r.rating][1] + ' · ' + short(r.title,80)));
      if (command === '/profile' && recent.length) text.push('Selection examples · /examples',
        ...recent.slice(0,2).map(exampleText));
      return text.join('\n').slice(0,4000);
    }
    default: return help + '\nChannel publishing is ' + mode;
  }
}
