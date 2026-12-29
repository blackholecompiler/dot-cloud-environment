import { sources } from './sources.js';

const utc = t => t ? new Date(t*1000).toISOString().slice(0,16).replace('T',' ') + ' UTC' : '—';
const short = (s,n) => Array.from(s).slice(0,n).join('');
export const labels = {
  love:['topic','❤️ Отлично'], like:['topic','👍 Полезно'], dislike:['topic','👎 Мимо'],
  rewrite:['writing','✍️ Переписать'], repeat:['duplicate','♻️ Повтор']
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
  'Curio · Личная редакция',
  'Пришлите ссылку или перешлите новость для проверки. Публикация отключена.',
  '/drafts — черновики и оценки',
  '/missed — что отложили или пропустили',
  '/status — очередь и пауза',
  '/sources — проверки источников',
  '/stats — оценки',
  '/profile — интересы и недавние оценки',
  '/watch 7d Локальные модели — добавить интерес',
  '/interests — изменить список',
  '/pause и /resume — остановить и возобновить сбор и разбор'
].join('\n');

async function list(db, kind, page) {
  const drafts = kind === 'drafts';
  const filter = drafts ? "state='draft'" : "state IN ('skip','hold')";
  const rows = (await db.prepare(`SELECT id,title,state,reason FROM leads WHERE ${filter}
    ORDER BY reviewed DESC,id DESC LIMIT 6 OFFSET ?`).bind((page-1)*5).all()).results;
  if (!rows.length) return drafts ? 'Пока нет черновиков.' : 'Нет пропущенных или отложенных материалов.';
  const lines = rows.slice(0,5).map(r => drafts ? '/draft_' + r.id + ' · ' + short(r.title,120) :
    (r.state === 'hold' ? 'Проверить' : 'Пропущено') + ' · ' + short(r.title,120) + '\n' + short(r.reason,160));
  if (rows.length > 5) lines.push('Дальше → /' + kind + '_' + (page+1));
  return lines.join('\n\n');
}

async function draft(db, id) {
  const r = await db.prepare("SELECT * FROM leads WHERE id=? AND state='draft'").bind(id).first();
  if (!r) return 'Черновик недоступен. Обновите /drafts.';
  const button = code => ({ text: labels[code]?.[1] || 'Сбросить оценки',
    callback_data: ['vote',r.id,r.version,code].join(':') });
  const urls = [{ text:'Первоисточник ↗', url:r.evidence }];
  if (r.media) urls.push({text:'Демо ↗',url:r.media});
  return {
    text: 'Черновик №' + id + ' · Только для вас\n\n' + r.body.replace(/\*\*([^*\n]+)\*\*/, '$1'),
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
    (await paused(db)) ? '⏸ Разбор на паузе' : 'Разбор разрешён',
    'Сбор в настройках · ' + (collect ? 'включён' : 'выключен'),
    'Публикация в канал отключена',
    'Входящие · ' + (n.new || 0) + '   Проверить · ' + (n.hold || 0),
    'Черновики · ' + (n.draft || 0) + '   Пропущено · ' + (n.skip || 0),
    'Последний сохранённый пакет · ' + utc(last.stamp),
    'Незавершённые проверки и ошибки · ' + issues.n + '   /sources'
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
          '\nУспешно · ' + utc(s.succeeded) : 'Ещё не проверяли');
      }).join('\n\n');
    }
    case '/stats': {
      const rows = (await db.prepare('SELECT rating,count(*) AS n FROM feedback GROUP BY rating').all()).results;
      return 'Оценки всех версий\n' + (rows.map(r=>labels[r.rating][1] + ' · ' + r.n).join('\n') ||
        'Оценок пока нет. Откройте /drafts.');
    }
    case '/profile': case '/interests': {
      const {interests,feedback} = await context(db);
      const topics = interests.map(r=>r.topic + (r.expires ? ' · до ' + utc(r.expires) : '') +
        '  /forget_' + r.id);
      const text = ['Интересы · ' + topics.length + ' из 12', ...topics,
        'Добавить · /watch 7d Локальные модели', 'Срок · 7d, 30d или без срока, если его не указать'];
      if (command === '/profile') text.push('Последние оценки текущих черновиков',
        ...feedback.slice(0,6).map(r=>labels[r.rating][1] + ' · ' + short(r.title,80)));
      return text.join('\n');
    }
    default: return help;
  }
}
