const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { chromium, devices } = require(process.env.LAKE_PLAYWRIGHT_PATH || 'playwright');

const owner = '24d943a0-28f4-4d19-86d0-06ca457d6180';
const user = { id: owner, email: 'mobile@example.test', name: 'Mobile captain' };
const partSize = 256 * 1024;
const sha256 = value => createHash('sha256').update(value).digest('hex');

function tideFixture(id, byteLength, { title = `${id} Tide`, message = `Notes for ${id}`, revision = 'original' } = {}) {
  const name = `${id}.pdf`;
  const data = 'data:application/pdf;base64,' + Buffer.alloc(byteLength, id.charCodeAt(0)).toString('base64');
  const tide = {
    id, name: title, nameSource: 'manual', time: '2026-11-01T00:00:00Z',
    history: [{ role: 'user', content: message, attachments: [{ name, type: 'application/pdf', data }] }]
  };
  const encoded = Buffer.from(JSON.stringify(tide));
  const payloads = new Map();
  for (let offset = 0; offset < encoded.length; offset += partSize) {
    const part = `${id}-${revision}-${payloads.size}`;
    payloads.set(part, encoded.subarray(offset, offset + partSize).toString('base64'));
  }
  return { id, name, dataHash: sha256(data), hash: sha256(encoded), payloads };
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const root = process.env.LAKE_TEST_URL || 'http://localhost:3010';
    const context = await browser.newContext({ ...devices['iPhone 13'] });
    const first = tideFixture('alpha', 1400000);
    const second = tideFixture('beta', 360000);
    const firstParts = [...first.payloads.keys()];
    const secondParts = [...second.payloads.keys()];
    assert.equal(firstParts.length, 8, 'The first Tide must end on the initial download boundary');
    const allParts = new Map([...first.payloads, ...second.payloads]);
    const manifest = { version: 'fixture-1', entries: Object.fromEntries([first, second].map(tide => [
      `tide:${tide.id}`, { hash: tide.hash, parts: [...tide.payloads.keys()] }
    ])) };

    let failSecondTide = true;
    let syncRequests = 0;
    let manifestReads = 0;
    const reads = [];
    const uploadSizes = [];
    await context.route('**/account/config', route => route.fulfill({ json: { enabled: true } }));
    await context.route('**/account/session', route => route.fulfill({ json: { user } }));
    await context.route('**/account/sync**', route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      assert.equal(request.headers()['x-lake-account'], owner);
      syncRequests++;
      if (path.endsWith('/read')) {
        const { ids } = request.postDataJSON();
        assert.ok(ids.every(id => allParts.has(id)));
        reads.push(ids);
        if (failSecondTide && ids.some(id => second.payloads.has(id))) {
          return route.fulfill({ status: 503, json: { error: 'Fixture interrupted the second Tide.' } });
        }
        return route.fulfill({ json: { parts: ids.map(id => allParts.get(id)) } });
      }
      if (path.endsWith('/parts')) {
        const { parts } = request.postDataJSON();
        uploadSizes.push(parts.length);
        for (const part of parts) allParts.set(part.id, part.data);
        return route.fulfill({ json: { ok: true } });
      }
      if (request.method() === 'POST') {
        Object.assign(manifest, { entries: request.postDataJSON().entries, version: 'fixture-2' });
        return route.fulfill({ json: { version: manifest.version } });
      }
      manifestReads++;
      if (manifestReads === 1) {
        return route.fulfill({ status: 503, json: { error: 'Fixture interrupted the first manifest read.' } });
      }
      return route.fulfill({ json: manifest });
    });

    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    assert.ok((await page.goto(root)).ok());
    await page.waitForFunction(() =>
      document.getElementById('accountSyncStatus').textContent === 'Fixture interrupted the second Tide.');
    assert.equal(manifestReads, 2, 'The first sync should retry one transient manifest failure before reading Tides');
    assert.deepEqual(reads, [firstParts, secondParts, secondParts]);
    const checkpoint = await page.evaluate(async () => {
      const key = storageKey('sessions');
      return {
        ids: await LakeSessionStore.readTideIds(key),
        base: await LakeSessionStore.getSyncBase(key + ':' + verifiedLakeAccount)
      };
    });
    assert.deepEqual(checkpoint, { ids: [first.id], base: { [`tide:${first.id}`]: first.hash } });

    failSecondTide = false;
    const beforeReload = reads.length;
    assert.ok((await page.reload()).ok());
    await page.waitForFunction(() =>
      document.getElementById('accountSyncStatus').textContent.startsWith('Last synced'));
    assert.deepEqual(reads.slice(beforeReload), [secondParts]);
    const overviews = await page.evaluate(() => allSessions.map(tide => ({
      id: tide.id,
      isOverview: LakeSessionStore.isTideOverview(tide),
      names: tide.history[0].attachments.map(file => file.name),
      hasData: tide.history[0].attachments.some(file => typeof file.data === 'string')
    })).sort((a, b) => a.id.localeCompare(b.id)));
    assert.deepEqual(overviews, [first, second].map(tide => ({
      id: tide.id, isOverview: true, names: [tide.name], hasData: false
    })));

    const requestsBeforePause = syncRequests;
    assert.ok((await page.goto(root + '/?sync=paused')).ok());
    await page.waitForFunction(() =>
      document.getElementById('accountSyncStatus').textContent === 'Sync paused on this device.');
    assert.equal(syncRequests, requestsBeforePause);
    assert.equal(new URL(page.url()).searchParams.has('sync'), false);
    assert.equal(await page.evaluate(() => localStorage.getItem(storageKey('syncPaused'))), '1');

    await page.evaluate(() => LakeSessionStore.upsert(storageKey('sessions'), {
      id: 'other-tab', name: 'Saved in another tab', time: '2026-11-02T00:00:00Z', history: []
    }));
    page.once('dialog', dialog => dialog.accept('Renamed while unloaded'));
    await page.evaluate(id => renameSession({ stopPropagation() {} }, id), second.id);
    assert.ok(await page.evaluate(async () => (await LakeSessionStore.readTideIds(storageKey('sessions'))).includes('other-tab')));
    const getDataHash = async (mode, id) => page.evaluate(async ({ mode, id }) => {
      const tide = mode === 'stored' ? await LakeSessionStore.readTide(storageKey('sessions'), id) :
        { history: chatHistory };
      const data = tide.history[0].attachments[0].data;
      return {
        name: tide.name,
        hash: [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data)))].map(byte =>
          byte.toString(16).padStart(2, '0')).join('')
      };
    }, { mode, id });
    assert.deepEqual(await getDataHash('stored', second.id), { name: 'Renamed while unloaded', hash: second.dataHash });
    assert.equal(await page.evaluate(id => LakeSessionStore.isTideOverview(allSessions.find(tide => tide.id === id)), second.id), true);

    await page.evaluate(id => loadTide(id), first.id);
    assert.equal((await getDataHash('open', first.id)).hash, first.dataHash);
    await page.evaluate(async id => {
      const original = { id: currentSessionId, key: storageKey('sessions'), history: chatHistory };
      await loadTide(id);
      original.history.push({ role: 'assistant', content: 'Saved after switching Tides' });
      await saveSession(original);
    }, second.id);
    assert.equal((await getDataHash('open', second.id)).hash, second.dataHash);
    assert.equal(await page.evaluate(id => LakeSessionStore.isTideOverview(allSessions.find(tide => tide.id === id)), first.id), true);
    assert.equal((await getDataHash('stored', first.id)).hash, first.dataHash);
    assert.equal(await page.evaluate(async id => (await LakeSessionStore.readTide(storageKey('sessions'), id)).history.at(-1).content, first.id), 'Saved after switching Tides');

    function editAccountTide(tide) {
      for (const [id, data] of tide.payloads) allParts.set(id, data);
      const entry = { hash: tide.hash, parts: [...tide.payloads.keys()] };
      manifest.entries[`tide:${tide.id}`] = entry;
      manifest.version = `fixture-account-${tide.id}`;
      return entry;
    }

    const accountTide = tideFixture(second.id, 360000, {
      title: 'Account copy of beta', message: 'Updated on another device', revision: 'account-edit'
    });
    const accountEntry = editAccountTide(accountTide);
    const readsBeforeConflict = reads.length;
    await page.evaluate(() => { toggleDepths(); showDepthsTab('backup'); });
    await page.getByRole('button', { name: 'Resume on this device' }).click();
    const conflicts = page.locator('#accountSyncConflicts');
    const betaChoice = conflicts.locator('.account-sync-conflict').filter({ hasText: 'Renamed while unloaded' });
    const accountChoice = betaChoice.getByRole('button', { name: 'Use account version' });
    await accountChoice.waitFor();
    await page.waitForFunction(() => !document.getElementById('accountSyncRun').disabled);
    assert.deepEqual(reads.slice(readsBeforeConflict), [], 'A divergent Tide should wait for the user before downloading');
    assert.deepEqual(await getDataHash('stored', second.id), { name: 'Renamed while unloaded', hash: second.dataHash });
    assert.equal(await page.evaluate(() => chatHistory[0].content), 'Notes for beta');
    assert.deepEqual(manifest.entries[`tide:${second.id}`], accountEntry);
    assert.notEqual(manifest.entries[`tide:${first.id}`].hash, first.hash, 'A one-sided Tide edit should upload while the conflict is pending');
    assert.ok(uploadSizes.every(size => size > 0 && size <= 4), 'Every upload request should contain at most four parts');
    assert.ok(uploadSizes.filter(size => size === 4).length >= 2, 'The large Tide should upload in at least two full batches');
    assert.ok(manifest.entries['tide:other-tab'], 'A new local Tide should upload while the conflict is pending');

    await accountChoice.click();
    const waitForSynced = () => page.waitForFunction(() => document.getElementById('accountSyncStatus').textContent.startsWith('Last synced'));
    await waitForSynced();
    assert.deepEqual(reads.slice(readsBeforeConflict), [accountEntry.parts]);
    assert.equal(await conflicts.locator('button').count(), 0);
    assert.deepEqual(await getDataHash('stored', second.id), { name: 'Account copy of beta', hash: second.dataHash });
    assert.equal(await page.evaluate(() => chatHistory[0].content), 'Updated on another device');

    await page.getByRole('button', { name: 'Pause on this device' }).click();
    await page.evaluate(async id => {
      const key = storageKey('sessions');
      const tide = await LakeSessionStore.readTide(key, id);
      tide.history.push({ role: 'assistant', content: 'Keep this offline reply' });
      await LakeSessionStore.upsert(key, tide);
    }, first.id);
    const alphaEntry = editAccountTide(tideFixture(first.id, 1400000, {
      title: 'Account copy of alpha', message: 'Different account reply', revision: 'account-edit'
    }));
    const readsBeforeKeep = reads.length;
    await page.getByRole('button', { name: 'Resume on this device' }).click();
    const deviceChoice = conflicts.locator('.account-sync-conflict').filter({ hasText: 'alpha Tide' })
      .getByRole('button', { name: 'Keep this device' });
    await deviceChoice.waitFor();
    assert.deepEqual(manifest.entries[`tide:${first.id}`], alphaEntry);
    await deviceChoice.click();
    await waitForSynced();
    assert.equal(await conflicts.locator('button').count(), 0);
    assert.equal(reads.length, readsBeforeKeep);
    const kept = manifest.entries[`tide:${first.id}`];
    assert.notEqual(kept.hash, alphaEntry.hash);
    const published = JSON.parse(Buffer.concat(kept.parts.map(id => Buffer.from(allParts.get(id), 'base64'))));
    assert.equal(published.history.at(-1).content, 'Keep this offline reply');
    assert.deepEqual(errors, []);
    console.log('iPhone-sized Chrome verified startup retry, interrupted sync resume, attachment hydration, safe rename, pause, both manual Tide conflict choices, and bounded uploads.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
