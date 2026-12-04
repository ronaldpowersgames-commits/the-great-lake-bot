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
    await page.getByText('Based on Version 1').waitFor();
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

    const slack = { id: 'slack', label: 'Slack', account: 'Fixture', status: 'connected', capabilities: { search: 'authenticated' } };
    const gmail = { id: 'gmail', label: 'Gmail', status: 'setup_required', capabilities: { search: 'setup_required' } };
    const teams = { id: 'teams', label: 'Microsoft Teams', status: 'authorization_required', capabilities: { search: 'authorization_required' } };
    const catalog = { ready: true, restricted: [], source: 'setup_required', scheduledSearches: true, synthesisProviders: ['slack'] };
    let teamsConnected = false;
    await page.route('**/connections/catalog', route => route.fulfill({ json: { ...catalog, provider: [gmail, teams] } }));
    await page.route('**/connections', route => route.fulfill({ json: {
      ...catalog, source: { status: catalog.source }, provider: [slack, gmail, teamsConnected ? {
        ...teams, status: 'connected', account: 'Fixture Teams work account', capabilities: { search: 'authenticated' }
      } : teams]
    } }));
    await page.route('**/connections/oauth/teams', route => {
      assert.equal(route.request().method(), 'POST');
      teamsConnected = true;
      return route.fulfill({ json: { url: base + '/connections.html?status=connected' } });
    });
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
    const topConnect = page.getByRole('link', { name: 'Connect accounts', exact: true });
    assert.equal(await topConnect.getAttribute('href'), '#direct-connections');
    await topConnect.click();
    await page.locator('#linked-accounts').getByRole('heading', { name: 'Slack' }).waitFor();
    assert.equal(await page.locator('#provider-gmail').getByText('Setup needed').isVisible(), true);
    assert.equal(await page.getByRole('button', { name: 'Connect Gmail' }).count(), 0);
    const pairingConnect = page.getByRole('link', { name: 'Connect apps for read access' });
    assert.equal(await pairingConnect.getAttribute('href'), '#direct-connections');
    await page.getByLabel('Project name').fill('Fixture rehearsal');
    await page.getByLabel('Next step').fill('Confirm the room.');
    await page.getByRole('button', { name: 'Save project' }).click();
    await page.getByText('Confirm the room.', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Use in a Tide' }).click();
    await page.locator('#filesPreviewContainer').getByText('lake-source-project.txt', { exact: true }).waitFor();
    assert.match(await page.evaluate(() => selectedFiles[0].text()), /Fixture rehearsal/);
    await page.goto(base + '/connections.html#source');
    await pairingConnect.click();
    await page.getByRole('button', { name: 'Connect Microsoft Teams' }).click();
    await page.getByText('Fixture Teams work account', { exact: true }).waitFor();
    await page.waitForFunction(() => document.activeElement?.id === 'provider-teams');
    await page.getByRole('link', { name: 'Search linked apps' }).click();
    await page.getByLabel('Slack search').waitFor();
    await page.getByLabel('Microsoft Teams search').waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    const requiresSetup = {
      ...catalog, provider: [gmail, { ...teams, status: 'setup_required' }], source: { status: catalog.source }
    };
    await page.route('**/connections', route => route.fulfill({ json: requiresSetup }));
    await page.goto(base);
    await page.waitForFunction(expected => verifiedLakeAccount === expected, owner);
    assert.equal(await page.evaluate(() => selectedFiles.length), 0);
    await page.getByRole('button', { name: 'Sources ▾', exact: true }).click();
    const composerConnect = page.locator('#sourceMenu').getByRole('link', { name: 'Connect accounts' });
    assert.equal(await composerConnect.getAttribute('href'), '/connections.html#direct-connections');
    await composerConnect.click();
    await page.waitForURL(base + '/connections.html#direct-connections');
    await page.getByRole('heading', { name: 'Connect accounts' }).waitFor();
    await page.getByText('Set up an app connection for this Lake to enable its Connect button.').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Connect Microsoft Teams' }).count(), 0);
    assert.equal(await page.locator('#linked-accounts').isVisible(), false);
    assert.deepEqual(errors, []);
    console.log('Mobile browser acceptance passed for Visual Studio, Live Voice Tide persistence, Lake SOURCE account linking, and project handoff.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
