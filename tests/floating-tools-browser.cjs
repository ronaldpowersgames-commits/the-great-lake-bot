const assert = require('node:assert/strict');
const { chromium } = require(process.env.LAKE_PLAYWRIGHT_PATH || 'playwright');
const { fixture, owners } = require('./action-center-fixture.cjs');

async function centerOf(control) {
  const bounds = await control.boundingBox();
  assert.ok(bounds, 'The shortcut control must be visible.');
  return { x: Math.round(bounds.x + bounds.width / 2), y: Math.round(bounds.y + bounds.height / 2) };
}

async function dragWithMouse(page, control, to) {
  const from = await centerOf(control);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
}

async function dragWithTouch(context, page, control, to) {
  const from = await centerOf(control);
  const client = await context.newCDPSession(page);
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...from, id: 1 }] });
  await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{
    x: from.x + Math.sign(to.x - from.x) * 15, y: from.y, id: 1
  }] });
  for (let step = 1; step <= 12; step++) {
    await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{
      x: Math.round(from.x + (to.x - from.x) * step / 12),
      y: Math.round(from.y + (to.y - from.y) * step / 12), id: 1
    }] });
  }
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await client.detach();
}

async function openTools(page) {
  const button = page.locator('#snapshotMenuButton');
  if (await button.getAttribute('aria-expanded') === 'false') await button.click();
  const menu = page.getByRole('menu', { name: 'Tools', exact: true });
  await menu.waitFor();
  return menu;
}

async function openHome(page, base, account = owners.first) {
  await page.goto(base);
  await page.waitForFunction(owner => verifiedLakeAccount === owner, account);
  await page.locator('#loginScreen').waitFor({ state: 'hidden' });
  await page.locator('#snapshotMenuButton').waitFor();
}

function floatingTool(page, name) {
  return page.locator('#lakeFloatingTools').getByRole('button', { name, exact: true });
}

async function exerciseTask(page, lake) {
  await page.getByRole('heading', { name: 'Action Center', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Add task', exact: true }).click();
  const editor = page.getByRole('dialog');
  await editor.getByLabel('Title', { exact: true }).fill('Confirm the Thursday rehearsal');
  await editor.getByRole('button', { name: 'Save task', exact: true }).click();
  await editor.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Edit Confirm the Thursday rehearsal', exact: true }).click();
  await editor.getByLabel('Title', { exact: true }).fill('Confirm the Thursday dress rehearsal');
  await editor.getByRole('button', { name: 'Save task', exact: true }).click();
  await editor.waitFor({ state: 'hidden' });
  await page.getByRole('checkbox', { name: 'Complete Confirm the Thursday dress rehearsal' }).click();
  await page.getByText('Marked completed.', { exact: true }).waitFor();
  await page.reload();
  const completed = page.getByRole('checkbox', { name: 'Reopen Confirm the Thursday dress rehearsal' });
  await completed.waitFor();
  assert.equal(await completed.getAttribute('aria-checked'), 'true');
  const [{ data: mine }, { data: other }] = await Promise.all([lake.api(), lake.api('', { session: 'second' })]);
  assert.equal(mine.tasks[0].title, 'Confirm the Thursday dress rehearsal');
  assert.equal(mine.tasks[0].status, 'completed');
  assert.deepEqual(other.tasks, []);
}

(async () => {
  const lake = await fixture();
  let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    for (const mobile of [false, true]) {
      const viewport = mobile ? { width: 390, height: 844 } : { width: 1365, height: 900 };
      const context = await browser.newContext({ viewport, hasTouch: mobile, isMobile: mobile });
      await context.addCookies([{ name: 'lake-access', value: 'first', url: lake.base }]);
      await context.route('**/vendor/jszip.min.js', route => route.fulfill({ path: require.resolve('jszip/dist/jszip.min.js') }));
      await context.route('**/health', route => route.fulfill({ json: { status: 'healthy' } }));
      const page = await context.newPage();
      page.setDefaultTimeout(12000);
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await openHome(page, lake.base);

      const menu = await openTools(page);
      const action = menu.locator('[data-lake-tool="action-center"]');
      const shortcut = floatingTool(page, 'Action Center');
      const toolIds = await menu.locator('[data-lake-tool]').evaluateAll(items => items.map(item => item.dataset.lakeTool));
      assert.ok(toolIds.includes('action-center') && toolIds.includes('new-task'));
      assert.deepEqual(await menu.locator('[data-lake-tool-pin]').evaluateAll(items => items.map(item => item.dataset.lakeToolPin)), toolIds);
      const locationBeforeDrag = page.url();
      const drop = { x: Math.round(viewport.width * (mobile ? .13 : .73)), y: Math.round(viewport.height * .20) };
      if (mobile) await dragWithTouch(context, page, menu.locator('[data-lake-tool-pin="action-center"]'), drop);
      else await dragWithMouse(page, action, drop);
      await shortcut.waitFor();
      await menu.waitFor({ state: 'hidden' });
      assert.equal(page.url(), locationBeforeDrag, 'Dragging a menu item should create a shortcut without launching the tool.');

      if (!mobile) {
        const origin = await centerOf(shortcut);
        await dragWithMouse(page, shortcut, { x: viewport.width - 130, y: 150 });
        const moved = await centerOf(shortcut);
        assert.ok(Math.hypot(moved.x - origin.x, moved.y - origin.y) > 50, 'Dragging a floating shortcut should move it.');
        assert.equal(page.url(), locationBeforeDrag);
        await page.reload();
        await shortcut.waitFor();
        const restored = await centerOf(shortcut);
        assert.ok(Math.hypot(restored.x - moved.x, restored.y - moved.y) <= 4, 'The shortcut position should survive a reload.');
        await context.addCookies([{ name: 'lake-access', value: 'second', url: lake.base }]);
        await openHome(page, lake.base, owners.second);
        assert.equal(await shortcut.count(), 0, 'Floating shortcuts should belong to the Lake profile that created them.');
        await context.addCookies([{ name: 'lake-access', value: 'first', url: lake.base }]);
        await openHome(page, lake.base);
        await shortcut.waitFor();
        await page.setViewportSize({ width: 390, height: 844 });
        await page.waitForFunction(() => {
          const button = document.querySelector('#lakeFloatingTools .lake-floating-launch[aria-label="Action Center"]');
          if (!button) return false;
          const bounds = button.getBoundingClientRect();
          return bounds.left >= 0 && bounds.top >= 0 && bounds.right <= innerWidth && bounds.bottom <= innerHeight;
        });
        await page.setViewportSize(viewport);
        await Promise.all([page.waitForURL('**/action-center.html*'), shortcut.click()]);
        await exerciseTask(page, lake);
        await openHome(page, lake.base);
        await shortcut.waitFor();
      }

      const unpin = page.locator('#lakeFloatingTools').getByRole('button', { name: 'Unpin Action Center', exact: true });
      await unpin.focus();
      await page.keyboard.press('Enter');
      await shortcut.waitFor({ state: 'hidden' });
      await page.reload();
      await page.locator('#loginScreen').waitFor({ state: 'hidden' });
      assert.equal(await shortcut.count(), 0, 'An unpinned shortcut should stay removed after reload.');
      const menuAgain = await openTools(page);
      const pin = menuAgain.getByRole('menuitemcheckbox', { name: 'Float Action Center', exact: true });
      await pin.focus();
      await page.keyboard.press('Enter');
      await shortcut.waitFor();
      await openTools(page);
      await Promise.all([page.waitForURL('**/action-center.html*'), action.click()]);
      await page.getByRole('heading', { name: 'Action Center', exact: true }).waitFor();
      if (mobile) {
        await openHome(page, lake.base);
        await openTools(page);
        await menu.getByRole('menuitemcheckbox', { name: 'Float New task', exact: true }).tap();
        const adding = page.waitForRequest(request => request.isNavigationRequest() &&
          new URL(request.url()).pathname === '/action-center.html' && new URL(request.url()).searchParams.get('add') === '1');
        await Promise.all([adding, floatingTool(page, 'New task').tap()]);
        await page.getByRole('dialog').getByRole('heading', { name: 'Add task', exact: true }).waitFor();
        await page.goto(lake.base + '/?open=new-task');
        await page.getByRole('dialog').getByRole('heading', { name: 'Add task', exact: true }).waitFor();
      }
      assert.deepEqual(errors, []);
      await context.close();
    }
    console.log('Floating Lake tools passed desktop drag, mobile touch, persisted placement, keyboard pinning, and the real Action Center task flow.');
  } finally {
    await browser?.close();
    await lake.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
