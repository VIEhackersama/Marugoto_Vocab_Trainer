// Run the backend tests and npm run build before verifying the packaged UI.
import assert from 'node:assert/strict';
import path from 'node:path';
import { preview } from 'vite';
import { chromium } from 'playwright';
import { createExamHarness, delay } from './exams/verificationHarness.mjs';

const harness = await createExamHarness({ prefix: 'vocab-cloze-', apiPort: 18274, webPort: 15274 });
const { start, ready, apiBase, webBase, backend, root, output, java, javaArgs } = harness;
let server, browser;
try {
  const child = start(java, javaArgs, 'backend.log', { cwd: backend });
  await ready(apiBase + '/api/exams', child);
  const vocabUrl = apiBase + '/api/bunpro/vocab';
  let entries = [];
  for (let i=0; i<120; i++) {
    const response = await fetch(vocabUrl + '/entries?level=N5');
    assert.equal(response.status,200);
    entries = await response.json();
    if (entries.length === 1100 && entries.every(e => e.exampleCount > 0)) break;
    await delay(500);
  }
  assert.ok(entries.length === 1100 && entries.every(e => e.exampleCount > 0), 'N5 catalog did not finish loading');
  server = await preview({ root, configFile: false,
    preview: { host: '127.0.0.1', port: 15274, strictPort: true, proxy: { '/api': apiBase } } });
  browser = await chromium.launch({ headless: true });
  for (const scenario of [
    { name: 'desktop', width: 1366, height: 900, words: ['書く','手紙','日記','読む','手','水','母'], count: 7 },
    { name: 'mobile', width: 390, height: 844, words: ['猫','犬'], count: 1 },
  ]) {
    const cards = scenario.words.map(title => {
      const card = entries.find(e => e.content.title === title && e.content.status === 'VERIFIED');
      assert.ok(card, title); return card;
    });
    for (const c of cards) {
      const r = await fetch(vocabUrl + '/entries/' + c.id + '/learn', { method: 'POST' });
      assert.equal(r.status,204);
    }
    const page = await browser.newPage({ viewport: { width: scenario.width, height: scenario.height } });
    await page.route('https://fonts.googleapis.com/**', route => route.abort());
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(webBase, { waitUntil: 'commit' });
    const byId = id => page.getByTestId(id);
    await byId('nav-bunpro').click();
    await byId('bunpro-tab-review').click();
    await byId('cloze-start').waitFor();
    assert.equal(await byId('cloze-count').getAttribute('max'), String(cards.length));
    if (scenario.name === 'desktop') {
      assert.equal(await byId('cloze-count').inputValue(), '5');
      await byId('cloze-all').click();
    } else {
      await byId('cloze-count').fill('3');
      assert.equal(await byId('cloze-start').isDisabled(), true);
      await byId('cloze-count').fill(String(scenario.count));
    }
    assert.equal(await byId('cloze-start').innerText(), 'Ôn ' + scenario.count + ' từ');
    const session = page.waitForResponse(r => r.url().includes('/cloze/session?'));
    await byId('cloze-start').click();
    const questions = await (await session).json();
    assert.equal(questions.length,scenario.count);
    const readings = [];
    for (let i=0; i<questions.length; i++) {
      const q = questions[i], card = cards.find(c => c.id === q.entryId);
      const detail = await (await fetch(vocabUrl + '/entries/' + card.id)).json();
      await byId('cloze-answer').waitFor();
      assert.equal(await byId('cloze-translation').innerText(), q.translationEn);
      assert.ok((await byId('cloze-sentence').innerText()).includes('＿＿＿'));
      assert.equal(await page.locator('.cloze-gap rt').count(),0);
      if (!i) {
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await page.screenshot({ path: path.join(output, scenario.name + '.png') });
      }
      if (i===3) {
        // Another tab consumes exactly this revision, then this frozen session reconciles it.
        const options = {
          method: 'POST', headers: { 'Content-Type':'application/json' },
          body: JSON.stringify({ requestId: crypto.randomUUID(), exampleId:q.exampleId, version:q.version,
            revision:q.revision, answer:card.content.title, hinted:false, reveal:false })
        };
        const concurrent = await Promise.all([1,2].map(() => fetch(vocabUrl + '/cloze/' + card.id + '/answers',options)));
        assert.deepEqual(concurrent.map(r => r.status),[200,200]);
        assert.deepEqual(await concurrent[0].json(),await concurrent[1].json());
        await byId('cloze-answer').fill(card.content.title);
        const refreshed = page.waitForResponse(r => r.url().endsWith('/question'));
        await byId('cloze-check').click(); assert.equal((await refreshed).status(),204);
        continue;
      }
      const endpoint = '**/cloze/' + card.id + '/answers';
      if (!i && scenario.name==='desktop') {
        await byId('cloze-answer').fill(card.content.reading);
        await byId('cloze-answer').dispatchEvent('compositionstart');
        await byId('cloze-answer').press('Enter');
        assert.equal((await (await fetch(vocabUrl+'/entries/'+card.id)).json()).reviewCount,detail.reviewCount);
        await byId('cloze-answer').dispatchEvent('compositionend');
        await page.route(endpoint, async route => {
          const committed = await route.fetch();
          assert.equal(committed.status(),200);
          await route.abort('failed');
        }, { times: 1 });
        await byId('cloze-check').click();
        await page.locator('[role="alert"]').waitFor();
      } else if (i!==2) {
        if (i===1) await byId('cloze-hint').click();
        if (i===4) {
          for (const typo of ['mistyped','ちがうこたえ']) {
            const rejected = page.waitForResponse(r => r.url().endsWith('/answers'));
            await byId('cloze-answer').fill(typo);
            await byId('cloze-check').click();
            assert.equal((await rejected).status(),422);
            await page.locator('#cloze-retry-message').waitFor();
            assert.equal(await byId('cloze-answer').inputValue(),typo);
            assert.equal(await byId('cloze-answer').isEnabled(),true);
            assert.ok((await byId('cloze-sentence').innerText()).includes('＿＿＿'));
            const unchanged = await (await fetch(vocabUrl+'/entries/'+card.id)).json();
            assert.equal(unchanged.revision,detail.revision);
            assert.equal(unchanged.dueAt,detail.dueAt);
          }
        }
        await byId('cloze-answer').fill(card.content.title);
      }
      const delivered = page.waitForResponse(r => r.url().endsWith('/answers'));
      await byId(i===2 ? 'cloze-reveal' : 'cloze-check').click();
      const response = await delivered;
      assert.equal(response.status(),200);
      const result = await response.json();
      if (result.reading && result.reading !== result.title) readings.push(result.reading);
      assert.equal(result.rating, i===2 ? 'AGAIN' : i===1 ? 'HARD' : 'GOOD');
      await byId('cloze-next').waitFor();
      const after = await (await fetch(vocabUrl+'/entries/'+card.id)).json();
      assert.equal(after.reviewCount,detail.reviewCount+1);
      assert.equal(await byId('cloze-next-due').locator('time').getAttribute('datetime'), after.dueAt);
      await byId('cloze-next').click();
    }
    if (scenario.count === cards.length) {
      await byId('cloze-schedule').locator('time').waitFor();
      assert.equal(await byId('cloze-start').count(),0);
    } else {
      await byId('cloze-start').waitFor();
      assert.equal(await byId('cloze-count').getAttribute('max'),'1');
      assert.equal(await byId('cloze-start').innerText(),'Ôn thêm 1 từ');
    }
    assert.deepEqual(await byId('cloze-summary').locator('rt').allTextContents(), readings);
    await byId('cloze-finish').click();
    assert.deepEqual(errors,[]);
    await page.close();
    console.log(scenario.name + ' passed (' + scenario.count + '/' + cards.length + ' due words)');
  }
  console.log('Verified real SRS writes in '+output);
} finally {
  await browser?.close(); await server?.close(); await harness.close();
}
