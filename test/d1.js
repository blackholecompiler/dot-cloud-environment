import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { generateKeyPair, SignJWT } from 'jose';
import { makeHandler } from '../src/index.js';

import paired from '../src/page.js';

const platform = await getPlatformProxy({ persist: false });
try {
  const { DB } = platform.env;
  const migration = await readFile(new URL('../migrations/0001_trials.sql', import.meta.url), 'utf8');
  await DB.prepare(migration).run();
  const pairing = await readFile(new URL('../migrations/0002_pairing.sql', import.meta.url), 'utf8');
  await DB.prepare(pairing).run();
  const issuer = 'https://trial.cloudflareaccess.com';
  const env = { DB, ACCESS_ISSUER: issuer, ACCESS_AUD: 'trial' };
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const token = await new SignJWT({sub:'synthetic'}).setProtectedHeader({alg:'RS256'})
    .setAudience('trial').setIssuer(issuer).setExpirationTime('2m').sign(privateKey);
  const handle = makeHandler(() => publicKey);
  const origin = 'https://trial.example';
  const headers = { 'Cf-Access-Jwt-Assertion': token };
  const submit = (label, previous, signed = true) => {
    const body = new URLSearchParams({ label, previous });
    return handle(new Request(origin, { method:'POST', body, headers: {
      ...(signed ? headers : {}), Origin:origin, 'Content-Length':String(body.toString().length)
    }}), env);
  };
  const receipt = response => {
    assert.equal(response.status, 303);
    const id = response.headers.get('X-Trial-Receipt');
    assert.match(id, /^[0-9a-f]{16}$/);
    return id;
  };
  const visit = (cookie = '') => paired.fetch(new Request(origin, {headers:{Cookie:cookie}}), env);
  const firstView = await visit();
  const setCookie = firstView.headers.get('Set-Cookie');
  assert.match(setCookie, /HttpOnly; Secure; SameSite=Lax/);
  const browser = setCookie.split(';')[0];
  const fingerprint = (await firstView.text()).match(/<code>([0-9a-f]{64})<\/code>/)[1];
  assert.ok(!browser.includes(fingerprint));
  const otherBrowser = (await visit()).headers.get('Set-Cookie').split(';')[0];
  const baseline = () => paired.fetch(new Request(origin, {
    method:'POST', body:'label=A&previous=', headers:{Cookie:browser, Origin:origin,
      'Content-Length':'17', 'Content-Type':'application/x-www-form-urlencoded'}
  }), env);
  assert.equal((await baseline()).status, 403);
  await DB.prepare('INSERT INTO paired_browser(slot, fingerprint) VALUES(1, ?)').bind(fingerprint).run();
  assert.match(await (await visit(browser)).text(), /Save trial A/);
  assert.match(await (await visit(otherBrowser)).text(), /Approval required/);
  assert.match(await (await visit('__Host-dot-trial=' + fingerprint)).text(), /Approval required/);
  const a = receipt(await baseline());
  assert.equal(receipt(await submit('A','')), a);
  await DB.prepare('UPDATE paired_browser SET expires=unixepoch()-1').run();
  assert.equal((await baseline()).status, 403);
  await DB.prepare('DELETE FROM paired_browser WHERE slot=1').run();
  assert.match(await (await visit(browser)).text(), /Approval required/);
  assert.equal((await baseline()).status, 403);
  assert.equal((await submit('C',a)).status, 409);
  const [first, second] = await Promise.all([submit('B',a),submit('B',a)]);
  const b = receipt(first);
  assert.equal(receipt(second), b);
  assert.equal((await submit('C',a)).status, 409);
  const c = receipt(await submit('C',b));
  assert.equal(receipt(await submit('C',b)), c);
  assert.equal(receipt(await submit('B',a)), b);
  assert.equal((await submit('B',c)).status, 409);
  assert.equal((await submit('D',c,false)).status, 403);
  const page = await handle(new Request(origin, {headers}),env);
  assert.match(await page.text(), new RegExp(c));
  assert.equal((await DB.prepare('SELECT COUNT(*) AS n FROM trials').first()).n, 3);
  console.log('D1 passed: migration, signed requests, ordering, concurrency, retries, history and denial.');
} finally {
  await platform.dispose();
}
