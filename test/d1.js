import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';
import { generateKeyPair, SignJWT } from 'jose';
import { makeHandler } from '../src/index.js';

const platform = await getPlatformProxy({ persist: false });
try {
  const { DB } = platform.env;
  const migration = await readFile(new URL('../migrations/0001_trials.sql', import.meta.url), 'utf8');
  await DB.prepare(migration).run();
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
  const a = receipt(await submit('A',''));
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
