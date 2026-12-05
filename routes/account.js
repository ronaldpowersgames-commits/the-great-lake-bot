// Lake account tokens stay in HttpOnly cookies.
const express = require('express');
const rateLimit = require('express-rate-limit');
const { randomBytes, createHash } = require('node:crypto');
const { createLakeSyncRouter } = require('./lake-sync');

const taskEntry = value => value === 'tasks' || value === 'new-task' ? value : undefined;

function createAccountRouter({ url = process.env.SUPABASE_URL, key = process.env.SUPABASE_PUBLISHABLE_KEY,
  appOrigin = process.env.APP_ORIGIN, secure = process.env.NODE_ENV === 'production',
  passkeysEnabled = process.env.LAKE_PASSKEYS_ENABLED === '1', fetchImpl = fetch, syncVault } = {}) {
  const router = express.Router();
  const enabled = Boolean(url && key);
  const prefix = secure ? '__Host-lake-' : 'lake-';
  const names = { access: prefix + 'access', refresh: prefix + 'refresh', remember: prefix + 'remember' };
  const pendingName = prefix + 'pending';
  // Lax is required when following a link from the external mail/provider site.
  const pendingOptions = { httpOnly: true, secure, sameSite: 'lax', path: '/' };
  const origin = appOrigin || (!secure ? 'http://localhost:3000' : null);
  const lifetime = 30 * 86400 * 1000;
  const cookieOptions = { httpOnly: true, secure, sameSite: 'strict', path: '/' };
  const passkeyCookies = { registration:prefix + 'passkey-register', authentication:prefix + 'passkey-sign-in' };
  const passkeyLifetime = 5 * 60 * 1000;
  let passkeyHost;
  if (enabled && passkeysEnabled && appOrigin) {
    try {
      const configured = new URL(appOrigin);
      const loopback = ['localhost','127.0.0.1','[::1]'].includes(configured.hostname);
      if (configured.origin === appOrigin && (configured.protocol === 'https:' ||
          (!secure && configured.protocol === 'http:' && loopback))) passkeyHost = configured.hostname;
    } catch { /* Ignore invalid passkey origins. */ }
  }
  function cookies(req) {
    const result = {};
    for (const item of (req.headers.cookie || '').split(';')) {
      const index = item.indexOf('=');
      if (index < 0) continue;
      try { result[item.slice(0, index).trim()] = decodeURIComponent(item.slice(index + 1)); } catch {}
    }
    return result;
  }
  function clear(res) { Object.values(names).forEach(name => res.clearCookie(name, cookieOptions)); res.clearCookie(pendingName, pendingOptions); }
  function clearPasskeyProof(res) {
    Object.values(passkeyCookies).forEach(name => res.clearCookie(name, cookieOptions));
  }
  function clearConnectorProof(res) {
    for (const provider of ['gmail', 'slack', 'teams', 'instagram', 'facebook']) {
      res.clearCookie((secure ? '__Host-' : '') + 'confluence-' + provider, pendingOptions);
    }
  }
  function save(res, session, remember) {
    if (!session.access_token || !session.refresh_token) throw new Error('Invalid session');
    const options = remember ? { ...cookieOptions, maxAge: lifetime } : cookieOptions;
    res.cookie(names.access, session.access_token, options);
    res.cookie(names.refresh, session.refresh_token, options);
    res.cookie(names.remember, remember ? '1' : '0', options);
  }
  function publicUser(user) {
    if (!user?.id || !user.email || !user.email_confirmed_at) throw new Error('Unverified account');
    return { id: user.id, email: user.email, name: String(user.user_metadata?.name || user.email.split('@')[0]).slice(0, 100), authMode: 'cloud', guest: false };
  }
  async function request(endpoint, body, token) {
    const response = await fetchImpl(url.replace(/\/$/, '') + '/auth/v1/' + endpoint, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { apikey: key, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(15000),
    });
    const data = response.status === 204 ? {} : await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error('Account request failed');
      error.status = response.status;
      const providerCode = data.error_code || data.code;
      error.providerCode = typeof providerCode === 'string' && /^[a-z0-9_]{1,100}$/i.test(providerCode) ? providerCode : 'unspecified';
      throw error;
    }
    return data;
  }
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  router.get('/config', (_req, res) => res.json({ enabled, ...(passkeyHost ? { passkeys:true } : {}) }));
  router.use((req, res, next) => {
    if (!enabled) return res.status(503).json({ error: 'Email sign-in is not configured yet. You can still use this device locally.' });
    if (req.method !== 'GET') {
      // Reject cross-origin cookie operations, including login CSRF. Never trust Host headers.
      const expected = origin;
      if (!expected || req.headers.origin !== expected || !req.is('application/json')) {
        return res.status(403).json({ error: 'Open The Lake directly and try again.' });
      }
    }
    next();
  });
  const emailRateLimit = 'Too many sign-in emails were requested. Wait before requesting one fresh link.';
  const limiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false,
    message: req => ({ error:req.path === '/link' ? emailRateLimit : 'Too many sign-in attempts. Please wait before trying again.' }) });
  router.post('/link', limiter, async (req, res) => {
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const name = typeof req.body.name === 'string' ? req.body.name.trim().slice(0, 100) : '';
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    try {
      await request('otp?redirect_to=' + encodeURIComponent(origin + '/account/callback'), {
        email, create_user: true, data: { name }, code_challenge: challenge, code_challenge_method: 's256'
      });
      const launch = req.body.surface === 'launch';
      const packageId = launch && typeof req.body.packageId === 'string' && /^[0-9a-f-]{36}$/i.test(req.body.packageId)
        ? req.body.packageId : undefined;
      const evidenceId = launch && typeof req.body.evidenceId === 'string' && /^[0-9a-f-]{36}$/i.test(req.body.evidenceId)
        ? req.body.evidenceId : undefined;
      const open = launch ? taskEntry(req.body.open) : undefined;
      res.cookie(pendingName, JSON.stringify({
        verifier, remember: req.body.remember === true, created: Date.now(), launch, packageId, evidenceId, open
      }), { ...pendingOptions, maxAge: 60 * 60 * 1000 });
      res.json({ ok: true });
    } catch (error) {
      console.info('Account email delivery failed:', error.status || 'network', error.providerCode || 'unavailable');
      const limited = error.status === 429 || ['over_email_send_rate_limit', 'over_request_rate_limit'].includes(error.providerCode);
      const unauthorized = ['email_address_not_authorized', 'email_address_not_allowed'].includes(error.providerCode);
      const message = limited
        ? emailRateLimit
        : unauthorized
          ? 'We couldn’t send a sign-in link to that address. Check the address or open a saved local profile.'
          : 'We couldn’t send your sign-in email. Please try again later.';
      res.status(limited ? 429 : 502).json({ error: message, code: error.providerCode || 'delivery_unavailable' });
    }
  });
  router.get('/callback', limiter, async (req, res) => {
    res.set('Referrer-Policy', 'no-referrer');
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    let pending;
    try { pending = JSON.parse(cookies(req)[pendingName] || 'null'); } catch {}
    const launch = pending?.launch === true;
    const packageHash = launch && typeof pending.packageId === 'string' && /^[0-9a-f-]{36}$/i.test(pending.packageId)
      ? '#lake-package=' + pending.packageId : '';
    const evidenceHash = launch && typeof pending.evidenceId === 'string' && /^[0-9a-f-]{36}$/i.test(pending.evidenceId)
      ? '#lake-evidence=' + pending.evidenceId : '';
    const open = launch ? taskEntry(pending.open) : undefined;
    const destination = status => (launch ? '/?account=' : '/connections.html?status=') + status +
      (packageHash || evidenceHash || (open && status === 'signed-in' ? '&open=' + open : ''));
    const age = Date.now() - pending?.created;
    const validProof = /^[A-Za-z0-9_-]{43}$/.test(pending?.verifier || '') && Number.isFinite(age) && age >= 0 && age <= 60 * 60 * 1000;
    if (!validProof) {
      console.info('Account callback: missing or expired browser proof.');
      res.clearCookie(pendingName, pendingOptions);
      return res.redirect(303, destination('sign-in-browser-required'));
    }
    if (req.query.error || !code || code.length > 1024) {
      console.info('Account callback: missing code or provider rejected the link.');
      return res.redirect(303, destination('sign-in-failed'));
    }
    try {
      const session = await request('token?grant_type=pkce', { auth_code: code, code_verifier: pending.verifier });
      publicUser(session.user);
      clearConnectorProof(res);
      save(res, session, pending.remember === true);
      res.clearCookie(pendingName, pendingOptions);
      if (passkeyHost) clearPasskeyProof(res);
      console.info('Account callback: verified session created.');
      return res.redirect(303, destination('signed-in'));
    } catch (error) {
      // Categories only: never log callback codes, tokens, emails or response bodies.
      console.info('Account callback failed:', error.status || 'local-validation', error.providerCode || error.message);
      return res.redirect(303, destination('sign-in-failed'));
    }
  });
  router.post('/code', limiter, async (req, res) => {
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const name = typeof req.body.name === 'string' ? req.body.name.trim().slice(0, 100) : '';
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    try {
      await request('otp', { email, create_user: true, data: { name } });
      res.json({ ok: true });
    } catch (error) {
      res.status(error.status === 429 ? 429 : 502).json({ error: 'Could not send a code. Please wait and try again. Email delivery must be configured for this address.' });
    }
  });
  router.post('/verify', limiter, async (req, res) => {
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const code = typeof req.body.code === 'string' ? req.body.code.trim() : '';
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^\d{6,10}$/.test(code)) return res.status(400).json({ error: 'Enter your email and the code from your inbox.' });
    try {
      const session = await request('verify', { email, token: code, type: 'email' });
      const user = publicUser(session.user);
      clearConnectorProof(res);
      save(res, session, req.body.remember === true);
      if (passkeyHost) clearPasskeyProof(res);
      res.json({ user });
    } catch (error) {
      res.status(error.status === 429 ? 429 : error.status >= 500 || !error.status ? 502 : 401)
        .json({ error: 'Could not verify that code. Check it or request a new one.' });
    }
  });
  async function loadVerifiedSession(req, res) {
    const stored = cookies(req);
    if (!stored[names.access] && !stored[names.refresh]) return null;
    try {
      if (stored[names.access]) {
        try {
          const user = publicUser(await request('user', undefined, stored[names.access]));
          return { user, accessToken:stored[names.access] };
        }
        catch (error) { if (![401, 403].includes(error.status)) throw error; }
      }
      if (!stored[names.refresh]) { clear(res); clearConnectorProof(res); return null; }
      const session = await request('token?grant_type=refresh_token', { refresh_token: stored[names.refresh] });
      const user = publicUser(session.user);
      save(res, session, stored[names.remember] === '1');
      return { user, accessToken:session.access_token };
    } catch (error) {
      if ([400, 401, 403].includes(error.status)) { clear(res); clearConnectorProof(res); return null; }
      throw error;
    }
  }
  async function loadSession(req, res) {
    return (await loadVerifiedSession(req, res))?.user ?? null;
  }

  const passkeyRateLimit = 'Too many passkey attempts. Wait before trying again or sign in by email.';
  const passkeyLimit = rateLimit({ windowMs:15 * 60 * 1000, max:30, standardHeaders:true, legacyHeaders:false,
    message:{ error:passkeyRateLimit } });
  const challengeIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  router.use('/passkey', (_req, res, next) => {
    if (!passkeyHost) return res.status(404).json({ error:'Passkeys are unavailable. You can sign in by email.' });
    next();
  });

  function passkeyError(res, error, registration) {
    if (error.status === 429) return res.status(429).json({ error:passkeyRateLimit });
    if (error.providerCode === 'passkey_disabled' || error.status === 404 || !error.status || error.status >= 500) {
      return res.status(503).json({ error:'Passkeys are unavailable right now. You can sign in by email.' });
    }
    if (registration && error.providerCode === 'webauthn_credential_exists') {
      return res.status(409).json({ error:'This passkey is already registered.' });
    }
    if (registration && error.providerCode === 'too_many_passkeys') {
      return res.status(409).json({ error:'This account has reached its passkey limit.' });
    }
    return res.status(registration ? 400 : 401).json({ error:registration
      ? 'Could not add this passkey. Try again from your Lake account.'
      : 'Could not verify this passkey. Try again or sign in by email.' });
  }

  for (const [path, kind] of [['register','registration'], ['sign-in','authentication']]) {
    const registration = kind === 'registration';
    const cookie = passkeyCookies[kind];
    const endpoint = 'passkeys/' + kind;
    router.post('/passkey/' + path + '/options', passkeyLimit, async (req, res) => {
      try {
        const session = registration ? await loadVerifiedSession(req, res) : null;
        if (registration && !session) return res.status(401).json({ error:'Sign in to the Lake before adding a passkey.' });
        const { challenge_id:challengeId, options, expires_at:expiresAt } = await request(endpoint + '/options', {}, session?.accessToken);
        const rpId = registration ? options?.rp?.id : options?.rpId;
        const now = Date.now();
        const expires = Math.min(expiresAt * 1000, now + passkeyLifetime);
        if (typeof challengeId !== 'string' || !challengeIdPattern.test(challengeId) ||
            typeof options?.challenge !== 'string' || !options.challenge ||
            (rpId !== undefined && (typeof rpId !== 'string' ||
              (passkeyHost !== rpId && !passkeyHost.endsWith('.' + rpId)))) ||
            !Number.isSafeInteger(expiresAt) || expires <= now) throw new Error('Invalid passkey options');
        res.cookie(cookie, JSON.stringify({ challengeId, expires, owner:session?.user.id }),
          { ...cookieOptions, maxAge:expires - now });
        res.json({ challengeId, options });
      } catch (error) { passkeyError(res, error, registration); }
    });
    router.post('/passkey/' + path + '/verify', passkeyLimit, async (req, res) => {
      const { challengeId, credential } = req.body || {};
      const response = credential?.response;
      const fields = registration ? ['clientDataJSON','attestationObject'] : ['clientDataJSON','authenticatorData','signature'];
      const nonemptyString = value => typeof value === 'string' && value.length > 0;
      if (typeof challengeId !== 'string' || !challengeIdPattern.test(challengeId) ||
          credential?.type !== 'public-key' || !nonemptyString(credential.id) || !nonemptyString(credential.rawId) ||
          !fields.every(field => nonemptyString(response?.[field])) ||
          Buffer.byteLength(JSON.stringify(req.body)) > 64 * 1024) {
        return res.status(400).json({ error:'Invalid passkey response. Start again.' });
      }
      let proof;
      try { proof = JSON.parse(cookies(req)[cookie] || 'null'); } catch {}
      const now = Date.now();
      if (proof?.challengeId !== challengeId || !Number.isSafeInteger(proof.expires) ||
          proof.expires <= now || proof.expires > now + passkeyLifetime) {
        return res.status(400).json({ error:'This passkey request expired or began in a different browser. Start again here.' });
      }
      try {
        const session = registration ? await loadVerifiedSession(req, res) : null;
        if (registration && (!session || session.user.id !== proof.owner)) {
          return res.status(401).json({ error:'Sign in to the Lake before adding a passkey.' });
        }
        res.clearCookie(cookie, cookieOptions);
        const result = await request(endpoint + '/verify', { challenge_id:challengeId, credential }, session?.accessToken);
        if (registration) {
          if (!nonemptyString(result?.id)) throw new Error('Invalid passkey registration');
        } else {
          publicUser(result.user);
          save(res, result, req.body.remember === true);
          clearConnectorProof(res);
          res.clearCookie(pendingName, pendingOptions);
          res.clearCookie(passkeyCookies.registration, cookieOptions);
        }
        res.json({ ok:true });
      } catch (error) { passkeyError(res, error, registration); }
    });
  }

  router.useSession = async (req, res, next) => {
    try {
      req.lakeAccount = enabled ? await loadSession(req, res) : null;
      next();
    } catch {
      res.status(503).json({ error: 'account_session_unavailable' });
    }
  };
  router.get('/session', async (req, res) => {
    try { res.json({ user: await loadSession(req, res) }); }
    catch {
      res.status(503).json({ error: 'Cannot check your account right now. Try again or use local-only mode.' });
    }
  });
  const syncLimit = rateLimit({ windowMs: 15 * 60 * 1000, max: 240, standardHeaders: true, legacyHeaders: false,
    message: { error: 'Sync is temporarily limited. Your local changes will retry automatically.' } });
  router.use('/sync', syncLimit, router.useSession, createLakeSyncRouter(syncVault));
  router.post('/logout', async (req, res) => {
    const stored = cookies(req);
    try { if (stored[names.access]) await request('logout?scope=local', {}, stored[names.access]); }
    catch { /* Local credentials must be removed even during a provider outage. */ }
    clear(res);
    if (passkeyHost) clearPasskeyProof(res);
    clearConnectorProof(res);
    res.json({ ok: true });
  });
  return router;
}
module.exports = { createAccountRouter };
