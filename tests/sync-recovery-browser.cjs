const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const { chromium, devices } = require(process.env.LAKE_PLAYWRIGHT_PATH || 'playwright');

const owner = '99bfccdf-b09f-42e7-9100-5612771fad39';
const primaryId = 'planning';
const deletedId = 'reference';

function fixtureTide(id, revision) {
  return {
    id, name: `${id} ${revision}`, nameSource: 'manual', time: '2026-11-01T00:00:00.000Z',
    history: [{ role: 'user', content: `${id} version ${revision} <img src=x onerror=alert(1)>`, attachments: [{
      name: `${id}-${revision}.txt`, type: 'text/plain',
      data: `data:text/plain;base64,${Buffer.from(`${id} attachment ${revision}`).toString('base64')}`
    }] }]
  };
}

async function installAccount(context) {
  const parts = new Map();
  const entries = {};
  let version = randomUUID();
  const writes = [];
  function setTides(...tides) {
    version = randomUUID();
    for (const { id, tide } of tides) {
      if (!tide) {
        entries[`tide:${id}`] = null;
        continue;
      }
      const value = Buffer.from(JSON.stringify(tide));
      const part = randomUUID();
      parts.set(part, value.toString('base64'));
      entries[`tide:${id}`] = { parts: [part], hash: createHash('sha256').update(value).digest('hex') };
    }
  }
  const user = { id: owner, email: 'recovery@example.test', name: 'Recovery captain' };
  await context.route('**/account/config', route => route.fulfill({ json: { enabled: true } }));
  await context.route('**/account/session', route => route.fulfill({ json: { user } }));
  await context.route('**/account/sync**', route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    assert.equal(request.headers()['x-lake-account'], owner);
    if (path.endsWith('/read')) {
      const { ids } = request.postDataJSON();
      assert.ok(ids.every(id => parts.has(id)));
      return route.fulfill({ json: { parts: ids.map(id => parts.get(id)) } });
    }
    if (path.endsWith('/parts')) {
      for (const { id, data } of request.postDataJSON().parts) parts.set(id, data);
      return route.fulfill({ json: { ok: true } });
    }
    if (request.method() === 'POST') {
      const next = request.postDataJSON();
      if (next.version !== version) return route.fulfill({ status: 409, json: { error: 'The account changed' } });
      writes.push(next.entries);
      for (const id of Object.keys(entries)) delete entries[id];
      Object.assign(entries, next.entries);
      version = randomUUID();
      return route.fulfill({ json: { version } });
    }
    return route.fulfill({ json: { version, entries } });
  });
  return { setTides, entries, writes };
}

function readTide(page, id) {
  return page.evaluate(id => LakeSessionStore.readTide(storageKey('sessions'), id), id);
}

function readReceipts(page) {
  return page.evaluate(() => LakeSessionStore.listSyncRecovery(storageKey('sessions') + ':' + verifiedLakeAccount));
}

async function exerciseRecovery(browser, root, compact) {
  const context = await browser.newContext(compact ? devices['iPhone 13'] : { viewport: { width: 1365, height: 900 } });
  try {
    const account = await installAccount(context);
    const fromAccount = (id, revision) => ({ id, tide: fixtureTide(id, revision) });
    account.setTides(fromAccount(primaryId, 0), fromAccount(deletedId, 0));
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    assert.ok((await page.goto(root)).ok());
    const waitForSynced = () => page.waitForFunction(() => document.getElementById('accountSyncStatus').textContent.startsWith('Last synced'));
    await waitForSynced();
    assert.equal(await page.evaluate(() => useCompactLakeHistory), compact);
    assert.deepEqual(await readTide(page, primaryId), fixtureTide(primaryId, 0));
    assert.deepEqual(await readReceipts(page), [], 'Downloading new Tides creates no pre-images');
    await page.evaluate(() => { toggleDepths(); showDepthsTab('backup'); });
    const recovery = page.locator('#accountSyncRecovery');
    const list = page.locator('#accountSyncRecoveryList');
    await recovery.getByText('Sync recovery', { exact: true }).click();
    await list.getByText('No earlier Tide versions saved on this device yet.', { exact: true }).waitFor();
    const sync = page.getByRole('button', { name: 'Sync now', exact: true });
    async function syncAndWait() {
      await Promise.all([
        page.waitForResponse(response => response.url().endsWith('/account/sync') && response.request().method() === 'GET'),
        sync.click()
      ]);
      await waitForSynced();
    }
    for (let revision = 1; revision <= 6; revision++) {
      const changes = [fromAccount(primaryId, revision)];
      if (revision === 6) changes.push({ id: deletedId });
      account.setTides(...changes);
      await syncAndWait();
      assert.deepEqual(await readTide(page, primaryId), fixtureTide(primaryId, revision));
      const saved = await readReceipts(page);
      const expected = Array.from({ length: Math.min(revision, 5) }, (_, index) => `planning ${revision - 1 - index}`);
      assert.deepEqual(saved.flatMap(run => run.tides.filter(tide => tide.id === primaryId).map(tide => tide.name)), expected,
        `Revision ${revision} keeps the latest planning versions in order`);
    }
    const receipts = await readReceipts(page);
    assert.equal(receipts.length, 5);
    assert.ok(receipts.some(run => run.tides.some(tide => tide.name === 'planning 5' && tide.action === 'replaced') &&
      run.tides.some(tide => tide.id === deletedId && tide.action === 'deleted')), 'One sync groups its replacement and deletion');
    assert.equal(await readTide(page, deletedId), undefined);
    await list.getByRole('button', { name: 'Preview', exact: true }).nth(5).waitFor();
    assert.equal(await list.getByRole('button', { name: 'Preview', exact: true }).count(), 6);
    assert.equal(await list.getByText('planning 0', { exact: true }).count(), 0);

    await syncAndWait();
    assert.deepEqual(await readReceipts(page), receipts, 'An unchanged sync cannot evict recovery history');
    await page.reload();
    await waitForSynced();
    assert.deepEqual(await readReceipts(page), receipts, 'The recovery journal survives page reload');
    await page.evaluate(() => { toggleDepths(); showDepthsTab('backup'); });
    if (await recovery.getAttribute('open') === null) await recovery.getByText('Sync recovery', { exact: true }).click();

    const preview = page.locator('#accountSyncRecoveryPreview');
    const recoveryRow = name => list.getByText(name, { exact: true }).locator('..');
    const currentAccount = structuredClone(account.entries);
    const priorWrites = account.writes.length;
    const currentTides = await page.evaluate(() => LakeSessionStore.readTideIds(storageKey('sessions')));
    await recoveryRow('planning 5').getByRole('button', { name: 'Preview', exact: true }).click();
    await preview.getByText(fixtureTide(primaryId, 5).history[0].content, { exact: false }).waitFor();
    assert.equal(await preview.locator('img[src="x"]').count(), 0);
    assert.deepEqual(await page.evaluate(() => LakeSessionStore.readTideIds(storageKey('sessions'))), currentTides);
    assert.deepEqual(account.entries, currentAccount);
    assert.equal(account.writes.length, priorWrites);
    await preview.getByRole('button', { name: 'Close', exact: true }).click();

    await page.getByRole('button', { name: 'Pause on this device', exact: true }).click();
    await page.evaluate(async id => {
      const key = storageKey('sessions');
      const tide = await LakeSessionStore.readTide(key, id);
      await LakeSessionStore.upsert(key, { ...tide, history: [...tide.history, { role: 'user', content: 'A later device edit' }] });
    }, primaryId);
    const later = await readTide(page, primaryId);
    const baseKey = await page.evaluate(() => storageKey('sessions') + ':' + verifiedLakeAccount);
    const base = await page.evaluate(key => LakeSessionStore.getSyncBase(key), baseKey);
    await recoveryRow('planning 5').getByRole('button', { name: 'Preview', exact: true }).click();
    await preview.getByRole('button', { name: 'Restore as new Tide', exact: true }).click();
    await preview.waitFor({ state: 'hidden' });
    const restored = await page.evaluate(async (ids) => {
      const key = storageKey('sessions');
      const id = (await LakeSessionStore.readTideIds(key)).find(id => !ids.includes(id));
      return id ? LakeSessionStore.readTide(key, id) : null;
    }, currentTides);
    assert.match(restored.id, /^session_recovered_/);
    assert.equal(restored.name, 'planning 5 (recovered)');
    assert.deepEqual(restored.history, fixtureTide(primaryId, 5).history, 'Recovered copies keep complete attachments');
    assert.deepEqual(await readTide(page, primaryId), later, 'Restoring must preserve later edits on the original Tide');
    assert.equal(await readTide(page, deletedId), undefined, 'Restoring must leave the deleted original Tide absent');
    assert.deepEqual(await page.evaluate(key => LakeSessionStore.getSyncBase(key), baseKey), base);
    assert.deepEqual(account.entries, currentAccount, 'Restoring a new copy while paused leaves the cloud untouched');
    assert.deepEqual(await page.evaluate(() => LakeSessionStore.listSyncRecovery(storageKey('sessions') + ':different-owner')), []);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

async function exerciseQuota(browser, root, compact) {
  const context = await browser.newContext(compact ? devices['iPhone 13'] : { viewport: { width: 1365, height: 900 } });
  try {
    const account = await installAccount(context);
    const updateBoth = revision => account.setTides(...[primaryId, deletedId].map(id => ({ id, tide: fixtureTide(id, revision) })));
    updateBoth(0);
    const page = await context.newPage();
    assert.ok((await page.goto(root)).ok());
    const waitForStatus = prefix => page.waitForFunction(prefix => document.getElementById('accountSyncStatus').textContent.startsWith(prefix), prefix);
    await waitForStatus('Last synced');
    await page.evaluate(() => { toggleDepths(); showDepthsTab('backup'); });
    await page.evaluate(id => {
      const original = IDBObjectStore.prototype.put;
      globalThis.removeFixtureQuota = () => { IDBObjectStore.prototype.put = original; };
      IDBObjectStore.prototype.put = function(value, key) {
        if (Array.isArray(key) && key[1] === 'sync-recovery-tide' && key[3] === id) {
          throw new DOMException('Fixture recovery storage cap', 'QuotaExceededError');
        }
        return original.apply(this, arguments);
      };
    }, deletedId);
    updateBoth(1);
    const sync = page.getByRole('button', { name: 'Sync now', exact: true });
    await sync.click();
    await waitForStatus('Fixture recovery storage cap');
    assert.deepEqual(await readTide(page, deletedId), fixtureTide(deletedId, 0), 'Quota failure must keep the Tide with no stored pre-image');
    assert.deepEqual(await readTide(page, primaryId), fixtureTide(primaryId, compact ? 1 : 0));
    const afterFailure = await readReceipts(page);
    assert.equal(afterFailure.length, compact ? 1 : 0, 'Only a committed compact transaction can leave an interrupted-run receipt');
    if (compact) assert.deepEqual(afterFailure[0].tides.map(tide => tide.id), [primaryId]);
    await page.evaluate(() => globalThis.removeFixtureQuota());
    await sync.click();
    await waitForStatus('Last synced');
    assert.deepEqual(await readTide(page, deletedId), fixtureTide(deletedId, 1));
    const afterRetry = await readReceipts(page);
    assert.equal(afterRetry.length, compact ? 2 : 1);
    assert.deepEqual(afterRetry.flatMap(run => run.tides.map(tide => tide.id)).sort(), [primaryId, deletedId].sort());
  } finally {
    await context.close();
  }
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const root = process.env.LAKE_TEST_URL || 'http://localhost:3010';
    await exerciseRecovery(browser, root, true);
    await exerciseRecovery(browser, root, false);
    await exerciseQuota(browser, root, true);
    await exerciseQuota(browser, root, false);
    console.log('Compact and regular Tide recovery passed in Chrome.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
