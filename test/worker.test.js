import test from 'node:test';
import assert from 'node:assert/strict';
import { SignJWT, generateKeyPair } from 'jose';
import worker, { makeHandler } from '../src/index.js';

const origin = 'https://trial.example';
const issuer = 'https://trial.cloudflareaccess.com';
const audience = 'test-audience';
const env = { ACCESS_ISSUER: issuer, ACCESS_AUD: audience };
const pair = await generateKeyPair('RS256');
const handle = makeHandler(() => pair.publicKey);
function sign(claims = {}, key = pair.privateKey) {
  return new SignJWT({ iss: issuer, aud: [audience], sub: 'synthetic', exp: Math.floor(Date.now()/1000)+60, ...claims })
    .setProtectedHeader({ alg: 'RS256' }).sign(key);
}
const token = await sign();
const auth = { 'Cf-Access-Jwt-Assertion': token };
function post(body, source = origin) {
  return new Request(origin, { method: 'POST', body, headers: { ...auth, Origin: source,
    'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': String(body.length) } });
}

test('deployment fails closed without configuration or an Access assertion', async () => {
  assert.equal((await worker.fetch(new Request(origin), {})).status, 503);
  assert.equal((await worker.fetch(new Request(origin), env)).status, 403);
  assert.equal((await worker.fetch(new Request(origin, {method: 'POST'}), env)).status, 403);
});

test('rejects wrong issuer, audience, expiry and signing key before any storage access', async () => {
  const other = await generateKeyPair('RS256');
  for (const bad of [await sign({iss: origin}), await sign({aud: 'another'}), await sign({exp: 1}),
                     await sign({}, other.privateKey), 'invalid']) {
    const req = new Request(origin, {headers: {'Cf-Access-Jwt-Assertion': bad}});
    assert.equal((await handle(req, env)).status, 403);
  }
});

test('signed read displays the baseline and prevents caching', async () => {
  const DB = {prepare: () => ({all: async () => ({results: []})})};
  const page = await handle(new Request(origin, {headers: auth}), {...env, DB});
  assert.equal(page.status, 200);
  assert.match(page.headers.get('Cache-Control'), /no-store/);
  assert.equal(page.headers.get('Referrer-Policy'), 'same-origin');
  assert.match(await page.text(), /Save trial A/);
});

test('rejects cross-site and malformed submissions', async () => {
  for (const source of ['https://other.example', 'null']) {
    assert.equal((await handle(post('label=A&previous=', source), env)).status, 403);
  }
  const missing = post('label=A&previous=');
  missing.headers.delete('Origin');
  assert.equal((await handle(missing, env)).status, 403);
  for (const body of ['label=B&previous=', 'label=A&label=B&previous=', 'label=X&previous=', 'label=A&previous=no']) {
    assert.equal((await handle(post(body), env)).status, 400);
  }
  assert.equal((await handle(post('x'.repeat(513)), env)).status, 413);
});
