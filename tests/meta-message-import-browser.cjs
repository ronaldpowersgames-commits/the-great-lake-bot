const assert = require('node:assert/strict');
const { chromium } = require(process.env.LAKE_PLAYWRIGHT_PATH || 'playwright');

const base = process.env.LAKE_TEST_URL || 'http://localhost:3874';
const account = { id: '7efb7fcc-6477-4e2e-bad4-616a663e3150', email: 'meta-import@example.test', name: 'Import Fixture' };
const picked = 'Synthetic blue rehearsal note confined to the selected message.';
const notPicked = 'Synthetic red budget note confined to another message.';
const otherThreadText = 'Synthetic follow-up from the other conversation.';
const privateHost = 'meta-fixture-private.example.test';
const attachmentUrl = 'https://' + privateHost + '/hidden.png';
const activeMarkup = `<img src="${attachmentUrl}" onerror="window.fixtureMarkupRan = true">`;
const conversation = {
  title: 'Fixture rehearsal',
  thread_path: 'inbox/fixturerehearsal_1234',
  participants: [{ name: 'Fixture captain' }, { name: 'Fixture collaborator' }]
};
const message = (name, timestamp, content, other = {}) => ({ sender_name: name, timestamp_ms: timestamp, content, ...other });
const redNote = message('Fixture collaborator', 1760000000000, notPicked, { photos: [{ uri: attachmentUrl }] });
const blueNote = message('Fixture captain', 1760000123456, picked + ' ' + activeMarkup);

function file(name, data) {
  return { name, mimeType: 'application/json', buffer: Buffer.from(typeof data === 'string' ? data : JSON.stringify(data)) };
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    for (const viewport of [{ width: 1330, height: 860 }, { width: 390, height: 844 }]) {
      const context = await browser.newContext({ viewport, hasTouch: viewport.width < 500 });
      const page = await context.newPage();
      const errors = [];
      const requests = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => {
        requests.push([request.url(), request.postDataBuffer()?.toString('utf8') || '']);
      });
      await context.route(`https://${privateHost}/**`, route => route.abort());
      await context.route('**/account/config', route => route.fulfill({ json: { enabled: true } }));
      await context.route('**/account/session', route => route.fulfill({ json: { user: account } }));
      await context.route('**/connections/catalog', route => route.fulfill({ json: { ready: true, provider: [], restricted: [] } }));
      await context.route('**/connections', route => route.fulfill({ json: { provider: [], restricted: [], source: { status: 'setup_required' } } }));
      await page.goto(base + '/connections.html#message-export-import');
      const importer = page.locator('#message-export-import');
      await importer.waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), viewport.width);
      const input = importer.locator('#meta-export-files');
      const read = importer.getByRole('button', { name: 'Read JSON exports' });
      const results = importer.locator('#meta-export-results');
      const search = importer.getByLabel('Search imported messages');
      const handoff = importer.getByRole('button', { name: 'Use selected in a Tide' });

      await input.setInputFiles(file('broken.json', '{ messages: ['));
      await read.click();
      await page.waitForFunction(() => /could not|unsupported|invalid|no messages|skipped/i
        .test(document.getElementById('meta-export-status').textContent));
      assert.equal(await results.locator('article').count(), 0);

      await input.setInputFiles([
        file('message_1.json', { ...conversation, messages: [blueNote] }),
        file('message_2.json', { ...conversation, messages: [blueNote, redNote] }),
        file('instagram-second-message.json', {
          ...conversation, title: 'Second fixture conversation', thread_path: 'inbox/secondfixture_4567',
          messages: [message('Fixture collaborator', 1760000234567, otherThreadText)]
        })
      ]);
      await read.click();
      await results.getByText(picked, { exact: false }).waitFor();
      await results.getByText(notPicked, { exact: false }).waitFor();
      await results.getByText(otherThreadText, { exact: false }).waitFor();
      assert.equal(await results.locator('article').count(), 3, 'Overlapping export parts should show the message once');
      assert.equal(await results.locator(`img[src*="${privateHost}"]`).count(), 0);
      assert.notEqual(await page.evaluate(() => window.fixtureMarkupRan), true);

      const threads = importer.locator('#meta-export-conversation');
      const secondThread = threads.locator('option').filter({ hasText: 'Second fixture conversation' });
      await threads.selectOption(await secondThread.getAttribute('value'));
      await results.getByText(picked, { exact: false }).waitFor({ state: 'hidden' });
      await results.getByText(otherThreadText, { exact: false }).waitFor();
      await threads.selectOption({ index: 0 });

      await search.fill('red budget');
      await results.getByText(notPicked, { exact: false }).waitFor();
      await results.getByText(picked, { exact: false }).waitFor({ state: 'hidden' });
      await search.fill('blue rehearsal');
      const chosen = results.locator('article').filter({ hasText: picked });
      await chosen.waitFor();
      await results.getByText(notPicked, { exact: false }).waitFor({ state: 'hidden' });
      await chosen.getByRole('checkbox', { name: /Select message/ }).check();
      await handoff.click();

      await page.locator('#filesPreviewContainer .file-preview-chip').first().waitFor();
      const staged = await page.evaluate(async () => ({
        owner: verifiedLakeAccount, waveCount: chatHistory.length, selectedCount: selectedFiles.length,
        filename: selectedFiles[0].name, body: await selectedFiles[0].text(), hash: location.hash
      }));
      assert.equal(staged.owner, account.id);
      assert.equal(staged.waveCount, 0);
      assert.equal(staged.selectedCount, 1);
      assert.match(staged.filename, /\.txt$/);
      assert.equal(staged.hash, '');
      assert.ok(staged.body.includes(picked));
      assert.ok(staged.body.includes(conversation.title));
      assert.ok(staged.body.includes(blueNote.sender_name));
      assert.ok(!staged.body.includes(notPicked));
      assert.ok(!staged.body.includes(otherThreadText));
      assert.ok(requests.every(([url, body]) =>
        !url.includes(privateHost) && !url.includes('/chat') &&
        ![picked, notPicked, otherThreadText, privateHost].some(value => body.includes(value))));

      await page.goto(base + '/connections.html#message-export-import');
      assert.equal(await results.locator('article').count(), 0, 'Reload should not preserve the original message export');
      assert.deepEqual(errors, []);
      await context.close();
    }
    console.log('Meta JSON browser acceptance passed for private multipart import, search, preview and selected Tide handoff on mobile and desktop.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
