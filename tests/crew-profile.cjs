const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require(process.env.LAKE_PLAYWRIGHT_PATH || 'playwright');

async function checkCrewAvatars(browser, base) {
  const context = await browser.newContext({ viewport: { width: 1365, height: 900 } });
  try {
    await context.addInitScript(() => {
      if (!localStorage.getItem('lakeUser')) {
        localStorage.setItem('lakeUser', JSON.stringify({ name: 'Avatar Captain', email: 'crew-avatars@example.test' }));
        localStorage.setItem('lake_crew-avatars@example.test_crew', JSON.stringify([
          { name: 'Avatar Captain', isSelf: true },
          { name: 'Crew Member' }
        ]));
      }
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    const limitedRequests = [];
    const origin = new URL(base).origin;
    page.on('pageerror', error => errors.push(error.message));
    page.on('response', response => {
      const url = new URL(response.url());
      if (response.status() === 429 && url.origin === origin) limitedRequests.push(url.pathname);
    });
    await page.route('**/account/config', route => route.fulfill({ json: { enabled: false } }));

    async function loadApp(reload = false) {
      const response = reload ? await page.reload() : await page.goto(base);
      assert.equal(response?.status(), 200, 'Expected the test server to serve The Lake');
      assert.deepEqual(limitedRequests, [], 'The test server rate-limited app assets');
    }

    await loadApp();

    const captain = page.locator('#crewList .crew-item').filter({ hasText: 'Avatar Captain' });
    const member = page.locator('#crewList .crew-item').filter({ hasText: 'Crew Member' });
    const captainAvatar = captain.locator('.crew-avatar');
    const memberAvatar = member.locator('.crew-avatar');
    const cardAvatar = page.locator('#crewCardAvatar');
    const modal = page.locator('#crewModalOverlay.show');
    const preview = page.locator('#crewAvatarPreview');
    const emoji = page.locator('#crewModalEmoji');
    const closeCard = page.getByRole('button', { name: 'Close Crew profile', exact: true });
    async function openCard(row) {
      await row.locator('.crew-name').click();
      assert.deepEqual(errors, [], 'Opening a Crew card threw a page error');
      await page.locator('#crewCardOverlay.show').waitFor();
    }
    const png = (name, base64) => ({ name, mimeType: 'image/png', buffer: Buffer.from(base64, 'base64') });
    const readPhoto = avatar => avatar.locator('img').evaluate(async image => {
      await image.decode();
      return image.getAttribute('src');
    });

    async function assertAvatarText(avatar, expected) {
      assert.equal(await avatar.locator('img').count(), 0);
      assert.equal(await avatar.textContent(), expected);
    }

    async function editMember() {
      await page.getByRole('button', { name: 'Edit Crew member', exact: true }).click();
      await modal.waitFor();
    }

    async function saveMember() {
      await modal.locator('.crew-modal-save').click();
      await modal.waitFor({ state: 'hidden' });
    }

    await captainAvatar.waitFor();
    await page.locator('#profilePicInput').setInputFiles(png('captain.png',
      'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAD0lEQVR4nGNgSLkDQhAKAB+eBQHc+7P8AAAAAElFTkSuQmCC'));
    const accountPhoto = await readPhoto(page.locator('#dockUserAvatar'));
    assert.equal(await readPhoto(captainAvatar), accountPhoto);
    await openCard(captain);
    assert.equal(await readPhoto(cardAvatar), accountPhoto);
    await closeCard.click();

    await openCard(member);
    await assertAvatarText(cardAvatar, 'C');
    await editMember();
    await page.locator('#crewModalPhoto').setInputFiles(png('crew.png',
      'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGO4o+ZwR82BAUIBACW2BQnr39TxAAAAAElFTkSuQmCC'));
    const crewPhoto = await readPhoto(preview);
    assert.match(crewPhoto, /^data:image\/jpeg;base64,/);
    assert.notEqual(crewPhoto, accountPhoto);
    await assertAvatarText(memberAvatar, 'C');
    await saveMember();

    assert.equal(await readPhoto(memberAvatar), crewPhoto);
    await openCard(member);
    assert.equal(await readPhoto(cardAvatar), crewPhoto);
    await closeCard.click();
    await loadApp(true);
    assert.equal(await readPhoto(captainAvatar), accountPhoto);
    assert.equal(await readPhoto(memberAvatar), crewPhoto);

    await openCard(member);
    await editMember();
    assert.equal(await readPhoto(preview), crewPhoto);
    await emoji.fill('🦈');
    await assertAvatarText(preview, '🦈');
    await saveMember();
    await loadApp(true);
    await memberAvatar.waitFor();
    await assertAvatarText(memberAvatar, '🦈');
    await openCard(member);
    await assertAvatarText(cardAvatar, '🦈');

    await editMember();
    assert.equal(await emoji.inputValue(), '🦈');
    await emoji.clear();
    assert.equal(await readPhoto(preview), crewPhoto);
    await page.locator('#crewModalRemovePhoto').click();
    await assertAvatarText(preview, 'C');
    await saveMember();
    await loadApp(true);
    await memberAvatar.waitFor();
    await assertAvatarText(memberAvatar, 'C');
    await openCard(member);
    await assertAvatarText(cardAvatar, 'C');
    assert.deepEqual(errors, []);
    console.log('Crew avatars passed: account photo, staged JPEG, persistent photo and emoji, and removal to initial.');
  } finally {
    await context.close();
  }
}

(async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {
    const base=process.env.LAKE_TEST_URL || 'http://localhost:3013';
    const context=await browser.newContext({viewport:{width:1365,height:900}});
    await context.addInitScript(()=>{
      localStorage.setItem('lakeUser',JSON.stringify({name:'Ron',email:'profile@example.test'}));
      const observation=index=>({sessionId:'call-'+index,date:'2026-10-19T12:00:00Z',note:'Tentative observation '+index+': asks for a clear owner and next step.',sources:['2026-10-19_'+('long-filename-'.repeat(20))+index+'.txt'],meetingDates:[{date:'2026-10-19',status:'filename-candidate'}],evidence:'[00:01] Sally: Who owns this?\n[00:02] Ron: I will follow up.',reviewed:true});
      const observations=Array.from({length:30},(_,index)=>observation(index));observations.push(observation(0));
      localStorage.setItem('lake_profile@example.test_crew',JSON.stringify([{name:'Sally',nickname:'Sally, Sal',role:'CRM Lead',context:'<img src=x onerror=alert(1)>\n'+('Long saved note. Confirm before linking.\n\n'.repeat(400)),observations},{name:'Ron',isSelf:true}]));
    });
    const page=await context.newPage();const errors=[];const prompts=[];page.on('pageerror',error=>errors.push(error.message));
    const response=await page.goto(base);
    assert.equal(response?.status(),200,'Expected the test server to serve The Lake');
    await page.waitForFunction(()=>crewMembers.length===2);
    await page.evaluate(()=>{window.originalMember=JSON.stringify(crewMembers[0]);sendPrompt=prompt=>window.profilePrompt=prompt;});
    for(const viewport of [{width:1365,height:900},{width:390,height:844},{width:320,height:568}]) {
      await page.setViewportSize(viewport);await page.evaluate(()=>openCrewProfile(0));
      const card=page.getByRole('dialog',{name:'Sally',exact:true});const body=page.locator('#crewCardBody');
      await card.evaluate(async element=>{await Promise.all(element.getAnimations().map(animation=>animation.finished));});
      assert.equal(await page.locator('#crewCardContext').textContent(),await page.evaluate(()=>crewMembers[0].context));assert.equal(await body.locator('img').count(),0);
      assert.match(await body.innerText(),/Meeting Evidence · 30/);
      const before=await page.locator('.crew-card-actions').boundingBox();
      const bounds=await card.boundingBox();assert.ok(bounds.y>=0 && bounds.y+bounds.height<=viewport.height);assert.ok(bounds.x>=0 && bounds.x+bounds.width<=viewport.width);
      await page.getByText('Show complete notes',{exact:true}).click();await body.evaluate(element=>element.scrollTop=element.scrollHeight);
      assert.ok(await body.evaluate(element=>element.scrollTop>0));const after=await page.locator('.crew-card-actions').boundingBox();assert.ok(Math.abs(before.y-after.y)<2,'Actions remain fixed while notes scroll');
      await body.evaluate(element=>element.scrollTop=0);await page.getByText('Show complete notes',{exact:true}).click();
      await page.locator('.crew-evidence-item summary').first().click();
      await page.screenshot({path:path.join(process.env.TEMP,`lake-crew-profile-${viewport.width}.png`),animations:'disabled'});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await page.getByRole('button',{name:'Close Crew profile',exact:true}).focus();await page.keyboard.press('Tab');assert.equal(await body.evaluate(element=>element===document.activeElement),true);
      await page.keyboard.press('Escape');assert.equal(await page.locator('#crewCardOverlay').evaluate(element=>element.classList.contains('show')),false);
    }
    await page.evaluate(()=>openCrewProfile(0));await page.getByRole('button',{name:'Ask The Lake',exact:false}).click();prompts.push(await page.evaluate(()=>window.profilePrompt));assert.match(prompts[0],/supported communication patterns/);assert.ok(prompts[0].length<1500);
    assert.equal(await page.evaluate(()=>JSON.stringify(crewMembers[0])===window.originalMember),true,'Profile rendering never rewrites saved notes');
    await page.evaluate(()=>openCrewProfile(0));await page.getByRole('button',{name:'Edit Crew member',exact:true}).click();await page.waitForSelector('#crewModalOverlay.show');assert.equal(await page.locator('#crewModalContext').inputValue(),await page.evaluate(()=>crewMembers[0].context));
    assert.deepEqual(errors,[]);console.log('Crew profile passed: bounded desktop/mobile dialog, fixed actions, scrollable full notes, grouped evidence, safe text, keyboard close/focus and concise suggestion prompts.');
    await context.close();
    await checkCrewAvatars(browser, base);
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
