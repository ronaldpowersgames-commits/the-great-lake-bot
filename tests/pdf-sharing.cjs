const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { jsPDF } = require('jspdf');
const { chromium } = require(process.env.LAKE_PLAYWRIGHT_PATH || 'playwright');
const base = process.env.LAKE_TEST_URL || 'http://localhost:3012';

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    page.context().setDefaultTimeout(12000);
    const fixture = new jsPDF();
    fixture.text('Robert will send the PDF action plan.', 40, 40);
    const pdfData = 'data:application/pdf;base64,' + Buffer.from(fixture.output('arraybuffer')).toString('base64');
    await page.context().addInitScript(pdfData => {
      Object.defineProperty(navigator, 'canShare', { value: ({ files }) => files?.[0]?.type === 'application/pdf' });
      Object.defineProperty(navigator, 'share', { value: async ({ files, url }) => {
        window.sharedPdf = { name: files[0].name, type: files[0].type,
          signature: await files[0].slice(0, 5).text(), url };
      } });
      class TestClipboardItem {
        constructor(items) { this.items = items; }
        static supports(type) { return type === 'application/pdf'; }
      }
      Object.defineProperty(window, 'ClipboardItem', { value: TestClipboardItem });
      Object.defineProperty(navigator, 'clipboard', { value: {
        writeText: async value => { window.copied = value; },
        write: async items => {
          const pdf = items[0].items['application/pdf'];
          window.copiedPdf = { type: pdf.type, signature: await pdf.slice(0, 5).text() };
        }
      } });
      if (!localStorage.getItem('lakeUser')) {
        localStorage.setItem('lakeUser', JSON.stringify({ name: 'PDF Tester', email: 'pdf@example.test' }));
        const portrait = document.createElement('canvas');
        portrait.width = portrait.height = 100;
        const pixels = portrait.getContext('2d');
        pixels.fillStyle = '#f600a8';
        pixels.fillRect(0, 0, 100, 100);
        localStorage.setItem('lake_pdf@example.test_profilePic', portrait.toDataURL());
        localStorage.setItem('lake_pdf@example.test_sessions', JSON.stringify([{
          id: 'pdf-test', name: 'Export test', history: [
            { role: 'user', content: 'Budget notes for the October meeting.', time: '09:00',
              attachments: [{ name: '2026-10-01-call.pdf', type: 'application/pdf', data: pdfData }] },
            { role: 'assistant', content: 'PRIVATE SNAPSHOT', time: '09:01', snapshot: { scope: 'total' } },
            { role: 'assistant', content: 'Work in progress.', time: '09:02', replyIncomplete: true }
          ]
        }]));
      }
    }, pdfData);
    await page.goto(base);
    await page.waitForFunction(() => allSessions.length === 1);
    await page.evaluate(() => loadTide('pdf-test'));
    await page.evaluate(() => openSessionShare());
    assert.equal(await page.locator('#sharePassphrase').getAttribute('type'), 'text');
    await page.locator('#sharePassphrase').fill('throwaway test secret');
    await page.getByRole('button', { name: 'Hide passphrase' }).click();
    await page.reload();
    await page.waitForFunction(() => allSessions.length === 1);
    await page.evaluate(() => { loadTide('pdf-test'); openSessionShare(); });
    assert.equal(await page.locator('#sharePassphrase').getAttribute('type'), 'password');
    assert.equal(await page.locator('#sharePassphrase').inputValue(), '');
    assert.equal(await page.evaluate(() => Object.values(localStorage).some(value => value.includes('throwaway test secret'))), false);
    await page.getByRole('button', { name: 'Cancel' }).click();

    await page.locator('#lakeInput').fill('/pdf');
    const popupPromise = page.waitForEvent('popup');
    await page.locator('#lakeInput').press('Control+Enter');
    const popup = await popupPromise;
    assert.equal(await popup.locator('link[rel="icon"][type="image/svg+xml"]').getAttribute('href'), '/icon.svg?v=wave');
    await popup.getByText('Partial reply', { exact: false }).waitFor();
    assert.equal(await popup.getByRole('img', { name: 'You', exact: true }).count(), 1);
    assert.equal(await popup.getByRole('img', { name: 'The Lake', exact: true }).count(), 2);
    const pilotPhoto = await popup.locator('.sender.user img').evaluate(async image => {
      await image.decode();
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      return [...context.getImageData(48, 48, 1, 1).data];
    });
    assert.ok(pilotPhoto[0] > 230 && pilotPhoto[1] < 20 && pilotPhoto[2] > 145, 'The PDF preview uses the current profile photo');
    await popup.getByRole('button', { name: 'Share PDF', exact: true }).click();
    await popup.waitForFunction(() => window.sharedPdf);
    const shared = await popup.evaluate(() => window.sharedPdf);
    assert.equal(shared.type, 'application/pdf');
    assert.equal(shared.signature, '%PDF-');
    assert.equal(shared.url, undefined);
    const downloadPromise = popup.waitForEvent('download');
    await popup.getByRole('button', { name: 'Download PDF' }).click();
    const download = await downloadPromise;
    const bytes = await fs.readFile(await download.path());
    assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
    const extracted = await popup.evaluate(async encoded => {
      const { meetingPdfText } = await import('/meeting-pdf.mjs');
      return meetingPdfText('data:application/pdf;base64,' + encoded);
    }, bytes.toString('base64'));
    assert.match(extracted, /Budget notes for the October meeting/);
    assert.match(extracted, /Partial reply/);
    assert.match(extracted, /09:00/);
    assert.doesNotMatch(extracted, /(?:You|The Lake)\s*·/);
    assert.match(bytes.toString('latin1'), /\/Width 96\s+\/Height 96/);
    await popup.getByRole('button', { name: 'Copy PDF', exact: true }).click();
    await popup.waitForFunction(() => window.copiedPdf);
    assert.deepEqual(await popup.evaluate(() => window.copiedPdf), {type:'application/pdf',signature:'%PDF-'});
    await popup.route('**/share', async route => {
      const { session } = route.request().postDataJSON();
      assert.equal(session.history.length, 2);
      assert.match(session.history[0].content, /Budget notes/);
      assert.equal(session.history[1].replyIncomplete, true);
      assert.equal(session.authorAvatar, undefined);
      await route.fulfill({ json: { id: 'test-transcript' } });
    });
    popup.once('dialog', dialog => dialog.accept());
    await popup.getByRole('button', { name: 'Copy transcript link' }).click();
    await popup.waitForFunction(() => typeof window.copied === 'string' &&
      window.copied.endsWith('/shared.html?id=test-transcript'));
    await popup.close();

    const reader = await browser.newPage();
    try {
      reader.setDefaultTimeout(12000);
      const imageData = await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 36;
        canvas.height = 72;
        const context = canvas.getContext('2d');
        context.fillStyle = 'red';
        context.fillRect(0, 0, canvas.width, canvas.height);
        return canvas.toDataURL();
      });
      const authorAvatar = await page.evaluate(() => LakeTranscriptAvatars.thumbnail(currentProfilePic));
      const sharedContent = [
        '### Styled heading',
        '',
        '> Shared quotation.',
        '',
        '1. First choice',
        '2. Second choice',
        '',
        '```',
        'const example = true;',
        '```',
        '',
        ...Array.from({ length: 80 }, (_, index) => 'Paragraph ' + (index + 1) + ' checks pagination.'),
        'Final page marker.'
      ].join('\n');
      await reader.route('**/share/protected-pdf-test', route => {
        if (route.request().headers()['x-lake-passphrase'] !== 'test unlock') {
          return route.fulfill({ status: 401, json: { unlockPrompt: 'Unlock test Tide' } });
        }
        return route.fulfill({ json: { session: { name: 'Shared PDF test', authorAvatar, history: [
          { role: 'user', content: 'Recipient copy of the opening Wave.', time: '10:15' },
          { role: 'assistant', content: sharedContent, replyIncomplete: true,
            attachments: [{ name: 'fixture.png', data: imageData }, { name: 'unreadable.png', data: 'data:image/png;base64,dGVzdA==' }] }
        ] } } });
      });
      await reader.goto(base + '/shared.html?id=protected-pdf-test');
      const saveShared = reader.getByRole('button', { name: 'Save as PDF' });
      await reader.getByRole('dialog').waitFor();
      assert.equal(await saveShared.count(), 0);
      assert.equal(await reader.locator('link[rel="icon"][type="image/svg+xml"]').getAttribute('href'), '/icon.svg?v=wave');
      await reader.locator('#unlockPassphrase').fill('test unlock');
      await reader.locator('#unlockForm button[type="submit"]').click();
      await reader.getByRole('heading', { name: 'Styled heading' }).waitFor();
      await reader.getByText('Partial reply', { exact: false }).waitFor();
      assert.equal(await reader.locator('.sender img').count(), 2);
      assert.equal(await reader.locator('article.user .sender img').getAttribute('src'),
        await page.evaluate(async authorAvatar => (await LakeTranscriptAvatars.prepare(authorAvatar)).user, authorAvatar));
      assert.equal(await reader.getByRole('link', { name: /Ride the Wave/ }).getAttribute('href'), '/');
      const [sharedDownload] = await Promise.all([reader.waitForEvent('download'), saveShared.click()]);
      assert.match(sharedDownload.suggestedFilename(), /shared-pdf-test.*\.pdf$/);
      const sharedBytes = await fs.readFile(await sharedDownload.path());
      assert.equal(sharedBytes.subarray(0, 5).toString(), '%PDF-');
      assert.match(sharedBytes.toString('latin1'), /\/Subtype \/Image/);
      assert.ok(sharedBytes.toString('latin1').match(/\/Type \/Page\b/g)?.length >= 2);
      if (process.env.LAKE_PDF_SAMPLE) await fs.writeFile(process.env.LAKE_PDF_SAMPLE, sharedBytes);
      const sharedText = await reader.evaluate(async encoded => {
        const { meetingPdfText } = await import('/meeting-pdf.mjs');
        return meetingPdfText('data:application/pdf;base64,' + encoded);
      }, sharedBytes.toString('base64'));
      assert.match(sharedText, /Styled heading/);
      assert.match(sharedText, /Shared quotation/);
      assert.match(sharedText, /First choice/);
      assert.match(sharedText, /const example = true/);
      assert.match(sharedText, /Final page marker/);
      assert.match(sharedText, /Partial reply/);
      assert.match(sharedText, /Attachment: unreadable\.png/);
      assert.match(sharedText, /10:15/);
      assert.doesNotMatch(sharedText, /You \(conversation author\)|The Lake/);
      await reader.evaluate(() => {
        window.jspdf = undefined;
        window.print = () => { window.printFallbackOpened = true; };
      });
      await saveShared.click();
      await reader.waitForFunction(() => window.printFallbackOpened === true);
    } finally {
      await reader.close();
    }

    let evidence;
    await page.route('**/chat', async route => {
      const request = route.request();
      const form = await new Response(request.postDataBuffer(), {
        headers: { 'content-type': request.headers()['content-type'] }
      }).formData();
      assert.equal(form.get('action'), 'meeting-currents');
      assert.deepEqual(form.getAll('file').map(file => file.name), ['meeting-evidence.json']);
      evidence = JSON.parse(await form.get('file').text());
      await route.fulfill({ json: { reflection: 'A source-grounded meeting read.' } });
    });
    await page.evaluate(() => readMeetingCurrents('Who will send the action plan?'));
    for (let attempt = 0; !evidence && attempt < 40; attempt++) await page.waitForTimeout(50);
    assert.ok(evidence, 'Meeting Currents should upload its source evidence');
    assert.equal(evidence.coverage.indexed_meetings, 1);
    assert.match(evidence.passages[0].text, /Robert will send the PDF action plan/);
    console.log('PDF sharing and Meeting Currents passed in Chrome.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
