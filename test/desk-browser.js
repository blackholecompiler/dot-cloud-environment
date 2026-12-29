import assert from 'node:assert/strict';
import { fixture, host } from './desk-fixture.js';

export async function checkDesk(browser) {
  const app = await fixture();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(8000);
  try {
    page.on('response', r => console.log('Desk browser', r.request().method(), r.status(), new URL(r.url()).pathname));
    await page.route(host + '/**', async route => {
      const req = route.request();
      const url = new URL(req.url());
      const response = await app.request(url.pathname + url.search, {
        method:req.method(), headers:await req.allHeaders(), body:req.postDataBuffer() || undefined
      });
      await route.fulfill({ status:response.status, headers:Object.fromEntries(response.headers), body:await response.text() });
    });
    await page.goto(host);
    await app.approve(await page.locator('code').innerText());
    await page.getByText('Проверить доступ').click();
    await page.getByText('Добавить находку').click();
    await page.getByLabel('Название').fill('Новый редактор');
    await page.getByLabel('Ссылка HTTPS').fill('https://demo.example/release');
    await page.getByText('Добавить в ленту').click();
    await page.getByText('Новый редактор').waitFor();
    await page.getByText('Решение редактора').click();
    await page.getByLabel('Почему это важно').fill('Проверить тариф');
    await page.getByText('Сохранить решение').click();
    await page.getByText('Решений сохранено · 1').waitFor();
    await page.goto(host + '/brief?state=hold');
    await page.getByText('Проверить тариф').first().waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.getByLabel('Массив JSON').fill('[{"id":1,"version":1,"state":"skip","reason":"Повтор"}]');
    await app.revoke();
    const denied = page.waitForResponse(r => r.request().method()==='POST');
    await page.getByText('Сохранить пакет').click();
    assert.equal((await denied).status(),403);
    await page.getByText('Browser not approved.').waitFor();
    assert.equal((await app.db.prepare('SELECT state FROM leads').first()).state,'hold');
    console.log('Curio Chrome passed: discovery, review, mobile brief and stale form after revocation.');
  } finally {
    await page.close();
    await app.close();
  }
}
