const assert = require('node:assert/strict');
const { chromium } = require(process.env.LAKE_PLAYWRIGHT_PATH || 'playwright');
const path = require('node:path');

const base = process.env.LAKE_TEST_URL || 'http://localhost:3874';
const owner = '3313033d-c42b-4fd8-b76c-9ae50c940569';
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jKq0AAAAASUVORK5CYII=', 'base64');
const account = { id: owner, email: 'source-browser@example.test', name: 'Lake Fixture' };

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/account/config', route => route.fulfill({ json: { enabled: true } }));
    await page.route('**/account/session', route => route.fulfill({ json: { user: account } }));
    await page.route('**/visual/config', route => route.fulfill({ json: { owner, image: 'available' } }));
    let created = 0;
    await page.route('**/visual/image', route => {
      if (!created) {
        assert.equal(route.request().postDataJSON().prompt, 'A blue lake');
      } else {
        assert.match(route.request().headers()['content-type'], /^multipart\/form-data/);
        assert.match(route.request().postDataBuffer().toString(), /name="image"; filename="reference.png"/);
      }
      return route.fulfill({ body: image, contentType: 'image/png', headers: {
        'X-Lake-Visual-Id': 'fixture-' + ++created, 'X-Lake-Account': owner
      } });
    });
    await page.goto(base + '/visual-studio.html');
    assert.match(await page.locator('#chart-formula').textContent(), /\$50 − \$50 = \$0/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    await page.getByLabel('Head price (USD)').fill('90');
    await page.getByRole('button', { name: 'Update chart' }).click();
    assert.match(await page.locator('#chart-formula').textContent(), /\$50 − \$40 = \$10/);
    await page.getByLabel('Inspect a point').press('End');
    assert.equal(await page.locator('#chart-value').textContent(), 'Illustrative measured target · $10');
    const chartDownload = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download PNG' }).click();
    assert.equal((await chartDownload).suggestedFilename(), 'head-and-shoulders.png');
    await page.locator('#visual-chart').screenshot({ path: path.join(process.env.TEMP, 'lake-source-chart-acceptance.png') });
    await page.getByLabel('Prompt', { exact: true }).fill('A blue lake');
    await page.getByRole('button', { name: 'Generate image' }).click();
    await page.getByRole('heading', { name: 'Version 1', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Edit this version' }).click();
    await page.getByLabel('Prompt', { exact: true }).fill('Bring out the clouds');
    await page.getByRole('button', { name: 'Edit image', exact: true }).click();
    await page.getByText('Based on Version 1').waitFor();
    await page.getByRole('button', { name: 'Save workspace on this device' }).click();
    await page.getByText('Workspace saved on this device.').waitFor();
    await page.reload();
    assert.equal(await page.getByText('Based on Version 1').count(), 1);
    assert.equal(await page.getByRole('heading', { name: 'Version 1', exact: true }).count(), 1);

    await page.goto(base);
    await page.waitForFunction(expected => verifiedLakeAccount === expected && typeof LakeLiveVoice?.open === 'function', owner);
    const transcript = await page.evaluate(async () => {
      let options;
      globalThis.LakeLiveVoice = { open: settings => { options = settings; } };
      openLiveLakeCall();
      const call = {
        id: 'browser-fixture', save: true, reviewFollowups: false, complete: true, reason: 'ended',
        startedAt: Date.now() - 500, endedAt: Date.now(),
        turns: [{ id: 'first', role: 'user', text: 'Can you confirm the rehearsal?', timestamp: Date.now() }]
      };
      await options.onTranscript(call);
      await options.onEnd({ ...call, turns: [...call.turns, { id: 'second', role: 'assistant', text: 'Yes, confirmed.', timestamp: Date.now() }] });
      const data = await LakeSessionStore.read(storageKey('sessions'));
      return data.filter(tide => tide.id === 'live_browser-fixture');
    });
    assert.equal(transcript.length, 1);
    assert.equal(transcript[0].history.length, 2);
    assert.equal(transcript[0].call.complete, true);
    await page.goto(base + '/?tide=live_browser-fixture');
    await page.getByText('Yes, confirmed.', { exact: true }).waitFor();

    const provider = { id: 'slack', label: 'Slack', account: 'Fixture', status: 'connected', capabilities: { search: 'authenticated' } };
    const catalog = { ready: true, provider: [provider], restricted: [], source: { status: 'setup_required' }, scheduledSearches: true, synthesisProviders: ['slack'] };
    await page.route('**/connections/catalog', route => route.fulfill({ json: catalog }));
    await page.route('**/connections', route => route.fulfill({ json: catalog }));
    await page.route('**/connections/jobs', route => route.fulfill({ json: { jobs: [] } }));
    const projects = [];
    await page.route('**/connections/projects', route => {
      if (route.request().method() === 'POST') {
        const plan = route.request().postDataJSON();
        assert.equal(plan.tide, 'live_browser-fixture');
        projects.push({ ...plan, id: owner, revision: owner });
        return route.fulfill({ json: { project: projects[0] } });
      }
      return route.fulfill({ json: { projects } });
    });
    await page.evaluate(() => openProjectForTide());
    await page.getByText('Linked to a Tide in your Lake account.').waitFor();
    await page.getByLabel('Project name').fill('Fixture rehearsal');
    await page.getByLabel('Next step').fill('Confirm the room.');
    await page.getByRole('button', { name: 'Save project' }).click();
    await page.getByText('Confirm the room.', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Use in a Tide' }).click();
    await page.locator('#filesPreviewContainer').getByText('lake-source-project.txt', { exact: true }).waitFor();
    assert.match(await page.evaluate(() => selectedFiles[0].text()), /Fixture rehearsal/);
    assert.deepEqual(errors, []);
    console.log('Mobile browser acceptance passed for Visual Studio, Live Voice Tide persistence, and Lake SOURCE project handoff.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
