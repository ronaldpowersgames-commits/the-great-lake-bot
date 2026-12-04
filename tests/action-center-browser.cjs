const assert = require('node:assert/strict');
const { chromium } = require(process.env.LAKE_PLAYWRIGHT_PATH || 'playwright');
const { fixture, owners } = require('./action-center-fixture.cjs');

(async () => {
  let analyses = 0;
  const lake = await fixture({
    extract: async () => {
      analyses += 1;
      return [{
        title: 'Review the launch checklist', kind: 'action', effort: 'quick', actor: 'you',
        evidence: [{ reference: 1, quote: 'Alex, please review the launch checklist.' }]
      }];
    }
  });
  let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await context.addCookies([{ name: 'lake-access', value: 'first', url: lake.base }]);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(lake.base + '/test-evidence');
    await Promise.all([
      page.waitForURL('**/action-center.html*'),
      page.evaluate(owner => LakeActionCenter.openWithEvidence([
        { id: 'tide-1', label: 'Planning Tide', url: '/?tide=tide-1', text: 'Alex, please review the launch checklist.' }
      ], { expectedOwner: owner }), owners.first)
    ]);
    await page.getByRole('heading', { name: 'Selected evidence' }).waitFor();
    assert.equal(analyses, 0);
    await page.getByRole('button', { name: 'Find actions' }).click();
    await page.getByRole('heading', { name: 'Review the launch checklist' }).waitFor();
    assert.equal((await lake.api()).data.tasks.length, 0);
    await page.getByRole('button', { name: 'Add task: Review the launch checklist' }).click();
    const checkbox = page.getByRole('checkbox', { name: /Review the launch checklist/ });
    await checkbox.waitFor();
    assert.equal(await checkbox.getAttribute('aria-checked'), 'false');
    await page.getByRole('button', { name: 'Quick Wins 1' }).click();
    assert.equal(await page.getByRole('listitem').filter({ has: checkbox }).count(), 1);
    await page.getByRole('button', { name: 'All tasks 1' }).click();

    let failPendingSave;
    await page.route('**/action-center/updates', route => new Promise(resolve => {
      failPendingSave = async () => {
        await route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"storage_unavailable"}' });
        resolve();
      };
    }));
    await checkbox.focus();
    await page.keyboard.press('Space');
    await page.locator('.task-row.is-resolved').waitFor();
    assert.equal(await checkbox.getAttribute('aria-checked'), 'true');
    assert.equal(await page.locator('.task-row h3').evaluate(element => getComputedStyle(element).textDecorationLine), 'line-through');
    await failPendingSave();
    await page.getByText('The Lake could not reach account storage. Try again.').waitFor();
    assert.equal(await checkbox.getAttribute('aria-checked'), 'false');
    await page.unroute('**/action-center/updates');
    await page.getByRole('button', { name: 'Retry change' }).click();
    await page.getByText('Marked completed.', { exact: true }).waitFor();
    assert.equal((await lake.api()).data.tasks[0].status, 'completed');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await page.getByText('Task reopened.', { exact: true }).waitFor();

    await page.reload();
    await page.getByRole('checkbox', { name: 'Complete Review the launch checklist' }).waitFor();
    await page.locator('#add-task').click();
    const editor = page.getByRole('dialog');
    await editor.getByLabel('Title', { exact: true }).fill('Read the briefing');
    await editor.getByLabel('Type', { exact: true }).selectOption('fyi');
    await editor.getByRole('button', { name: 'Save task', exact: true }).click();
    await editor.waitFor({ state: 'hidden' });
    await page.getByRole('checkbox', { name: 'Mark reviewed: Read the briefing' }).click();
    await page.getByText('Marked reviewed.', { exact: true }).waitFor();
    assert.equal((await lake.api()).data.tasks.find(task => task.title === 'Read the briefing').status, 'reviewed');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    assert.deepEqual(errors, []);
    console.log('Action Center passed in mobile Chrome: evidence consent, task review, keyboard completion, rollback, retry, undo, reload and FYI.');
  } finally {
    await browser?.close();
    await lake.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
