const assert = require('node:assert/strict');
const { chromium } = require(process.env.LAKE_PLAYWRIGHT_PATH || 'playwright');
const base = process.env.LAKE_TEST_URL || 'http://localhost:3012';
const prefix = 'lake_anchors@example.test_';
const evidence = 'I always write a short agenda before a meeting.';
const introduction = 'My colleague Jamie Vale handles our project schedule.';

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    page.setDefaultTimeout(12000);
    await page.addInitScript(prefix => {
      if (localStorage.getItem('anchor-test-seeded')) return;
      localStorage.setItem('anchor-test-seeded', 'yes');
      localStorage.setItem('lakeUser', JSON.stringify({ name: 'Captain', email: 'anchors@example.test' }));
      localStorage.setItem(prefix + 'crewMemoryV1', JSON.stringify({
        version:1, records:[
          { id:'sam', name:'Sam Park', nickname:'Skipper', relationship:'Teammate',
            observations:[{ note:'Prior meeting observation', sessionId:'original' }] },
          { id:'self', name:'Captain', isSelf:true }
        ],
        deleted:['name:obsolete name'], savedAt:'2026-07-08T00:00:00.000Z'
      }));
    }, prefix);
    await page.route('**/chat', async route => {
      await route.fulfill({ json: { reflection: 'An agenda gives everyone a common starting point.', profileUpdates: [
        { key: 'meeting_agenda', value: evidence, evidence, classification: 'user reported' },
        { key: 'person_jamie_vale', person: 'Jamie Vale', value: 'Colleague who handles the project schedule', evidence: introduction }
      ] } });
    });
    await page.goto(base);
    await page.waitForFunction(() => crewMembers.length === 2).catch(async error => {
      const state = await page.evaluate(prefix => ({ legacy: localStorage.getItem(prefix + 'crew'),
        count: typeof crewMembers === 'undefined' ? null : crewMembers.length,
        memory: typeof LakeMemoryAnchors }), prefix);
      throw new Error(JSON.stringify({ state, pageErrors }), { cause: error });
    });
    await page.locator('#lakeInput').fill(evidence + ' ' + introduction);
    await page.evaluate(() => sendWave());
    assert.deepEqual(pageErrors, []);
    assert.equal(await page.evaluate(prefix => localStorage.getItem(prefix + 'captainMemoryV1') !== null, prefix),
      true, await page.locator('#toast').textContent().catch(() => 'No status'));
    await page.waitForFunction(prefix => Boolean(localStorage.getItem(prefix + 'captainMemoryV1')) &&
      JSON.parse(localStorage.getItem(prefix + 'suggestedCrew') || '[]').some(person => person.name === 'Jamie Vale'), prefix);
    assert.equal(await page.evaluate(prefix => localStorage.getItem(prefix + 'crewMemoryV1'), prefix), null);
    await page.evaluate(prefix => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === prefix + 'crewMemoryV1') throw new DOMException('Storage full', 'QuotaExceededError');
        return original.call(this, key, value);
      };
      openCrewModal('edit', crewMembers.findIndex(member => member.id === 'sam'));
    }, prefix);
    await page.locator('#crewModalNickname').fill('Skipper, Sammy');
    await page.getByRole('button', {name:'🌊 Save', exact:true}).click();
    await page.locator('#crewModalOverlay').waitFor({state:'hidden'});
    await page.reload();
    await page.waitForFunction(() => crewMembers.some(member => member.nickname === 'Skipper, Sammy'));
    const crew = await page.evaluate(async prefix => JSON.parse(await LakeSessionStore.readCrewMemory(prefix + 'crewMemoryV1')), prefix);
    const sam = crew.records.find(member => member.id === 'sam');
    assert.equal(sam.observations[0].note, 'Prior meeting observation');
    assert.equal(sam.revisions[0].nickname, 'Skipper');
    assert.deepEqual(crew.deleted, ['name:obsolete name']);
    await page.evaluate(() => openMemoryCabin());
    const dialog = page.locator('#memoryCabin');
    assert.match(await dialog.locator('#captainMemoryList').innerText(), /short agenda/);
    assert.match(await dialog.locator('#memoryHealth').innerText(), /Captain · 1 saved.*Crew · 1 saved.*1 Crew reviews pending/);
    await dialog.getByRole('searchbox').fill('Skipper');
    assert.match(await dialog.locator('#memoryCrewList').innerText(), /Sam Park/);
    await page.evaluate(prefix => {
      localStorage.setItem(prefix + 'captainMemoryV1', '{bad');
      renderMemoryCabin();
    }, prefix);
    assert.match(await dialog.locator('#memoryHealth').innerText(), /Captain unavailable.*Crew · 1 saved/);
    assert.match(await dialog.locator('#memoryCrewList').innerText(), /Sam Park/);
    assert.deepEqual(pageErrors, []);
    console.log('Captain’s Cabin passed in Chrome: Crew saves under quota pressure, migration, reload, alias search and independent retrieval failure.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
