const assert = require('node:assert/strict');
const { chromium, devices } = require(process.env.LAKE_PLAYWRIGHT_PATH || 'playwright');

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const origin = process.env.LAKE_TEST_URL || 'http://localhost:3011';
    const context = await browser.newContext(devices['Pixel 7']);
    const page = await context.newPage();
    await page.addInitScript(() => {
      localStorage.setItem('lakeUser', JSON.stringify({name:'Captain',email:'share-test@example.test'}));
      localStorage.setItem('lake_share-test@example.test_sessions', JSON.stringify([
        {id:'large-tide',name:'Large Tide',history:[
          {role:'user',content:'The first message'},
          {role:'assistant',content:'The complete reply'}
        ]}
      ]));
      Object.defineProperty(navigator,'share',{value:async ({url}) => {
        window.mobileShareResult = {url,active:navigator.userActivation.isActive};
      },configurable:true});
    });
    await page.goto(origin);
    await page.waitForFunction(() => allSessions.some(tide => tide.id === 'large-tide'));
    await page.evaluate(() => loadTide('large-tide'));
    const smallPreview = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 8;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = 'blue';
      ctx.fillRect(0,0,8,8);
      currentProfilePic = canvas.toDataURL('image/jpeg');
      const image = canvas.toDataURL('image/png');
      chatHistory[0].attachments = [
        {name:'large-notes.pdf',data:'data:application/pdf;base64,' + 'A'.repeat(11*1024*1024)},
        {name:'small-image.png',data:image},
        {name:'oversized-preview.webp',data:'data:image/webp;base64,' + 'A'.repeat(8*1024*1024+4)}
      ];
      chatHistory.push({role:'assistant',content:'Private account context',snapshot:{scope:'both'}});
      openSessionShare();
      return image;
    });
    const dialog = page.locator('#lakeShareDialog');
    assert.equal(await dialog.locator('#shareIncludeAuthorPhoto').isChecked(),false);
    await dialog.getByLabel('Optional passphrase').fill('temporary test phrase');
    await dialog.locator('#shareExpiration summary').click();
    await dialog.locator('#shareExpiryEnabled').check();
    page.once('dialog', prompt => prompt.accept());
    const creating = page.waitForResponse(response => response.url() === origin + '/share' && response.request().method() === 'POST');
    await dialog.getByRole('button',{name:'Create Tide link'}).click();
    const response = await creating;
    assert.equal(response.status(),200);
    const upload = response.request().postDataBuffer();
    assert.ok(upload.length < 1024*1024,'Large document bytes should stay on the device');
    assert.doesNotMatch(upload.toString(),/data:application\/pdf|data:image\/webp|Private account context|authorAvatar/);
    const share = await response.json();
    assert.equal(share.protected,true);
    assert.ok(share.expiresAt > Date.now());
    await dialog.getByText(/1 image is listed by filename only/).waitFor();
    assert.equal(await page.evaluate(() => window.mobileShareResult),undefined);
    await dialog.getByRole('button',{name:'Share link'}).click();
    assert.deepEqual(await page.evaluate(() => window.mobileShareResult),{
      url:origin + '/shared.html?id=' + share.id,active:true
    });
    const shareEndpoint = origin + '/share/' + share.id;
    assert.equal((await context.request.get(shareEndpoint)).status(),401);
    const unlocked = await context.request.get(shareEndpoint,{headers:{'x-lake-passphrase':'temporary test phrase'}});
    const { session } = await unlocked.json();
    assert.deepEqual(session.history.map(message => message.content),['The first message','The complete reply']);
    assert.deepEqual(session.history[0].attachments,[
      {name:'large-notes.pdf'}, {name:'small-image.png',data:smallPreview}, {name:'oversized-preview.webp'}
    ]);
    assert.equal(session.authorAvatar,undefined);
    await dialog.getByRole('button',{name:'Cancel'}).click();
    await page.evaluate(() => openSessionShare());
    await dialog.locator('#shareIncludeAuthorPhoto').check();
    page.once('dialog', prompt => prompt.accept());
    const publishingPhoto = page.waitForResponse(result => result.url() === origin + '/share' && result.request().method() === 'POST');
    await dialog.getByRole('button',{name:'Create Tide link'}).click();
    const photoResponse = await publishingPhoto;
    assert.equal(photoResponse.status(),200);
    const photoShare = await photoResponse.json();
    const photoViewer = await context.request.get(origin + '/share/' + photoShare.id);
    const { authorAvatar } = (await photoViewer.json()).session;
    assert.match(authorAvatar,/^data:image\/jpeg;base64,/);
    assert.ok(authorAvatar.length <= 64*1024);
    console.log('Large Tide link passed in mobile Chrome with all shareable text, expiry, passphrase, and direct native sharing.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
