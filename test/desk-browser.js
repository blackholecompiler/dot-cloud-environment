import assert from 'node:assert/strict';
import { fixture } from './desk-fixture.js';

export async function checkDesk(browser) {
  const app = await fixture();
  const host = app.origin;
  // Trust only the disposable loopback Worker's self-signed certificate in this context.
  assert.match(host, /^https:\/\/127\.0\.0\.1:\d+$/);
  const page = await browser.newPage({ ignoreHTTPSErrors:true, viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(8000);
  try {
    page.on('response', r => console.log('Desk browser', r.request().method(), r.status(), new URL(r.url()).pathname));
    await page.route('**/*', route => new URL(route.request().url()).origin === host ? route.continue() : route.abort());
    await page.goto(host);
    await page.getByText('Approval required').waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'),'en');
    await app.approve(await page.locator('code').innerText());
    await page.getByRole('link',{name:'Check access',exact:true}).click();
    await page.getByText('Add a lead',{exact:true}).click();
    await page.getByLabel('Title').fill('Новый редактор');
    await page.getByLabel('HTTPS link').fill('https://demo.example/release');
    await page.getByRole('button',{name:'Add to inbox',exact:true}).click();
    await page.getByText('Новый редактор').waitFor();
    await page.getByText('Review lead',{exact:true}).click();
    await page.getByLabel('Decision headline').fill('Offline editor preview');
    await page.getByLabel('Evidence URL').fill('https://demo.example/proof');
    await page.getByLabel('Why it matters').fill('Check the plan');
    await page.getByRole('button',{name:'Save decision',exact:true}).click();
    await page.getByText('Decisions saved · 1').waitFor();
    await page.goto(host + '/brief?state=hold');
    await page.getByText('Check the plan').first().waitFor();
    await page.getByText('Offline editor preview',{exact:false}).first().waitFor();
    assert.match(await page.locator('body').innerText(),/demo.example\/proof/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.getByLabel('JSON batch').fill('[{"id":1,"version":1,"state":"skip","reason":"Duplicate"}]');
    await app.revoke();
    const denied = page.waitForResponse(r => r.request().method()==='POST');
    await page.getByRole('button',{name:'Save batch',exact:true}).click();
    assert.equal((await denied).status(),403);
    await page.getByText('Browser not approved.').waitFor();
    assert.equal((await app.db.prepare('SELECT state FROM leads').first()).state,'hold');
    console.log('Curio Chrome passed: discovery, review, mobile brief and stale form after revocation.');
  } finally {
    await page.close();
    await app.close();
  }
}
