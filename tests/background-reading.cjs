const assert = require('node:assert/strict');
const { chromium } = require(process.env.LAKE_PLAYWRIGHT_PATH || 'playwright');

const samples = Buffer.alloc(48000 * 5);
for (let index = 0; index < samples.length / 2; index++) {
  samples.writeInt16LE(Math.round(Math.sin(index * Math.PI / 48) * 100), index * 2);
}

(async () => {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    const context = await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    await context.addInitScript(() => {
      localStorage.setItem('lakeUser', JSON.stringify({name:'Reader Test',email:'reader@example.test'}));
      const synthesis = new EventTarget();
      synthesis.getVoices = () => [];
      synthesis.speak = () => {};
      synthesis.cancel = () => {};
      Object.defineProperty(window,'speechSynthesis',{value:synthesis});
      window.testMediaActions = {};
      Object.defineProperty(navigator,'mediaSession',{value:{
        setActionHandler(action, callback) {window.testMediaActions[action] = callback;},
        setPositionState(position) {window.testMediaPosition = position;}
      }});
      Object.defineProperty(navigator,'audioSession',{value:{type:'auto'}});
    });

    const requests = [];
    let rejectAudio = true;
    await context.route('**/account/config', route => route.fulfill({json:{enabled:false}}));
    await context.route('**/audio', route => {
      requests.push(route.request().postDataJSON());
      return rejectAudio ? route.fulfill({status:503,json:{error:'Voice service unavailable for this test.'}}) :
        route.fulfill({contentType:'application/octet-stream',body:samples});
    });

    const page = await context.newPage();
    const app = process.env.LAKE_TEST_URL || 'http://localhost:3931';
    await page.goto(app);
    const spoken = 'Already spoken. '; const remaining = 'This part remains.';
    const message = spoken + remaining + '\n\n' + 'The remainder continues across more than one part. '.repeat(112);
    const prepare = page.getByRole('button',{name:'Background audio',exact:true});
    const dialog = page.locator('#lakeAudioDialog');
    const start = dialog.getByRole('button',{name:'Play in background',exact:true});
    await page.evaluate(({message,offset}) => {
      speakText(message);
      currentUtterance.onboundary({charIndex:offset});
    },{message,offset:spoken.length});
    await prepare.click();
    await dialog.getByText('Voice service unavailable for this test.').waitFor();
    assert.equal(await page.evaluate(() => speechState.paused && speechState.offset > 0),true,
      'Provider failure should leave the device reader paused at its place');
    await dialog.getByRole('button',{name:'Close',exact:true}).click();
    rejectAudio = false;
    await prepare.click();
    await start.waitFor();
    assert.ok(requests.length >= 3);
    assert.ok(requests.slice(1).every(request=>request.format==='pcm'));
    assert.ok(requests[1].text.startsWith(remaining));

    await page.evaluate(() => {
      document.getElementById('lakeExportPlayer').play = () => Promise.reject(new DOMException('Play blocked','NotAllowedError'));
    });
    await start.click();
    await dialog.getByText('Press Play to start audio before switching to Background.').waitFor();
    assert.equal(await page.evaluate(() => navigator.audioSession.type),'auto');
    await page.evaluate(() => {delete document.getElementById('lakeExportPlayer').play;});
    await start.click();
    await page.locator('#fileAudioRestore').waitFor();
    assert.equal(await dialog.isVisible(),false);
    const otherPage = await context.newPage();
    await otherPage.bringToFront();
    await page.waitForFunction(() => document.getElementById('lakeExportPlayer').currentTime > .4);
    assert.deepEqual(await page.evaluate(() => ({state:navigator.mediaSession.playbackState,
      title:navigator.mediaSession.metadata.title, session:navigator.audioSession.type})),
      {state:'playing',title:'The Great Lake',session:'playback'});
    await page.evaluate(() => window.testMediaActions.seekforward({seekOffset:2}));
    assert.ok(await page.evaluate(() => document.getElementById('lakeExportPlayer').currentTime >= 2));
    await page.evaluate(() => window.testMediaActions.pause());
    await page.waitForFunction(() => navigator.mediaSession.playbackState === 'paused');
    await page.evaluate(() => window.testMediaActions.stop());
    assert.equal(await page.evaluate(() => document.getElementById('lakeExportPlayer').currentTime),0);
    await page.bringToFront();
    await page.locator('#fileAudioRestore').click();
    await dialog.getByRole('button',{name:'Close',exact:true}).click();
    await page.waitForFunction(() => navigator.mediaSession.playbackState === 'none');
    assert.equal(await page.evaluate(() => navigator.audioSession.type),'auto');

    const exportText = 'Let’s take a breath. Доброго вечора!';
    await page.evaluate(text => window.LakeAudioExport.open({title:'Export check',text,speed:1}),exportText);
    const voice = dialog.locator('#lakeAudioVoice');
    const locale = dialog.locator('#lakeAudioLocale');
    const character = dialog.locator('#lakeAudioCharacter');
    await locale.selectOption('fr-FR');
    await character.selectOption('masculine');
    await voice.selectOption({label:'Ukrainian woman · AI voice'});
    assert.equal(await locale.isDisabled(),true);
    assert.equal(await character.isDisabled(),true);
    assert.equal(await voice.getAttribute('aria-describedby'),'lakeAudioVoicePresetHint');
    await voice.selectOption('marin');
    assert.equal(await locale.isEnabled(),true);
    assert.equal(await locale.inputValue(),'fr-FR');
    assert.equal(await character.inputValue(),'masculine');
    await voice.selectOption('ukrainian-woman');
    let requestCount = requests.length;
    await dialog.getByRole('button',{name:'Preview voice'}).click();
    await page.locator('#lakeVoicePreviewPlayer').waitFor();
    assert.equal(requests[requestCount].voice,'ukrainian-woman');
    assert.match(requests[requestCount].text,/Take a breath.+Доброго вечора\./);
    requestCount = requests.length;
    await dialog.getByRole('button',{name:'Generate audio'}).click();
    await start.waitFor();
    assert.equal(requests[requestCount].voice,'ukrainian-woman');
    assert.equal(requests[requestCount].text,exportText);
    await dialog.getByRole('button',{name:'Close',exact:true}).click();
    await page.reload();
    await page.waitForFunction(() => document.getElementById('loginScreen').classList.contains('hidden'));
    await page.evaluate(text => speakText(text),exportText);
    requestCount = requests.length;
    await prepare.click();
    await start.waitFor();
    assert.equal(await voice.inputValue(),'ukrainian-woman');
    assert.equal(requests[requestCount].voice,'ukrainian-woman');
    console.log('Background reading and media controls passed, including the saved Ukrainian voice preset and bilingual preview.');
  } finally { await browser.close(); }
})().catch(error => {console.error(error);process.exitCode=1;});
