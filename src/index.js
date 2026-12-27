import { createRemoteJWKSet, jwtVerify } from 'jose';
import { reply, handleTrial } from './page.js';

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

    return handleTrial(request, env);
  };
}

export default { fetch: makeHandler() };
