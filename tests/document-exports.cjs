const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const JSZip = require('jszip');
const { chromium } = require(process.env.LAKE_PLAYWRIGHT_PATH || 'playwright');
const base = process.env.LAKE_TEST_URL || 'http://localhost:3012';
const reply = '## Export heading\n\n**Exact selected phrase**\n\n- First action 🌊\n\n<img src=x onerror=alert(1)>';
const partial = 'The next section stopped mid-reply.';
const table = [
  '| Account | Amount |',
  '| --- | --- |',
  '| Taylor "TJ", Inc. | =1+2 |',
  '| Parker \\| Co. | -42 |'
].join('\n');

async function downloaded(page, control) {
  const [file] = await Promise.all([page.waitForEvent('download'), control.click()]);
  return { name: file.suggestedFilename(), bytes: await fs.readFile(await file.path()) };
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(12000);
    await page.addInitScript(({ reply, table }) => {
      if (localStorage.getItem('lakeUser')) return;
      localStorage.setItem('lakeUser', JSON.stringify({ name: 'Export Tester', email: 'exports@example.test' }));
      localStorage.setItem('lake_exports@example.test_sessions', JSON.stringify([{
        id: 'document-test', name: 'Export formats', history: [
          { role: 'user', content: 'Original request', time: '09:00' },
          { role: 'assistant', content: 'PRIVATE SNAPSHOT', time: '09:01',
            snapshot: { scope: 'total', sessionCount: 1, messageCount: 1 } },
          { role: 'assistant', content: table, time: '09:01' },
          { role: 'assistant', content: reply, time: '09:02' }
        ]
      }]));
    }, { reply, table });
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
    const waveCsv = await downloaded(page, formats.getByRole('button', { name: /CSV/ }));
    assert.match(waveCsv.name, /^the-great-lake-wave-export-formats-.*\.csv$/);
    const waveCsvText = waveCsv.bytes.toString();
    assert.ok(waveCsvText.startsWith('\uFEFFTitle,Scope,Sender,Role,Time,Reply incomplete,Text\r\n'));
    assert.ok(waveCsvText.includes(',wave,The Lake,lake,09:02,false,"' + reply.replaceAll('"', '""') + '"'));
    const waveJson = await downloaded(page, formats.getByRole('button', { name: /JSON/ }));
    assert.match(waveJson.name, /^the-great-lake-wave-export-formats-.*\.json$/);
    const waveData = JSON.parse(waveJson.bytes.toString());
    assert.equal(waveData.scope, 'wave');
    assert.equal(waveData.messages.length, 1);
    assert.equal(waveData.messages[0].text, reply);
    assert.equal(waveData.messages[0].replyIncomplete, false);
    const word = await downloaded(page, formats.getByRole('button', { name: /\.docx/ }));
    assert.match(word.name, /\.docx$/);
    const wordZip = await JSZip.loadAsync(word.bytes);
    assert.ok(wordZip.file('[Content_Types].xml'));
    assert.ok(wordZip.file('_rels/.rels'));
    assert.ok(wordZip.file('word/numbering.xml'));
    const wordXml = await wordZip.file('word/document.xml').async('string');
    assert.match(wordXml, /<w:pStyle w:val="Heading2"\/>/);
    assert.match(wordXml, /<w:numPr>/);
    assert.match(wordXml, /Export heading/);
    assert.match(wordXml, /Exact selected phrase/);
    assert.match(wordXml, /First action 🌊/);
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

    const tableWave = page.locator('#wavesContainer .lake-wave').filter({ hasText: 'Taylor' });
    await tableWave.locator('.wave-bubble').click();
    await tableWave.getByRole('button', { name: 'Download files' }).click();
    const tableCsv = await downloaded(page, formats.getByRole('button', { name: /CSV/ }));
    const tableCsvText = tableCsv.bytes.toString();
    assert.ok(tableCsvText.startsWith('\uFEFF'));
    assert.deepEqual(tableCsvText.slice(1).trimEnd().split('\r\n'), [
      'Account,Amount',
      `"Taylor ""TJ"", Inc.",'=1+2`,
      'Parker | Co.,-42'
    ]);
    const tableTsv = await downloaded(page, formats.getByRole('button', { name: /TSV/ }));
    assert.match(tableTsv.name, /\.tsv$/);
    assert.match(tableTsv.bytes.toString(), /^\uFEFFAccount\tAmount\r\n/);
    assert.match(tableTsv.bytes.toString(), /\t'=1\+2\r\n/);
    const excel = await downloaded(page, formats.getByRole('button', { name: /\.xlsx/ }));
    assert.match(excel.name, /\.xlsx$/);
    const excelZip = await JSZip.loadAsync(excel.bytes);
    assert.ok(excelZip.file('[Content_Types].xml'));
    assert.ok(excelZip.file('xl/workbook.xml'));
    const worksheet = await excelZip.file('xl/worksheets/sheet1.xml').async('string');
    const rows = await page.evaluate(xml => {
      const sheet = new DOMParser().parseFromString(xml, 'application/xml');
      return [...sheet.getElementsByTagNameNS('*', 'row')].map(row =>
        [...row.children].map(cell => ({
          type: cell.getAttribute('t') || 'n',
          value: (cell.getElementsByTagNameNS('*', 't')[0] || cell.getElementsByTagNameNS('*', 'v')[0])?.textContent
        }))
      );
    }, worksheet);
    assert.deepEqual(rows.map(row => row.map(cell => cell.value)), [
      ['Account', 'Amount'],
      ['Taylor "TJ", Inc.', '=1+2'],
      ['Parker | Co.', '-42']
    ]);
    assert.equal(rows[1][1].type, 'inlineStr');
    assert.equal(rows[2][1].type, 'n');
    assert.doesNotMatch(worksheet, /<f(?:\s|>)/);
    await formats.getByRole('button', { name: 'Audio (.mp3)' }).click();
    const audio = page.locator('#lakeAudioDialog');
    await audio.getByRole('heading', { name: /Export Lake audio/ }).waitFor();
    assert.equal(await audio.locator('#lakeAudioScope').textContent(), 'Export formats · Wave');
    await audio.getByRole('button', { name: 'Close' }).click();
    await formats.getByRole('button', { name: 'Close' }).click();

    await wave.locator('.wave-bubble').click({ position: { x: 4, y: 4 } });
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
    const tideCsv = await downloaded(page, formats.getByRole('button', { name: /CSV/ }));
    const tideCsvText = tideCsv.bytes.toString();
    assert.ok(tideCsvText.startsWith('\uFEFFTitle,Scope,Sender,Role,Time,Reply incomplete,Text\r\n'));
    assert.match(tideCsvText, /,tide,You,user,09:00,false,Original request\r\n/);
    assert.ok(tideCsvText.includes('"' + table.replaceAll('"', '""') + '"'));
    const tideJson = await downloaded(page, formats.getByRole('button', { name: /JSON/ }));
    const tideData = JSON.parse(tideJson.bytes.toString());
    assert.equal(tideData.scope, 'tide');
    assert.deepEqual(tideData.messages.map(message => message.text), ['Original request', 'PRIVATE SNAPSHOT', table, reply]);
    assert.equal(tideData.messages[1].privateSnapshot, true);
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
    const partialJson = await downloaded(page, formats.getByRole('button', { name: /JSON/ }));
    const partialData = JSON.parse(partialJson.bytes.toString());
    assert.equal(partialData.messages[0].text, partial);
    assert.equal(partialData.messages[0].replyIncomplete, true);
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
