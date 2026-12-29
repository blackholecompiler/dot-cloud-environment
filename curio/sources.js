// Only the fixed registry below can trigger outbound requests. No page crawling.
const project = 'https://github.com/blackholecompiler/dot-cloud-environment';
export const sources = [
  ...['ollama/ollama', 'anomalyco/opencode', 'Comfy-Org/ComfyUI'].map(repo => ({
    name: repo, seconds: 1800, accept: 'application/vnd.github+json',
    url: 'https://api.github.com/repos/' + repo + '/releases?per_page=5',
    parse: text => releases(repo, text)
  })),
  {
    name: 'arXiv · cs.AI', seconds: 21600, accept: 'application/atom+xml',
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
    return [repo + ' · ' + label, r.html_url, Date.parse(r.published_at)/1000];
  });
}

// Read only Atom text fields from the arXiv API. Never render remote markup.
async function papers(text) {
  if (!/<feed\b/.test(text) || !/<\/feed>\s*$/.test(text)) throw Error('feed');
  let current;
  const rows = [];
  const reader = new HTMLRewriter().on('feed > entry', {
    element(el) {
      current = { title: '', published: '', id: '' };
      el.onEndTag(() => {
        const match = current.id.trim().match(/^https?:\/\/arxiv\.org\/abs\/(\d{4}\.\d{4,5})(?:v\d+)?$/);
        if (!match || rows.length >= 10) throw Error('paper');
        rows.push([current.title.replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>'),
          'https://arxiv.org/abs/' + match[1], Date.parse(current.published.trim())/1000]);
        current = null;
      });
    }
  });
  for (const key of ['title','published','id']) {
    reader.on('feed > entry > ' + key, { text(part) { current[key] += part.text; } });
  }
  await reader.transform(new Response(text)).text();
  if (rows.length !== (text.match(/<entry\b/g) || []).length || current ||
      (!rows.length && !/<opensearch:totalResults[^>]*>0<\//i.test(text))) throw Error('entries');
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

async function poll(db, feed) {
  // A concurrent refresh cannot issue a second fetch for the same interval.
  const claim = await db.prepare(`INSERT INTO sources(name,attempted,state) VALUES(?,unixepoch(),'checking')
    ON CONFLICT(name) DO UPDATE SET attempted=unixepoch(),state='checking',added=0
    WHERE attempted <= unixepoch()-? RETURNING attempted`).bind(feed.name, feed.seconds).first();
  if (!claim) return {name:feed.name,state:'cooldown'};
  let state = 'unavailable';
  try {
    const response = await fetch(feed.url, {
      redirect: 'manual', signal: AbortSignal.timeout(8000),
      headers: { Accept: feed.accept, 'User-Agent': 'Curio/0.1 (+' + project + ')' }
    });
    if (!response.ok) {
      state = 'HTTP ' + response.status;
      throw Error('remote');
    }
    state = 'invalid feed';
    const rows = await feed.parse(await bounded(response));
    const statements = rows.map(row => lead(db, feed.name, ...row));
    state = 'storage error';
    const results = statements.length ? await db.batch(statements) : [];
    const added = results.reduce((n, item) => n + item.meta.changes, 0);
    await db.prepare("UPDATE sources SET succeeded=unixepoch(), state='ok', added=? WHERE name=?")
      .bind(added, feed.name).run();
    return {name:feed.name,state:'ok',added};
  } catch (error) {
    if (state === 'unavailable' && error.name === 'TimeoutError') state = 'timeout';
    await db.prepare('UPDATE sources SET state=? WHERE name=?').bind(state, feed.name).run();
    return {name:feed.name,state};
  }
}

export async function collect(db) {
  const results = [];
  for (const feed of sources) results.push(await poll(db, feed));
  return results;
}
