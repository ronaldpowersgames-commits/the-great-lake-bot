const assert = require('node:assert/strict');
const { chromium } = require(process.env.LAKE_PLAYWRIGHT_PATH || 'playwright');
const types = require('../public/prompt-types');

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1365, height: 900 }, hasTouch: true });
    await context.addInitScript(() => localStorage.setItem('lakeUser', JSON.stringify({
      name: 'Type Tester', email: 'types@example.test'
    })));
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(process.env.LAKE_TEST_URL || 'http://localhost:3012');
    await page.waitForSelector('#promptCarouselTrack[data-types-ready]');
    await page.evaluate(() => {
      window.chosen = [];
      sendPrompt = text => chosen.push(text);
      startGuidedMode = (mode, options) => chosen.push({ mode, ...options });
    });

    const carousel = page.locator('.prompt-carousel-container');
    const batches = carousel.locator('.prompt-batch');
    const openType = async name => {
      await carousel.getByRole('button', { name: 'Type: ' + name, exact: true }).click();
      await page.locator('#promptCarouselTrack').evaluate(async track => {
        await Promise.all(track.getAnimations().map(animation => animation.finished));
      });
      return batches.nth(types.findIndex(type => type.name === name));
    };
    const waitForGroup = async (batch, name) => {
      const button = batch.getByRole('button', { name, exact: true });
      await button.and(batch.locator('[aria-current="true"]')).waitFor();
    };

    for (const fresh of [false, true]) {
      if (fresh) await page.evaluate(() => newSession());
      assert.equal(await batches.count(), types.length);
      assert.equal(await carousel.locator('.carousel-dot').count(), types.length);
      for (const [index, type] of types.entries()) {
        const batch = batches.nth(index);
        const groups = batch.locator('.welcome-prompts-grid');
        assert.equal(await batch.locator('.batch-label').textContent(), type.icon + ' Type: ' + type.name);
        assert.equal(await groups.count(), 3);
        for (let group = 0; group < 3; group++) {
          assert.equal(await groups.nth(group).locator('.welcome-prompt-half').count(), 6);
        }
        assert.deepEqual(await groups.nth(1).locator('button').allTextContents(),
          type.coaching.map(([icon, name]) => icon + ' ' + name));
        assert.deepEqual(await groups.nth(2).locator('button').allTextContents(),
          type.more.map(([icon, name]) => icon + ' ' + name));
        if (type.prompts) {
          assert.deepEqual(await groups.first().locator('button').allTextContents(),
            type.prompts.map(([icon, name]) => icon + ' ' + name));
        }
      }
    }

    const social = await openType('Social');
    await social.getByRole('button', { name: 'Start 3Q · Body, Heart & Mind', exact: true }).click();
    assert.deepEqual(await page.evaluate(() => chosen.at(-1)), {mode:'3q'});
    await page.getByRole('button', { name: /Prompt Suggestions/ }).click();
    await page.locator('#suggestionsList').getByRole('button', { name: /3Q · Body, Heart & Mind/ }).click();
    assert.deepEqual(await page.evaluate(() => chosen.at(-1)), {mode:'3q'});
    await page.getByRole('button', { name: /Hotkeys/ }).click();
    await page.locator('#lakeHotkeys').getByRole('button', { name: /3Q · Body, Heart & Mind/ }).click();
    assert.deepEqual(await page.evaluate(() => chosen.at(-1)), {mode:'3q'});

    const learn = await openType('Learn');
    const learnScroll = learn.locator('.prompt-group-scroll');
    await learn.getByRole('button', { name: 'Coaching', exact: true }).click();
    await waitForGroup(learn, 'Coaching');
    await learn.getByRole('button', { name: 'Lost & Found' }).click();
    assert.deepEqual(await page.evaluate(() => chosen.at(-1)), {
      mode: 'lost-found', type: 'Learn', prompt: types.find(type => type.name === 'Learn').coaching.at(-1)[2],
      label: 'Lost & Found'
    });
    await learnScroll.hover();
    await page.mouse.wheel(0, 150);
    await waitForGroup(learn, 'More prompts');
    await learn.getByRole('button', { name: 'Use This Type' }).click();
    assert.match(await page.evaluate(() => chosen.at(-1)), /Type: Learn/);

    await page.setViewportSize({ width: 390, height: 844 });
    const swim = await openType('SWIM');
    await swim.getByRole('button', { name: 'More prompts', exact: true }).click();
    await waitForGroup(swim, 'More prompts');
    await swim.getByRole('button', { name: 'Decisions Compass' }).click();
    assert.equal(await page.evaluate(() => chosen.at(-1)),
      types.find(type => type.name === 'SWIM').more.find(([, name]) => name === 'Decisions Compass')[2]);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    await swim.getByRole('button', { name: 'Coaching', exact: true }).click();
    await waitForGroup(swim, 'Coaching');
    const box = await swim.locator('.prompt-group-scroll').boundingBox();
    const client = await context.newCDPSession(page);
    const touch = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height - 12), id: 1 };
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touch] });
    for (const offset of [25, 50, 80, 110]) {
      await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...touch, y: touch.y - offset }] });
    }
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await waitForGroup(swim, 'More prompts');
    assert.equal(await page.evaluate(() => LakePromptTypes[currentBatch].name), 'SWIM');
    assert.deepEqual(errors, []);
    console.log('Each homepage Type has its original prompts and a separate coaching page. Desktop and touch navigation passed.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
