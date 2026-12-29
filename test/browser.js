// Exercise the real form after the authentication boundary. Chrome supplies
// the request headers. Use disposable D1 and a loopback-only test server.
import { checkDesk } from './desk-browser.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { text } from 'node:stream/consumers';
import { chromium } from 'playwright-core';
import { getPlatformProxy } from 'wrangler';
import { handleTrial } from '../src/page.js';

const platform = await getPlatformProxy({ persist: false });
const { DB } = platform.env;
const posts = [];
let browser, origin;
let reproduceOldPolicy = true;
const server = createServer(async (req, res) => {
  try {
    const post = req.method === 'POST';
    const request = new Request(new URL(req.url, origin), {
      method: req.method, headers: req.headers, body: post ? await text(req) : undefined
    });
    const output = await handleTrial(request, { DB });
    if (post) posts.push({ origin: req.headers.origin, status: output.status });
    const headers = Object.fromEntries(output.headers);
    if (reproduceOldPolicy) headers['referrer-policy'] = 'no-referrer';
    res.writeHead(output.status, headers);
    res.end(await output.text());
  } catch (error) {
    console.error(error);
    res.destroy();
  }
});

try {
  const sql = await readFile(new URL('../migrations/0001_trials.sql', import.meta.url), 'utf8');
  await DB.prepare(sql).run();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  const submit = async label => {
    const response = page.waitForResponse(r => r.request().method() === 'POST');
    await page.getByRole('button', { name: 'Save trial ' + label }).click();
    await response;
  };

  await page.goto(origin);
  await submit('A');
  await page.getByText('Unexpected origin.').waitFor();
  assert.deepEqual(posts.shift(), { origin: 'null', status: 403 });
  console.log('Reproduced HTTP 403 with the previous no-referrer policy and Origin: null.');

  reproduceOldPolicy = false;
  await page.goto(origin);
  await page.getByText('0 saved').waitFor();
  await submit('A');
  await page.getByText('1 saved').waitFor();
  const receipt = await page.locator('aside code').innerText();
  await page.getByLabel('Previous receipt').fill(receipt);
  await submit('B');
  await page.getByText('2 saved').waitFor();
  await page.reload();
  await page.getByText('2 saved').waitFor();
  assert.deepEqual(posts, [{origin, status:303}, {origin, status:303}]);
  assert.equal((await DB.prepare("SELECT previous FROM trials WHERE label='B'").first()).previous, receipt);
  console.log('Chrome passed: baseline, follow-up, receipt chain and reload.');
  await checkDesk(browser);
} finally {
  await browser?.close();
  server.close();
  await platform.dispose();
}
