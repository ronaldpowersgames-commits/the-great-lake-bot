const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { chromium } = require(process.env.LAKE_PLAYWRIGHT_PATH || 'playwright');

const origin = new URL(process.env.LAKE_TEST_URL || 'http://localhost:3010');
if (origin.hostname === '127.0.0.1') origin.hostname = 'localhost';

const owner = {
  id: 'bd354c24-2fe4-453a-8c44-dd6c68dc3bf1',
  email: 'browser-session@example.test',
  name: 'Browser session'
};
const userHandle = Buffer.from(owner.id).toString('base64url');

async function stubAccount(page, { passkeys, signedIn = false }) {
  const state = { signedIn, options: [], verifications: [], links: [] };
  await page.route(url => url.origin === origin.origin && url.pathname.startsWith('/account/'), async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/account/config') {
      return route.fulfill({ json: { enabled: true, ...(passkeys ? { passkeys: true } : {}) } });
    }
    if (path === '/account/session') {
      return route.fulfill({ json: { user: state.signedIn ? owner : null } });
    }
    if (path === '/account/sync') {
      return route.fulfill({ json: { version: null, entries: {} } });
    }
    if (path === '/account/logout') {
      state.signedIn = false;
      return route.fulfill({ json: { ok: true } });
    }
    if (path === '/account/link') {
      state.links.push(route.request().postDataJSON());
      return route.fulfill({ json: { ok: true } });
    }
    const match = /^\/account\/passkey\/(register|sign-in)\/(options|verify)$/.exec(path);
    if (!match || !passkeys) return route.fulfill({ status: 404, json: { error: 'Unexpected account route' } });
    const [, flow, step] = match;
    assert.equal(route.request().method(), 'POST');
    if (step === 'options') {
      const challengeId = 'browser-challenge-' + state.options.length;
      const challenge = randomBytes(32).toString('base64url');
      state.options.push({ flow, challengeId, challenge });
      return route.fulfill({ json: { challengeId, options: flow === 'register' ? {
        challenge,
        rp: { id: origin.hostname, name: 'The Great Lake' },
        user: { id: userHandle, name: owner.email, displayName: owner.name },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'required', userVerification: 'required' },
        attestation: 'none',
        timeout: 10000
      } : {
        challenge, rpId: origin.hostname, userVerification: 'required', timeout: 10000
      } } });
    }
    state.verifications.push({ flow, body: route.request().postDataJSON() });
    if (flow === 'sign-in') state.signedIn = true;
    return route.fulfill({ json: { ok: true } });
  });
  return state;
}

async function attachAuthenticator(context, page) {
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: {
    protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true,
    isUserVerified: true, automaticPresenceSimulation: true
  } });
  return { cdp, authenticatorId };
}

async function visitLake(page) {
  const response = await page.goto(origin.origin);
  assert.equal(response?.status(), 200, 'Expected the local test server to serve The Lake');
}

async function openSettings(page) {
  await page.locator('#loginScreen').waitFor({ state: 'hidden' });
  await page.locator('button.header-btn[title="Settings"]').click();
  await page.locator('#depthsPanel.show #depthsSettingsView').waitFor();
}

function verifyPayload(state, index, flow) {
  const { body } = state.verifications[index];
  const { credential } = body;
  const issued = state.options[index];
  assert.equal(issued.flow, flow);
  assert.equal(state.verifications[index].flow, flow);
  assert.equal(body.challengeId, issued.challengeId);
  assert.equal(credential.type, 'public-key');
  assert.equal(credential.id, credential.rawId);
  assert.match(credential.id, /^[\w-]+$/);
  const client = JSON.parse(Buffer.from(credential.response.clientDataJSON, 'base64url').toString('utf8'));
  assert.equal(client.type, flow === 'register' ? 'webauthn.create' : 'webauthn.get');
  assert.equal(client.challenge, issued.challenge);
  assert.equal(client.origin, origin.origin);
  return credential;
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const native = await browser.newContext();
    const page = await native.newPage();
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const state = await stubAccount(page, { passkeys: true, signedIn: true });
    const { cdp, authenticatorId } = await attachAuthenticator(native, page);
    await visitLake(page);
    await openSettings(page);
    const registrationDone = page.waitForResponse(response =>
      new URL(response.url()).pathname === '/account/passkey/register/verify' && response.ok()
    );
    await page.locator('#lakeRegisterPasskey').click();
    await registrationDone;
    const registration = verifyPayload(state, 0, 'register');
    assert.ok(Buffer.from(registration.response.attestationObject, 'base64url').length > 0);
    const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId });
    assert.deepEqual(credentials.map(credential =>
      Buffer.from(credential.credentialId, 'base64').toString('base64url')), [registration.id]);

    await page.locator('#lakeLogout').click();
    await page.locator('#loginEmail').waitFor();
    await page.locator('#loginRemember').check();
    await page.locator('#lakeSignInPasskey').click();
    await page.locator('#loginScreen').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#dockUserName').textContent(), owner.name);

    const assertion = verifyPayload(state, 1, 'sign-in');
    assert.equal(state.verifications[1].body.remember, true);
    assert.equal(assertion.id, registration.id);
    assert.ok(Buffer.from(assertion.response.authenticatorData, 'base64url').length >= 37);
    assert.ok(Buffer.from(assertion.response.signature, 'base64url').length > 0);
    const stored = await page.evaluate(() => JSON.stringify({
      local: { ...localStorage }, session: { ...sessionStorage }
    }));
    for (const value of [
      registration.id, registration.response.clientDataJSON, registration.response.attestationObject,
      assertion.response.clientDataJSON, assertion.response.signature, ...state.options.map(item => item.challengeId)
    ]) {
      assert.ok(!stored.includes(value), 'Credential payloads and challenge IDs stay out of browser storage');
    }
    assert.deepEqual(errors, []);
    await native.close();

    const fallback = await browser.newContext();
    const fallbackPage = await fallback.newPage();
    fallbackPage.setDefaultTimeout(12000);
    const fallbackState = await stubAccount(fallbackPage, { passkeys: false });
    await visitLake(fallbackPage);
    await fallbackPage.locator('#loginEmail').waitFor();
    await fallbackPage.locator('#sendLakeLink').waitFor();
    assert.equal(await fallbackPage.locator('#lakeSignInPasskey').isVisible(), false);
    fallbackState.signedIn = true;
    await fallbackPage.reload();
    await openSettings(fallbackPage);
    assert.equal(await fallbackPage.locator('#lakeRegisterPasskey').isVisible(), false);
    assert.deepEqual(fallbackState.options, []);
    assert.deepEqual(fallbackState.verifications, []);
    await fallback.close();

    const canceled = await browser.newContext();
    const canceledPage = await canceled.newPage();
    canceledPage.setDefaultTimeout(12000);
    await canceledPage.addInitScript(() => {
      navigator.credentials.get = async () => {
        window.passkeyCanceled = true;
        throw new DOMException('Credential request canceled.', 'NotAllowedError');
      };
    });
    await attachAuthenticator(canceled, canceledPage);
    const canceledState = await stubAccount(canceledPage, { passkeys: true });
    await visitLake(canceledPage);
    await canceledPage.locator('#lakeSignInPasskey').click();
    await canceledPage.waitForFunction(() => window.passkeyCanceled &&
      !document.getElementById('lakeSignInPasskey').disabled);
    assert.match(await canceledPage.locator('#loginStatus').textContent(), /Passkey sign-in was canceled/);
    assert.deepEqual(canceledState.options.map(item => item.flow), ['sign-in']);
    assert.deepEqual(canceledState.verifications, []);
    assert.equal(canceledState.signedIn, false);
    await canceledPage.locator('#loginEmail').fill(owner.email);
    const requestedLink = canceledPage.waitForResponse(response =>
      new URL(response.url()).pathname === '/account/link' && response.ok()
    );
    await canceledPage.locator('#sendLakeLink').click();
    await requestedLink;
    assert.equal(canceledState.links[0].email, owner.email);
    await canceled.close();
    console.log('Passkeys passed: Chrome virtual registration and sign-in, remember setting, credential storage, feature flag, cancellation, and email fallback.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
