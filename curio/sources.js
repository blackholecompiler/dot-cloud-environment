// Only the fixed registry below can trigger outbound requests. No page crawling.
const project = 'https://github.com/blackholecompiler/dot-cloud-environment';
export const sources = [
  ...['ollama/ollama', 'anomalyco/opencode', 'Comfy-Org/ComfyUI'].map(repo => ({
    provider: 'github', name: repo, seconds: 1800, accept: 'application/vnd.github+json',
    url: 'https://api.github.com/repos/' + repo + '/releases?per_page=5',
    parse: text => releases(repo, text)
  })),
  {
    provider: 'arxiv', name: 'arXiv · cs.AI', seconds: 21600, accept: 'application/atom+xml',
    url: 'https://export.arxiv.org/api/query?search_query=cat:cs.AI&sortBy=submittedDate&sortOrder=descending&max_results=10',
    parse: papers
  }
];

export function link(value) {
  if (typeof value !== 'string' || value.length > 1024 || !/^https:\/\//i.test(value) ||
      /[\s\\\x00-\x1f]/.test(value)) throw Error('link');
  const url = new URL(value);
  if (url.username || url.password || url.port || !url.hostname.includes('.')) throw Error('link');
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_.*|fbclid|gclid|ref|ref_src|affiliate|aff)$/i.test(key)) url.searchParams.delete(key);
  }
  url.hash = '';
  url.searchParams.sort();
  return url.href;
}

export function lead(db, source, title, url, published = null) {
  if (typeof title !== 'string' || !title.trim() || title.length > 500) throw Error('title');
  const clean = title.replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069\s]+/g, ' ').trim();
  if (!clean || (published !== null && !Number.isSafeInteger(published))) throw Error('lead');
  return db.prepare(`INSERT INTO leads(source,title,url,published) VALUES(?,?,?,?)
    ON CONFLICT(url) DO NOTHING`).bind(source, clean, link(url), published);
}

function releases(repo, text) {
  const data = JSON.parse(text);
  if (!Array.isArray(data)) throw Error('format');
  return data.slice(0, 5).filter(r => !r.draft && !r.prerelease).map(r => {
    if (!r.html_url?.startsWith('https://github.com/' + repo + '/releases/tag/') ||
        !r.tag_name || !r.published_at) throw Error('release');
    const label = r.name && !r.name.includes(r.tag_name) ? r.tag_name + ' · ' + r.name : r.name || r.tag_name;
    return [repo + ' · ' + label, r.html_url, Math.floor(Date.parse(r.published_at)/1000)];
  });
}

// Read only Atom text fields from the arXiv API. Never render remote markup.
async function papers(text) {
  if (!/<feed\b/.test(text) || !/<\/feed>\s*$/.test(text)) throw Error('feed');
  // HTMLRewriter parses HTML, where a slash on a non-void tag does not
  // close it. Atom can put several empty categories before <published>.
  // Drop only the empty metadata elements we never read.
  text = text.replace(/<(?:category|arxiv:primary_category)\b[^<>]*\/>/g,'');
  let current;
  const rows = [];
  const reader = new HTMLRewriter().on('feed > entry', {
    element(el) {
      current = { title: '', published: '', id: '' };
      el.onEndTag(() => {
        if (/^https?:\/\/arxiv\.org\/api\/errors/.test(current.id.trim())) throw Error('api');
        const match = current.id.trim().match(/^https?:\/\/arxiv\.org\/abs\/(\d{4}\.\d{4,5})(?:v\d+)?$/);
        if (!match || rows.length >= 10) throw Error('paper');
        const published = Date.parse(current.published.trim());
        if (!Number.isFinite(published)) throw Error('published');
        rows.push([current.title.replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>'),
          'https://arxiv.org/abs/' + match[1], Math.floor(published/1000)]);
        current = null;
      });
    }
  });
  for (const key of ['title','published','id']) {
    reader.on('feed > entry > ' + key, { text(part) { current[key] += part.text; } });
  }
  await reader.transform(new Response(text)).text();
  if (rows.length !== (text.match(/<entry\b/g) || []).length || current ||
      (!rows.length && !/<opensearch:totalResults[^>]*>\s*0\s*<\//i.test(text))) throw Error('entries');
  return rows;
}

async function bounded(response) {
  const limit = 1048576;
  if (!response.body || Number(response.headers.get('Content-Length')) > limit) throw Error('size');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let text = '', size = 0;
  for await (const part of response.body) {
    if ((size += part.length) > limit) throw Error('size');
    text += decoder.decode(part, { stream: true });
  }
  return text + decoder.decode();
}

// Only a provider's own fixed endpoints share its limits. A plain 403
// without rate-limit evidence remains an isolated access failure.
export function delayFor(response, provider, now, streak) {
  const {status,headers} = response;
  const exhausted = provider === 'github' && headers.get('x-ratelimit-remaining') === '0';
  const reset = exhausted ? Number(headers.get('x-ratelimit-reset')) : 0;
  const retry = headers.get('retry-after')?.trim() || '';
  const after = /^\d+$/.test(retry) ? now + Number(retry) : Math.ceil(Date.parse(retry)/1000);
  const sensible = value => Number.isSafeInteger(value) && value >= now && value < 253402300800;
  const throttled = status === 429 || (status === 403 && (exhausted || sensible(after)));
  if (!exhausted && !throttled && !(status === 503 && sensible(after))) return null;
  const seconds = 1800 * 2**Math.min(streak,3);
  return {
    until:Math.max(now + seconds, sensible(reset) ? reset + 1 : 0, sensible(after) ? after : 0),
    label:throttled ? 'rate limited' : 'provider wait'
  };
}

function problem(error) {
  // Never retain an exception, remote payload or error page.
  const reasons = new Map([
    ['size','response too large or empty'], ['feed','expected Atom XML'],
    ['paper','invalid paper ID'], ['entries','incomplete Atom entries'],
    ['published','invalid publication time'], ['title','invalid title'],
    ['release','invalid release'], ['format','expected release list'],
    ['link','invalid source URL'], ['api','arXiv API error']
  ]);
  return 'invalid feed · ' + (reasons.get(error.message) || 'unreadable metadata');
}

async function poll(db, feed) {
  // Recheck the shared gate in the atomic claim, even after a concurrent poll.
  const delay = await db.prepare('SELECT retry_at,streak,unixepoch() AS now FROM source_delays WHERE provider=?')
    .bind(feed.provider).first();
  if (delay && delay.retry_at > delay.now) return {name:feed.name,state:'provider wait'};
  const claim = await db.prepare(`INSERT INTO sources(name,attempted,state)
    SELECT ?,unixepoch(),'checking' WHERE NOT EXISTS (
      SELECT 1 FROM source_delays WHERE provider=? AND retry_at>unixepoch())
    ON CONFLICT(name) DO UPDATE SET attempted=unixepoch(),state='checking',added=0
    WHERE attempted <= unixepoch()-? RETURNING attempted`).bind(feed.name, feed.provider, feed.seconds).first();
  if (!claim) return {name:feed.name,state:'cooldown'};
  const cache = await db.prepare('SELECT etag FROM source_cache WHERE name=?').bind(feed.name).first();
  let state = 'unavailable';
  try {
    const headers = { Accept:feed.accept, 'User-Agent':'Curio/0.2 (+' + project + ')' };
    if (cache) headers['If-None-Match'] = cache.etag;
    const response = await fetch(feed.url, {
      redirect:'manual', signal:AbortSignal.timeout(8000), headers
    });
    const now = Math.floor(Date.now()/1000);
    const wait = delayFor(response,feed.provider,now,delay?.streak || 0);
    if (wait) {
      await db.prepare(`INSERT INTO source_delays(provider,retry_at,streak) VALUES(?,?,1)
        ON CONFLICT(provider) DO UPDATE SET retry_at=max(retry_at,excluded.retry_at),streak=min(3,streak+1)`)
        .bind(feed.provider,wait.until).run();
    }
    const unchanged = response.status === 304 && cache;
    if (!response.ok && !unchanged) {
      state = 'HTTP ' + response.status + (wait ? ' · ' + wait.label :
        response.status === 403 ? ' · access denied' : '');
      throw Error('remote');
    }
    state = 'invalid feed';
    const rows = unchanged ? [] : await feed.parse(await bounded(response));
    const statements = rows.map(row => lead(db, feed.name, ...row));
    state = 'storage error';
    // Store an ETag only in the same transaction as the rows it represents.
    const tag = response.headers.get('etag');
    if (tag && /^(?:W\/)?"[\x21\x23-\x7e]*"$/.test(tag) && tag.length<=200) {
      statements.push(db.prepare('INSERT OR REPLACE INTO source_cache(name,etag) VALUES(?,?)').bind(feed.name,tag));
    } else if (!unchanged && cache) {
      statements.push(db.prepare('DELETE FROM source_cache WHERE name=?').bind(feed.name));
    }
    if (delay && !wait) statements.push(db.prepare('DELETE FROM source_delays WHERE provider=? AND retry_at<=?')
      .bind(feed.provider,claim.attempted));
    const results = statements.length ? await db.batch(statements) : [];
    const added = results.slice(0,rows.length).reduce((n, item) => n + item.meta.changes, 0);
    await db.prepare("UPDATE sources SET succeeded=unixepoch(), state='ok', added=? WHERE name=?")
      .bind(added, feed.name).run();
    return {name:feed.name,state:'ok',added};
  } catch (error) {
    if (error.name === 'TimeoutError') state = 'timeout';
    else if (state === 'invalid feed') state = problem(error);
    await db.prepare('UPDATE sources SET state=? WHERE name=?').bind(state, feed.name).run();
    return {name:feed.name,state};
  }
}

export async function collect(db) {
  const results = [];
  for (const feed of sources) results.push(await poll(db, feed));
  return results;
}
