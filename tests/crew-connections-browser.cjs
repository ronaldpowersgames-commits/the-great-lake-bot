const assert = require('node:assert/strict');
const { chromium } = require(process.env.LAKE_PLAYWRIGHT_PATH || 'playwright');

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const base = process.env.LAKE_TEST_URL || 'http://localhost:3010';
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      if (localStorage.getItem('crew-connections-fixture')) return;
      localStorage.setItem('crew-connections-fixture', 'yes');
      localStorage.setItem('lakeUser', JSON.stringify({ name: 'Captain', email: 'crew@example.test' }));
      localStorage.setItem('lake_crew@example.test_crew', JSON.stringify([
        { name: 'Tipony' }, { name: 'Devin' }, { name: 'Tor' }
      ]));
    });
    await page.goto(base);
    await page.waitForFunction(() => crewMembers.length === 4 && !crewWrites);
    await page.evaluate(() => openCrewModal('edit', crewMembers.findIndex(person => person.name === 'Tipony')));
    const editor = page.locator('#crewModalOverlay');
    await editor.getByText('Groups & relationships', { exact: true }).click();
    await editor.getByLabel('Groups', { exact: true }).fill('Family');
    await editor.getByRole('button', { name: 'Add group', exact: true }).click();
    await editor.getByLabel('Groups', { exact: true }).fill('Weekend Crew');
    await editor.getByRole('button', { name: 'Add relationship', exact: true }).click();
    await editor.getByLabel('Related Crew member').selectOption({ label: 'Devin' });
    await editor.getByLabel('Relationship on this card').fill('Brother');
    await editor.getByLabel('Relationship on their card (optional)').fill('Sibling');

    await editor.getByText('Profiles & contact', { exact: true }).click();
    await editor.getByRole('button', { name: 'Add profile or contact' }).click();
    await editor.getByLabel('Profile link type').selectOption('gmail');
    await editor.getByLabel('Profile link or contact').fill('tipony@example.test');
    await editor.getByLabel('Profile link label (optional)').fill('Work');
    await editor.getByRole('button', { name: '🌊 Save', exact: true }).click();
    await editor.waitFor({ state: 'hidden' });

    await page.reload();
    await page.waitForFunction(() => crewMembers.some(person => person.groups?.length === 2));
    await page.evaluate(() => openCrewProfile(crewMembers.findIndex(person => person.name === 'Tipony')));
    const card = page.locator('#crewCardOverlay');
    assert.equal(await card.getByRole('link', { name: 'tipony@example.test' }).getAttribute('href'), 'mailto:tipony@example.test');
    assert.match(await card.getByText('Brother', { exact: false }).innerText(), /Brother/);
    await card.getByRole('button', { name: 'Devin', exact: true }).click();
    assert.match(await card.getByText('Sibling', { exact: false }).innerText(), /Sibling/);
    await card.getByRole('button', { name: 'Tipony', exact: true }).click();
    await card.getByRole('button', { name: 'Family', exact: true }).click();
    assert.deepEqual(await page.locator('#crewManagerList .manager-name').allTextContents(), ['Tipony']);

    const saved = await page.evaluate(async () => {
      const { anchors } = await memoryBackupData();
      return anchors.crew.records.find(person => person.name === 'Tipony');
    });
    assert.deepEqual(saved.groups, ['Family', 'Weekend Crew']);
    assert.equal(saved.profileLinks[0].value, 'tipony@example.test');
    assert.equal(saved.relationships[0].label, 'Brother');
    await page.evaluate(() => editMyCrewProfile());
    await editor.getByText('Profiles & contact', { exact: true }).click();
    assert.match(await editor.getByRole('link', { name: 'Connect my accounts' }).getAttribute('href'), /connections.html\?from=crew/);
    assert.deepEqual(errors, []);
    console.log('Crew connections passed on mobile Chrome: overlapping groups, reciprocal relationships, contact links, backup, and own-account entry.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
