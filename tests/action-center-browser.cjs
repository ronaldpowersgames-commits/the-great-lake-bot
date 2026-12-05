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
    const signedOut = await browser.newPage();
    await signedOut.goto(lake.base + '/action-center.html?add=1');
    const signIn = signedOut.getByRole('link', { name: 'Open Lake sign-in' });
    await signIn.waitFor();
    assert.equal(await signIn.getAttribute('href'), '/?open=new-task');
    await signedOut.goto(lake.base + '/action-center.html');
    await signIn.waitFor();
    assert.equal(await signIn.getAttribute('href'), '/?open=tasks');
    await signedOut.close();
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

    await page.goto(lake.base + '/action-center.html?add=1');
    await editor.waitFor();
    assert.equal(new URL(page.url()).searchParams.has('add'), false);
    await editor.getByLabel('Title', { exact: true }).fill('Send the project plan');
    await editor.getByRole('button', { name: 'Save task', exact: true }).click();
    await editor.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Edit Send the project plan' }).click();
    await editor.getByLabel('Title', { exact: true }).fill('Review the project plan');
    await editor.getByLabel('Next action', { exact: true }).fill('Check the milestones');
    await editor.getByRole('button', { name: 'Save task', exact: true }).click();
    await editor.waitFor({ state: 'hidden' });
    await page.getByRole('checkbox', { name: 'Complete Review the project plan' }).click();
    await page.getByText('Marked completed.', { exact: true }).waitFor();
    const manualTask = (await lake.api()).data.tasks.find(task => task.title === 'Review the project plan');
    assert.equal(manualTask.nextAction, 'Check the milestones');
    assert.equal(manualTask.status, 'completed');
    await page.reload();
    await page.getByRole('checkbox', { name: 'Reopen Review the project plan' }).waitFor();
    assert.equal(await editor.isVisible(), false);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    assert.deepEqual(errors, []);
    console.log('Action Center passed in Chrome: sign-in destinations, quick task entry, create, edit, complete, reload, evidence review, rollback and undo.');
  } finally {
    await browser?.close();
    await lake.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
