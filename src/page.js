// Standalone dashboard entry point for the D1-approved session experiment.
// The optional Access adapter imports handleTrial directly, without pairing.
const headers = {
  'Cache-Control': 'private, no-store',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
  // Native form POSTs need a same-origin Origin header for the strict check below.
  'Referrer-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff'
};

export function reply(status, message, extra = {}) {
  return new Response(message, { status, headers: { ...headers, ...extra } });
}

const cookieName = '__Host-dot-trial';
const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');

async function pairedFetch(request, env) {
  const url = new URL(request.url);
  if (url.pathname !== '/') return reply(404, 'Unknown route.');
  if (!env.DB) return reply(503, 'Trial database is not configured.');
  if (url.protocol !== 'https:') return reply(403, 'HTTPS required.');

  const cookie = (request.headers.get('Cookie') || '').split(';')
    .map(c => c.trim()).find(c => c.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
  const known = /^[0-9a-f]{64}$/.test(cookie);
  const session = known ? cookie : hex(crypto.getRandomValues(new Uint8Array(32)));
  const input = new TextEncoder().encode(url.origin + '/' + session);
  const id = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', input)));
  if (known) {
    try {
      const match = await env.DB.prepare(
        'SELECT 1 FROM paired_browser WHERE slot = 1 AND fingerprint = ? AND expires > unixepoch()'
      ).bind(id).first();
      if (match) return handleTrial(request, env);
    } catch {
      return reply(503, 'Browser approval unavailable.');
    }
  }
  if (request.method !== 'GET') return reply(403, 'Browser not approved.');
  const extra = { 'Content-Type': 'text/html; charset=utf-8' };
  if (!known) {
    extra['Set-Cookie'] = cookieName + '=' + session + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=172800';
  }
  return reply(200, `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Pair browser · Dot News</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#172734;background:#f4f6f7;font:16px/1.55 system-ui,sans-serif}
header{background:#122736;color:white;font-size:18px;font-weight:650;padding:20px max(24px,calc(50% - 450px))}
header:before{content:"";display:inline-block;background:#5addbd;width:12px;height:12px;border-radius:50%;margin-right:9px}
main{width:min(550px,92%);margin:9vh auto;padding:clamp(22px,5vw,40px);background:white;border:1px solid #dfe5e9;border-radius:18px}
h1{font-size:30px;line-height:1.2;letter-spacing:-.03em;margin:10px 0}
p,small{color:#506373}strong{font-size:13px;border-radius:20px;padding:4px 10px;background:#fff0d4;color:#824607}
code{display:block;background:#f2f6f8;font:15px/1.6 monospace;overflow-wrap:anywhere;user-select:all;border-radius:8px;padding:14px;margin:6px 0 22px}
a{display:block;text-align:center;padding:11px;background:#096957;color:white;border-radius:8px;font-weight:600;text-decoration:none}
</style></head>
<body><header>Dot News</header><main><strong>Approval required</strong>
<h1>Pair this browser</h1><p>Share the browser ID with the trial owner. After approval, check access in this same browser.</p>
<small>Browser ID</small><code>${id}</code><a href="/">Check access</a>
<p><small>This session lasts up to 48 hours. Only synthetic trial data is available.</small></p></main></body></html>`, extra);
}

export default { fetch: pairedFetch };

export async function handleTrial(request, env) {
  const url = new URL(request.url);
  if (url.pathname !== '/') return reply(404, 'Unknown route.');
  try {
    if (request.method === 'GET') {
      const { results } = await env.DB.prepare('SELECT label, receipt, created FROM trials ORDER BY label').all();
      return reply(200, dashboard(results), { 'Content-Type': 'text/html; charset=utf-8' });
    }
    if (request.method !== 'POST') return reply(405, 'Use GET or POST.', { Allow: 'GET, POST' });
    if (request.headers.get('Origin') !== url.origin) return reply(403, 'Unexpected origin.');
    if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/x-www-form-urlencoded') {
      return reply(415, 'Use the trial form.');
    }
    const size = Number(request.headers.get('Content-Length'));
    if (!Number.isSafeInteger(size) || size <= 0 || size > 512) return reply(413, 'Invalid form size.');
    const form = new URLSearchParams(await request.text());
    const label = form.get('label');
    const previous = form.get('previous')?.trim();
    if ([...form].length !== 2 || !/^[A-D]$/.test(label) || previous === undefined ||
        !(label === 'A' ? previous === '' : /^[0-9a-f]{16}$/.test(previous))) {
      return reply(400, 'Check the label and previous receipt.');
    }
    const result = await save(env.DB, label, previous);
    if (!result) return reply(409, 'Trial conflict. Reload the dashboard and check the last saved label.');
    return reply(303, null, { Location: '/#trial-' + label, 'X-Trial-Receipt': result.receipt });
  } catch {
    return reply(503, 'Storage unavailable. Check the last saved label before retrying.');
  }
}

export async function save(db, label, previous) {
  const prior = { A: '', B: 'A', C: 'B', D: 'C' }[label];
  const receipt = crypto.randomUUID().replaceAll('-', '').slice(-16);
  // A single conditional write prevents two competing requests from branching
  // the receipt chain. Replays read the originally committed receipt.
  await db.prepare(`
    INSERT INTO trials(label, previous, receipt)
    SELECT ?1, ?2, ?3
    WHERE COALESCE((SELECT label FROM trials ORDER BY label DESC LIMIT 1), '') = ?4
      AND COALESCE((SELECT receipt FROM trials ORDER BY label DESC LIMIT 1), '') = ?2
    ON CONFLICT(label) DO NOTHING
  `).bind(label, previous, receipt, prior).run();
  return db.prepare('SELECT receipt FROM trials WHERE label = ? AND previous = ?')
    .bind(label, previous).first();
}

const stages = ['Baseline', 'Short gap', 'Next day', 'Revocation'];
const letters = 'ABCD';
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export function dashboard(rows) {
  const last = rows.at(-1);
  const next = letters[rows.length];
  const steps = stages.map((stage, i) => {
    const row = rows[i];
    const state = row ? (i === 3 ? 'alert' : 'saved') : i === rows.length ? 'current' : '';
    return `<li class="${state}" id="trial-${letters[i]}"><b>${letters[i]}</b><div><strong>${stage}</strong>
      <small>${row ? escape(row.created).replace('T', ' ').replace('Z',' UTC') : i === 3 ? 'Should be blocked' : state ? 'Up next' : 'Pending'}</small></div>
      ${row ? '<code>' + escape(row.receipt) + '</code>' : ''}</li>`;
  }).join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Session trial · Dot News</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f4f6f7;color:#172734;font:16px/1.5 system-ui,sans-serif}
header{background:#122736;color:white}nav,main{max-width:980px;margin:auto;padding:20px 24px}
nav,.line,li{display:flex;align-items:center;gap:14px}nav{justify-content:space-between;font-size:14px}
nav strong{font-size:18px}nav strong:before{content:"";display:inline-block;background:#5addbd;width:12px;height:12px;border-radius:50%;margin-right:9px}
nav span{color:#b7d4da}main{padding-top:48px}h1{font-size:clamp(30px,5vw,44px);line-height:1.15;letter-spacing:-.04em;margin:0}
p,small,footer{color:#506373}p{margin:10px 0 28px}.grid{display:grid;grid-template-columns:1.25fr 1fr;gap:20px}
section{background:white;border:1px solid #dfe5e9;border-radius:16px;padding:24px}
h2{font-size:19px;margin:0}.line{justify-content:space-between;margin-bottom:12px}.line span{font-size:13px;font-weight:600;background:#e1f4ef;padding:4px 10px;border-radius:20px;color:#09644f}
ol{list-style:none;padding:0;margin:0}li{min-height:84px;border-top:1px solid #edf0f2;flex-wrap:wrap;padding:12px 0}
li b{display:grid;place-items:center;width:34px;height:34px;border-radius:50%;background:#eef1f4;color:#536879}
.saved b{background:#d7f7ec;color:#06664d}.current b{background:#153b50;color:white}.alert b{background:#ffe5cf;color:#983b00}
small,label{display:block;font-size:13px}code{font:14px monospace;user-select:all;overflow-wrap:anywhere}li code{margin-left:auto}
aside{padding:14px;margin:16px 0;background:#f3f6f8;border-radius:8px}aside code{font-size:17px}
input,select,button{padding:11px;width:100%;border-radius:8px;border:1px solid #bac8d1;background:white;color:inherit;font:inherit}
label{font-weight:600;margin:14px 0 5px}button{cursor:pointer;background:#096957;color:white;border:0;margin-top:20px;font-weight:650}button:hover{background:#075544}
footer{padding-top:20px;font-size:13px}li:target{background:#f0fbf7}
@media(max-width:800px){.grid{grid-template-columns:1fr}main{padding:28px 16px}section{padding:18px}nav{padding:16px}}
</style></head>
<body><header><nav><strong>Dot News</strong><span>Private experiment</span></nav></header>
<main><h1>Session trial</h1><p>Check whether a scheduled editor can return and continue the same record.</p>
<div class="grid"><section><div class="line"><h2>Trial history</h2><span>${rows.length} saved</span></div><ol>${steps}</ol></section>
<section><h2>Record a visit</h2><aside>${last ? '<small>Latest receipt · ' + escape(last.label) + '</small><code>' + escape(last.receipt) + '</code>' : 'No records yet. Start with A.'}</aside>
${next ? `<form method="post" action="/">
<label for="label">Trial label</label><select id="label" name="label"><option>${next}</option></select>
<label for="previous">Previous receipt</label><input id="previous" name="previous" maxlength="16" autocomplete="off" spellcheck="false" ${last ? 'required pattern="[0-9a-f]{16}"' : 'readonly'}>
<small>${last ? 'Copy the latest receipt shown above.' : 'Leave empty for the baseline.'}</small>
${next === 'D' ? '<p>Revoke access first. Saving D indicates a failed test.</p>' : ''}
<button>Save trial ${next}</button></form>` : '<strong>Unexpected write. Review access before continuing.</strong>'}
</section></div><footer>Synthetic data only · No Telegram connection · All times UTC</footer></main></body></html>`;
}
