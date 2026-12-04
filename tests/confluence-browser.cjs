const assert = require('node:assert/strict');
const { chromium } = require(process.env.LAKE_PLAYWRIGHT_PATH || 'playwright');
const JSZip = require('jszip');

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const root = process.env.LAKE_TEST_URL || 'http://localhost:3010';
    for (const viewport of [{ width: 1365, height: 900 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(root);
      assert.equal(await page.locator('#depthsSettingsView a[href="/connections.html"]').textContent(), 'Open Connection Hub');
      await page.goto(root + '/connections.html');
      await page.getByRole('heading', { name: 'Gmail' }).waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), viewport.width);
      const sent = [];
      page.on('request', request => sent.push(request.postData() || ''));
      await page.locator('#export-file').setInputFiles({
        name: 'private.txt', mimeType: 'text/plain', buffer: Buffer.from('05/06/25, 12:55 PM - Sam: <img src=x onerror=alert(1)> Private check-in.')
      });
      await page.getByRole('button', { name: 'Search export' }).click();
      await page.getByText('Private check-in.', { exact: false }).waitFor();
      assert.equal(await page.locator('#import-results img').count(), 0);
      assert.ok(sent.every(body => !body.includes('Private check-in.')));
      await page.getByRole('button', { name: 'Clear export' }).click();
      assert.equal(await page.locator('#import-results article').count(), 0);
      assert.deepEqual(errors, []);
      await page.close();
    }
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const provider = { id: 'gmail', label: 'Gmail', status: 'connected', account: 'test@gmail.com',
      capabilities: { search: 'authenticated', threads: 'authenticated' } };
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/account/config', route => route.fulfill({ json: { enabled: true } }));
    await page.route('**/account/session', route => route.fulfill({ json: {
      user: { id: 'lake-account-id', name: 'Verified name', email: 'verified@example.com' }
    } }));
    await page.route('**/connections/catalog', route => route.fulfill({ json: { ready: true, provider: [provider], restricted: [] } }));
    await page.route('**/connections', route => route.fulfill({
      json: { provider: [provider], synthesisProviders: ['gmail'], restricted: [], source: { status: 'setup_required' } }
    }));
    await page.route('**/connections/projects', route => route.fulfill({ json: { projects: [] } }));
    const record = { subject: 'Supplier', provider: 'gmail', participants: ['Sam'], timestamp: '2025-06-01T00:00:00.000Z',
      text: '<script>throw new Error("executed")</script> Sent last week.', threadId: 'test', url: 'https://mail.google.com/mail/' };
    const excluded = { ...record, subject: 'Unapproved source', provider: 'instagram', text: 'Preview only', threadId: null };
    await page.route('**/connections/investigate', route => {
      const input = route.request().postDataJSON();
      assert.equal(input.analyze, false);
      assert.equal(input.queries[0].query, 'supplier');
      return route.fulfill({ json: { records: [record, excluded], coverage: [{ provider: 'gmail', pages: 2, more: true, cursor: 'third' }] } });
    });
    await page.route('**/connections/provider/gmail/search', route => {
      assert.equal(route.request().postDataJSON().cursor, 'third');
      return route.fulfill({ json: { records: [{ ...record, subject: 'Older result' }], cursor: null } });
    });
    await page.route('**/connections/provider/gmail/thread', route => route.fulfill({
      json: { records: [{ ...record, subject: 'Thread message', text: 'Original reply.' }], limits: [], cursor: null }
    }));
    await page.goto(root + '/connections.html?from=crew&provider=gmail');
    await page.waitForFunction(() => document.activeElement?.id === 'provider-gmail');
    assert.equal(await page.locator('#crew-entry').isVisible(), true);
    await page.getByRole('button', { name: 'Find messages', exact: true }).click();
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'query-gmail');
    await page.getByLabel('Question').fill('What did the supplier confirm?');
    await page.getByLabel('Gmail search').fill('supplier');
    await page.getByRole('button', { name: 'Run investigation' }).click();
    await page.getByText('Sent last week.', { exact: false }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Use in a Tide', exact: true }).count(), 1);
    await page.getByRole('button', { name: 'Read thread' }).click();
    await page.getByText('Original reply.').waitFor();
    await page.getByRole('button', { name: 'More gmail results' }).click();
    await page.getByText('Older result', { exact: false }).waitFor();
    assert.equal(await page.locator('#investigation-result script').count(), 0);
    let chatRequests = 0;
    await page.route('**/chat', route => {
      chatRequests++;
      return route.fulfill({ json: { reflection: 'The fixture should remain unsent.' } });
    });
    await page.locator('#investigation-result > article').filter({
      has: page.getByRole('heading', { name: '[1] Supplier', exact: true })
    }).getByRole('button', { name: 'Use in a Tide', exact: true }).first().click();
    await page.locator('#filesPreviewContainer .file-preview-chip').getByText('connection-evidence.txt', { exact: true }).waitFor();
    const staged = await page.evaluate(async () => ({
      owner: verifiedLakeAccount, history: chatHistory.length, hash: location.hash, excerpt: await selectedFiles[0].text()
    }));
    assert.equal(staged.owner, 'lake-account-id');
    assert.equal(staged.history, 0);
    assert.equal(staged.hash, '');
    assert.match(staged.excerpt, /Sent last week/);
    assert.doesNotMatch(staged.excerpt, /Original reply|Preview only/);
    assert.equal(chatRequests, 0);
    const ownership = await page.evaluate(async () => {
      const file = new File(['Synthetic private excerpt'], 'connection-evidence.txt', { type: 'text/plain' });
      const id = await LakeSessionStore.stagePackage(file, verifiedLakeAccount);
      const other = await LakeSessionStore.takePackage(id, 'different-account');
      const unbound = await LakeSessionStore.takePackage(id);
      const own = await LakeSessionStore.takePackage(id, verifiedLakeAccount);
      return [Boolean(other), Boolean(unbound), await own.text()];
    });
    assert.deepEqual(ownership, [false, false, 'Synthetic private excerpt']);
    assert.deepEqual(errors, []);
    await page.goto(root + '/connections.html');
    await page.addInitScript(() => {
      if (!localStorage.getItem('lakeUser')) localStorage.setItem('lakeUser', JSON.stringify({
        name: 'Test owner', email: 'verified@example.com', responseLanguage: 'auto'
      }));
      document.addEventListener('lake-data-saved', () => {
        const picture = localStorage.getItem('lake_verified@example.com_profilePic');
        if (picture) window.savedProfilePhoto = picture;
      });
    });
    const fixtureText = 'Private staged Tide history';
    const [backupPhoto, alternatePhoto] = await page.evaluate(() => ['red','blue'].map(color => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 2;
      const brush = canvas.getContext('2d');
      brush.fillStyle = color;
      brush.fillRect(0, 0, 2, 2);
      return canvas.toDataURL();
    }));
    const fullBackup = (id, content, picture) => ({ format_version:'lake-full-backup/1', data:{
      conversations:[{ id, name:'Backup test Tide', history:[{ role:'user', content }] }],
      ...(picture === undefined ? {} : { profile:{ name:'Backup owner', email:'source@example.test', picture } })
    } });
    const zip = new JSZip();
    zip.file('lake-backup.json', JSON.stringify(fullBackup('hub_import', fixtureText, backupPhoto)));
    const uploadBodies = [];
    page.on('request', request => uploadBodies.push(request.postData() || ''));
    page.once('dialog', dialog => {
      assert.match(dialog.message(), /fixture\.zip.*Test owner/);
      return dialog.accept();
    });
    await page.locator('#lake-package-file').setInputFiles({
      name: 'fixture.zip', mimeType: 'application/zip', buffer: await zip.generateAsync({ type: 'nodebuffer' })
    });
    await page.getByRole('button', { name: 'Continue in The Lake' }).click();
    await page.locator('#backupRestoreStatus').getByText('Backup merged. 1 Tides added.', { exact: false }).waitFor();
    assert.equal(await page.evaluate(() => allSessions.find(tide => tide.id === 'hub_import')?.history[0].content), fixtureText);
    assert.ok(uploadBodies.every(body => !body.includes(fixtureText)));
    const profileState = () => page.evaluate(() => ({
      email:currentUser.email, name:currentUser.name, picture:localStorage.getItem(storageKey('profilePic')),
      emoji:localStorage.getItem(storageKey('avatarChoice')), savedPhoto:window.savedProfilePhoto
    }));
    assert.deepEqual(await profileState(), {
      email:'verified@example.com', name:'Test owner', picture:backupPhoto, emoji:null, savedPhoto:backupPhoto
    });
    assert.equal(await page.locator('#dockUserAvatar img').getAttribute('src'), backupPhoto);

    const restoreJSON = (backup, quotaFailure=false) => page.evaluate(async ({ backup, quotaFailure }) => {
      const put = Storage.prototype.setItem;
      const profilePicKey = storageKey('profilePic');
      if (quotaFailure) Storage.prototype.setItem = function (key, value) {
        if (key === profilePicKey) throw new DOMException('Quota exhausted', 'QuotaExceededError');
        return put.call(this, key, value);
      };
      try {
        await restoreLakeBackup(new File([JSON.stringify(backup)], 'lake-backup.json'));
        return document.getElementById('backupRestoreStatus').textContent;
      } finally {
        Storage.prototype.setItem = put;
      }
    }, { backup, quotaFailure });
    assert.match(await restoreJSON(fullBackup('already_has_photo', 'Keep both Tides', alternatePhoto)), /1 Tides added/);
    assert.match(await restoreJSON(fullBackup('legacy_no_photo', 'Legacy backup without a photo')), /1 Tides added/);
    assert.equal((await profileState()).picture, backupPhoto);

    const clearPhoto = () => page.evaluate(() => {
      localStorage.removeItem(storageKey('profilePic'));
      currentProfilePic = null;
      updateAllProfilePics(null);
    });
    await clearPhoto();
    const damagedPhoto = 'data:image/png;base64,bm90IGFuIGltYWdl';
    const malformed = fullBackup('bad_photo', 'Merge even when the image is damaged', damagedPhoto);
    assert.match(await restoreJSON(malformed), /Backup merged. 1 Tides added/);
    assert.equal((await profileState()).picture, null);
    assert.match(await restoreJSON(fullBackup('quota_photo', 'Merge even when photo cannot be saved', backupPhoto), true),
      /Backup merged. 1 Tides added.*profile photo could not be saved/);
    assert.equal((await profileState()).picture, null);

    const password = 'backup regression password';
    const encrypted = await page.evaluate(async ({ backup, password, damagedPhoto }) => {
      localStorage.setItem(storageKey('profilePic'), damagedPhoto);
      localStorage.setItem(storageKey('avatarChoice'), '🌊');
      return LakeFullBackup.encrypt(backup, password);
    }, { backup:fullBackup('encrypted_photo', 'Keep the chosen emoji', alternatePhoto), password, damagedPhoto });
    page.once('dialog', dialog => {
      assert.match(dialog.message(), /Enter your backup password/);
      return dialog.accept(password);
    });
    assert.match(await restoreJSON(encrypted), /Backup merged. 1 Tides added.*Profile photo restored/);
    assert.deepEqual(await profileState(), {
      email:'verified@example.com', name:'Test owner', picture:alternatePhoto, emoji:'🌊', savedPhoto:alternatePhoto
    });
    assert.equal(await page.locator('#dockUserAvatar').textContent(), '🌊');
    console.log('Connection Hub passed desktop, mobile, and browser-local package import checks.');

    const context = await browser.newContext();
    const user = { id: 'launch-account', name: 'Verified name', email: 'captain@example.com' };
    let signedIn = false;
    let linkRequested = false;
    let rateLimited = true;
    await context.route('**/account/config', route => route.fulfill({ json: { enabled: true } }));
    await context.route('**/account/session', route => route.fulfill({ json: { user: signedIn ? user : null } }));
    await context.route('**/account/link', route => {
      assert.deepEqual(route.request().postDataJSON(), { email: user.email, remember: true, surface: 'launch' });
      if (rateLimited) return route.fulfill({ status:429, json:{
        error:'Too many sign-in emails were requested. Wait before requesting one fresh link.'
      } });
      linkRequested = true;
      return route.fulfill({ json: { ok: true } });
    });
    await context.route('**/account/logout', route => {
      signedIn = false;
      return route.fulfill({ json: { ok: true } });
    });
    const launch = await context.newPage();
    launch.on('pageerror', error => errors.push(error.message));
    await launch.goto(root);
    await launch.evaluate(() => {
      localStorage.setItem('lakeUser', JSON.stringify({
        email: 'captain@example.com', name: 'Saved Captain', aliases: 'Cap', responseLanguage: 'auto'
      }));
      localStorage.setItem('lake_captain@example.com_sessions', JSON.stringify([
        { id: 'prior_tide', name: 'Prior Tide', history: [{ role: 'user', content: 'Existing Tide' }] }
      ]));
    });
    const launchReload = await launch.reload();
    assert.ok(launchReload.ok(), 'Launch returned HTTP ' + launchReload.status());
    await launch.getByRole('status').filter({ hasText:/one-time sign-in link.*this device.*same browser profile/ }).waitFor();
    await launch.getByLabel('Email address').fill(user.email);
    await launch.getByLabel('Stay signed in on this device').check();
    await launch.getByRole('button', { name: 'Send sign-in link' }).click();
    await launch.getByRole('status').filter({ hasText:/Too many sign-in emails.*Wait before requesting one fresh link/ }).waitFor();
    rateLimited = false;
    await launch.getByRole('button', { name: 'Send sign-in link' }).click();
    await launch.getByRole('status').filter({ hasText:/newest Lake sign-in link.*this device.*browser profile.*paste it into this browser’s address bar/ }).waitFor();
    assert.equal(linkRequested, true);
    assert.equal(await launch.locator('#loginScreen').isVisible(), true);
    signedIn = true;
    await launch.goto(root + '/?account=signed-in');
    await launch.locator('#loginScreen').waitFor({ state: 'hidden' });
    await launch.waitForFunction(() => allSessions.some(tide => tide.id === 'prior_tide'));
    assert.equal(await launch.locator('#dockUserName').textContent(), 'Saved Captain');
    assert.equal(await launch.locator('#myChatAliases').inputValue(), 'Cap');
    assert.equal(await launch.locator('#responseLanguage').inputValue(), 'auto');
    assert.equal(await launch.evaluate(() => localStorage.getItem('lakeUser')), null);
    const hub = await context.newPage();
    await hub.goto(root + '/connections.html');
    await hub.getByRole('button', { name: 'Sign out', exact: true }).click();
    await launch.getByRole('button', { name: 'Send sign-in link' }).waitFor();
    signedIn = true;
    await launch.reload();
    await launch.locator('#loginScreen').waitFor({ state: 'hidden' });
    await hub.reload();
    await hub.getByRole('button', { name: 'Sign out', exact: true }).waitFor();
    await launch.evaluate(() => toggleDepths());
    await launch.getByRole('button', { name: 'Sign out of The Lake', exact: true }).click();
    await hub.getByRole('button', { name: 'Send sign-in link' }).waitFor();
    await launch.getByRole('button', { name: 'Send sign-in link' }).waitFor();
    await hub.getByText(/one-time sign-in link.*this device.*same browser profile/).waitFor();
    await hub.route('**/account/link', route => {
      assert.deepEqual(route.request().postDataJSON(), { email:user.email, remember:false });
      return route.fulfill({ json:{ ok:true } });
    });
    await hub.getByLabel('Email address').fill(user.email);
    await hub.getByRole('button', { name:'Send sign-in link' }).click();
    await hub.locator('#notice').getByText(/newest Lake sign-in link.*paste it into this browser’s address bar/).waitFor();
    assert.deepEqual(errors, []);
    await context.close();
    console.log('Launch sign-in, saved profile, and sign-out from both entry points passed.');

    const syncAccount = { ...user, id: '3a0bf2df-300a-4444-8bac-b4d0197ec641' };
    let head = { version: null, entries: {} };
    const parts = new Map();
    const syncDevice = async () => {
      const device = await browser.newContext();
      await device.addInitScript(() => {
        const open = IDBFactory.prototype.open;
        window.lakeHistoryConnections = [];
        IDBFactory.prototype.open = function (name, ...args) {
          const request = open.call(this, name, ...args);
          if (name === 'great-lake-history') {
            request.addEventListener('success', () => window.lakeHistoryConnections.push(request.result));
          }
          return request;
        };
      });
      await device.route('**/account/config', route => route.fulfill({ json: { enabled: true } }));
      await device.route('**/account/session', route => route.fulfill({ json: { user: syncAccount } }));
      await device.route('**/account/sync**', route => {
        const path = new URL(route.request().url()).pathname;
        assert.equal(route.request().headers()['x-lake-account'], syncAccount.id);
        if (route.request().method() === 'GET') return route.fulfill({ json: head });
        const data = route.request().postDataJSON();
        if (path.endsWith('/parts')) {
          for (const part of data.parts) parts.set(part.id, part.data);
          return route.fulfill({ json: { ok: true } });
        }
        if (path.endsWith('/read')) return route.fulfill({ json: { parts: data.ids.map(id => parts.get(id)) } });
        if (data.version !== head.version) return route.fulfill({ status: 409, json: { error: 'stale' } });
        head = { version: String(Number(head.version || 0) + 1), entries: data.entries };
        return route.fulfill({ json: { version: head.version } });
      });
      const tab = await device.newPage();
      tab.on('pageerror', error => errors.push(error.message));
      await tab.goto(root);
      await tab.locator('#loginScreen').waitFor({ state: 'hidden' });
      await tab.evaluate(() => { toggleDepths(); showDepthsTab('backup'); });
      return { device, tab };
    };
    const first = await syncDevice();
    await first.tab.getByText('Account sync is off.', { exact: true }).waitFor();
    assert.equal(await first.tab.getByRole('button', { name: 'Pause on this device' }).count(), 0);
    assert.equal(parts.size, 0);
    await first.tab.evaluate(async () => {
      const crew = crewMembers.find(member => member.isSelf);
      crew.role = 'Captain';
      if (!await saveCrew()) throw new Error('Crew fixture could not be saved');
      localStorage.setItem(storageKey('personalNotes'), 'Account notes');
      localStorage.setItem(storageKey('customPrompts'), '');
      await LakeSessionStore.upsert(storageKey('sessions'), { id: 'shared_tide', name: 'Shared Tide', nameSource: 'manual',
        time: '2026-01-01T00:00:00.000Z', history: [{ role: 'user', content: 'Across devices',
          attachments: [{ name: 'example.txt', data: 'data:text/plain;base64,' + 'A'.repeat(300000) }] }] });
    });
    first.tab.once('dialog', dialog => dialog.accept());
    await first.tab.getByRole('button', { name: 'Turn on account sync' }).click();
    await first.tab.getByText('Last synced', { exact: false }).waitFor();
    assert.equal(head.entries['tide:shared_tide'].parts.length, 2);
    const second = await syncDevice();
    await second.tab.getByText('Last synced', { exact: false }).waitFor();
    assert.deepEqual(await second.tab.evaluate(async () => {
      const [tide] = await LakeSessionStore.read(storageKey('sessions'));
      return [tide.name, tide.history[0].attachments[0].data.length, crewMembers.find(member => member.isSelf)?.role,
        localStorage.getItem(storageKey('personalNotes')), localStorage.getItem(storageKey('customPrompts'))];
    }), ['Shared Tide', 300023, 'Captain', 'Account notes', '']);
    const autoUpload = second.tab.waitForResponse(response => new URL(response.url()).pathname === '/account/sync' &&
      response.request().method() === 'POST' && response.ok());
    await second.tab.evaluate(async () => {
      const [tide] = await LakeSessionStore.read(storageKey('sessions'));
      tide.history.push({ role: 'assistant', content: 'Edited on the second device' });
      await LakeSessionStore.upsert(storageKey('sessions'), tide);
      crewMembers.find(member => member.isSelf).role = 'Captain across devices';
      if (!await saveCrew()) throw new Error('Crew edit could not be saved');
    });
    await autoUpload;
    await second.tab.getByText('Last synced', { exact: false }).waitFor();
    const closed = await first.tab.evaluate(() => {
      const connections = window.lakeHistoryConnections;
      const database = connections.at(-1);
      database.close();
      try { database.transaction('accounts', 'readonly'); }
      catch (error) { return { count: connections.length, name: error.name }; }
      throw new Error('Expected the closed database connection to reject a transaction.');
    });
    assert.equal(closed.name, 'InvalidStateError');
    await first.tab.getByRole('button', { name: 'Sync now' }).click();
    await first.tab.waitForFunction(() =>
      document.getElementById('accountSyncStatus').textContent.startsWith('Last synced') &&
      crewMembers.find(member => member.isSelf)?.role === 'Captain across devices');
    const synced = await first.tab.evaluate(async () => {
      const tide = (await LakeSessionStore.read(storageKey('sessions'))).find(item => item.id === 'shared_tide');
      return { connections: window.lakeHistoryConnections.length, waves: tide.history.length,
        attachmentLength: tide.history[0].attachments[0].data.length };
    });
    assert.deepEqual(synced, { connections: closed.count + 1, waves: 2, attachmentLength: 300023 });
    const afterUpgrade = await first.tab.evaluate(async () => {
      const upgradedVersion = window.lakeHistoryConnections.at(-1).version + 1;
      await new Promise((resolve, reject) => {
        const upgrade = indexedDB.open('great-lake-history', upgradedVersion);
        upgrade.onerror = () => reject(upgrade.error);
        upgrade.onblocked = () => reject(new Error('The old Lake connection blocked the storage upgrade.'));
        upgrade.onsuccess = () => { upgrade.result.close(); resolve(); };
      });
      const archive = await LakeSessionStore.readCrewMemory(storageKey('crewMemoryV1'));
      return { version: window.lakeHistoryConnections.at(-1).version,
        role: JSON.parse(archive).records.find(member => member.isSelf)?.role };
    });
    assert.deepEqual(afterUpgrade, { version: 2, role: 'Captain across devices' });
    assert.deepEqual(errors, []);
    await first.device.close();
    await second.device.close();
    console.log('Two independent profiles synced Tides, attachments, Crew, and preferences. The first reconnected after its database closed and after an upgrade.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
