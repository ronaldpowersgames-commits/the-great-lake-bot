const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { chromium } = require(process.env.LAKE_PLAYWRIGHT_PATH || 'playwright');
const base = process.env.LAKE_TEST_URL || 'http://localhost:3012';
const reply = '## Export heading\n\n**Exact selected phrase**\n\n- First action 🌊\n\n<img src=x onerror=alert(1)>';
const partial = 'The next section stopped mid-reply.';

async function downloaded(page, control) {
  const [file] = await Promise.all([page.waitForEvent('download'), control.click()]);
  return { name: file.suggestedFilename(), bytes: await fs.readFile(await file.path()) };
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(12000);
    await page.addInitScript(reply => {
      if (localStorage.getItem('lakeUser')) return;
      localStorage.setItem('lakeUser', JSON.stringify({ name: 'Export Tester', email: 'exports@example.test' }));
      localStorage.setItem('lake_exports@example.test_sessions', JSON.stringify([{
        id: 'document-test', name: 'Export formats', history: [
          { role: 'user', content: 'Original request', time: '09:00' },
          { role: 'assistant', content: 'PRIVATE SNAPSHOT', time: '09:01',
            snapshot: { scope: 'total', sessionCount: 1, messageCount: 1 } },
          { role: 'assistant', content: reply, time: '09:02' }
        ]
      }]));
    }, reply);
    await page.goto(base);
    await page.waitForFunction(() => allSessions.some(session => session.id === 'document-test'));
    await page.evaluate(() => loadTide('document-test'));

    const wave = page.locator('#wavesContainer .lake-wave').last();
    const formats = page.locator('#documentExportDialog');
    const downloadButton = wave.getByRole('button', { name: 'Download files' });
    await downloadButton.click();
    assert.equal(await formats.getByRole('heading').textContent(), 'Download Wave');
    const markdown = await downloaded(page, formats.getByRole('button', { name: 'Markdown (.md)' }));
    assert.match(markdown.name, /^the-great-lake-wave-export-formats-.*\.md$/);
    assert.equal(markdown.bytes.toString(), reply);
    const html = await downloaded(page, formats.getByRole('button', { name: 'HTML', exact: true }));
    assert.match(html.name, /\.html$/);
    const exported = await browser.newPage();
    await exported.setContent(html.bytes.toString());
    assert.equal(await exported.getByRole('heading', { name: 'Export heading' }).count(), 1);
    assert.equal(await exported.locator('strong').textContent(), 'Exact selected phrase');
    assert.match(await exported.locator('li').textContent(), /First action 🌊/);
    assert.match(await exported.locator('link[rel=icon]').getAttribute('href'), /^data:image\/svg\+xml,/);
    assert.equal(await exported.locator('img, script').count(), 0);
    await exported.close();
    await formats.getByRole('button', { name: 'Close' }).click();

    await wave.locator('strong').evaluate(node => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    });
    await downloadButton.click();
    assert.equal(await formats.getByRole('heading').textContent(), 'Download selected text');
    const text = await downloaded(page, formats.getByRole('button', { name: 'Plain text (.txt)' }));
    assert.match(text.name, /^the-great-lake-wave-excerpt-export-formats-.*\.txt$/);
    assert.equal(text.bytes.toString(), 'Exact selected phrase');
    await formats.getByRole('button', { name: 'Close' }).click();

    await page.getByTitle('Share session').click();
    await page.getByText('Download Tide files').click();
    const tide = await downloaded(page, formats.getByRole('button', { name: 'Plain text (.txt)' }));
    assert.match(tide.bytes.toString(), /Original request/);
    assert.match(tide.bytes.toString(), /PRIVATE SNAPSHOT/);
    await formats.getByRole('button', { name: 'Close' }).click();

    await page.route('**/chat', route => route.fulfill({ json: { reflection: partial, replyIncomplete: true } }));
    await page.locator('#lakeInput').fill('Continue the document.');
    await page.locator('#lakeInput').press('Control+Enter');
    const partialWave = page.locator('#wavesContainer .lake-wave').last();
    await partialWave.getByText(partial).waitFor();
    assert.match(await partialWave.locator('.wave-incomplete').textContent(), /Partial reply/);
    await partialWave.getByRole('button', { name: 'Download files' }).click();
    assert.match(await formats.locator('#documentExportNotice').textContent(), /Partial reply/);
    const partialFile = await downloaded(page, formats.getByRole('button', { name: 'Plain text (.txt)' }));
    assert.match(partialFile.name, /-partial-wave-/);
    assert.match(partialFile.bytes.toString(), /^\[Partial reply[^\n]+\]\n\nThe next section/);
    await formats.getByRole('button', { name: 'Close' }).click();

    await page.getByTitle('Share session').click();
    await page.getByText('Share this Tide', { exact:false }).first().click();
    const shareDialog = page.locator('#lakeShareDialog');
    const pdf = await downloaded(page, shareDialog.getByRole('button', { name: 'Save PDF' }));
    assert.match(pdf.name, /\.pdf$/);
    assert.equal(pdf.bytes.subarray(0,5).toString(), '%PDF-');
    const pdfText = await page.evaluate(async base64 => {
      const { meetingPdfText } = await import('/meeting-pdf.mjs');
      return meetingPdfText('data:application/pdf;base64,' + base64);
    }, pdf.bytes.toString('base64'));
    assert.match(pdfText, /Export heading/);
    assert.match(pdfText, /Partial reply/);
    assert.doesNotMatch(pdfText, /PRIVATE SNAPSHOT/);
    console.log('Document downloads passed in Chrome.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
