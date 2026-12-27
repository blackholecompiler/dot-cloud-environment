import { createRemoteJWKSet, jwtVerify } from 'jose';
import { dashboard } from './page.js';

const headers = {
  'Cache-Control': 'private, no-store',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff'
};

function reply(status, message, extra = {}) {
  return new Response(message, { status, headers: { ...headers, ...extra } });
}

let cached;
function keys(issuer) {
  if (cached?.issuer !== issuer) {
    cached = { issuer, resolve: createRemoteJWKSet(new URL('/cdn-cgi/access/certs', issuer)) };
  }
  return cached.resolve;
}

// Only the local tests inject a key resolver. The deployed entry point always
// uses the configured team's JWKS, never a URL supplied in a request.
export function makeHandler(resolve = keys) {
  return async (request, env) => {
    const { ACCESS_ISSUER: issuer, ACCESS_AUD: audience } = env;
    if (!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer) || !audience?.trim()) {
      return reply(503, 'Access is not configured.');
    }
    const token = request.headers.get('Cf-Access-Jwt-Assertion');
    if (!token) return reply(403, 'Sign in through Cloudflare Access.');
    try {
      await jwtVerify(token, resolve(issuer), {
        issuer, audience, algorithms: ['RS256'], requiredClaims: ['exp', 'sub']
      });
    } catch {
      return reply(403, 'Access verification failed.');
    }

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
      if (form.size !== 2 || !/^[A-D]$/.test(label) || previous === undefined ||
          !(label === 'A' ? previous === '' : /^[0-9a-f]{16}$/.test(previous))) {
        return reply(400, 'Check the label and previous receipt.');
      }
      const result = await save(env.DB, label, previous);
      if (!result) return reply(409, 'Trial conflict. Reload the dashboard and check the last saved label.');
      return reply(303, null, { Location: '/#trial-' + label, 'X-Trial-Receipt': result.receipt });
    } catch {
      return reply(503, 'Storage unavailable. Check the last saved label before retrying.');
    }
  };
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

export default { fetch: makeHandler() };
