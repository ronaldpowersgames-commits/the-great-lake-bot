const express = require('express');
const rateLimit = require('express-rate-limit');
const { ConnectionError } = require('../confluence/providers');
const { createVault } = require('../confluence/vault');
const { normalizeSources, groundProposals, createExtractor } = require('./extract');
const { addTask, editTask, createTaskStore, clean, failure } = require('./tasks');

const ownerId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const proposalContext = (owner) => JSON.stringify(['action_center', 'proposal_v1', owner]);

function createActionCenterRouter({
  authenticate, env = process.env, fetchImpl = fetch, vault = createVault(env, fetchImpl),
  extract = createExtractor(env.OPENAI_API_KEY || null), now = () => new Date()
} = {}) {
  if (typeof authenticate !== 'function') throw new TypeError('Action Center needs verified account authentication');
  const router = express.Router();
  const store = createTaskStore(vault);
  const running = new Set();
  const proposalLimit = rateLimit({
    windowMs: 60_000, limit: 6, keyGenerator: req => req.lakeAccount.id,
    standardHeaders: true, legacyHeaders: false, message: { error: 'action_analysis_limited' }
  });

  const run = (handler) => (req, res) => Promise.resolve().then(() => handler(req, res)).catch(error => {
    if (error instanceof ConnectionError) return res.status(error.status).json({ error: error.code });
    // Avoid leaking upstream errors, keys, request bodies or selected evidence.
    res.status(503).json({ error: 'action_center_unavailable' });
  });

  router.use((_req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    next();
  });
  router.use(authenticate, (req, res, next) => {
    if (!ownerId.test(req.lakeAccount?.id || '')) return res.status(401).json({ error: 'lake_sign_in_required' });
    if (!vault.enabled) return res.status(503).json({ error: 'action_storage_not_configured' });
    if (['POST', 'PATCH'].includes(req.method)) {
      const origin = req.get('Origin');
      if (req.get('Sec-Fetch-Site') === 'cross-site' || (origin && env.APP_ORIGIN && origin !== env.APP_ORIGIN) ||
          !req.is('application/json') || req.get('X-Lake-Action-Center') !== '1') {
        return res.status(403).json({ error: 'invalid_action_request' });
      }
      if (req.get('X-Lake-Owner') !== req.lakeAccount.id) {
        return res.status(409).json({ error: 'action_account_changed' });
      }
    }
    next();
  });

  router.get('/', run(async (req, res) => {
    const { state } = await store.read(req.lakeAccount.id);
    res.json({ accountId: req.lakeAccount.id, schemaVersion: state.schemaVersion, tasks: state.tasks,
      enabled: { analysis: Boolean(extract) } });
  }));

  router.get('/export', run(async (req, res) => {
    const { state } = await store.read(req.lakeAccount.id);
    res.attachment('lake-action-center.json').json({ ...state, exportedAt: now().toISOString() });
  }));

  router.post('/propose', proposalLimit, run(async (req, res) => {
    if (!extract) failure('action_analysis_not_configured', 503);
    if (req.body?.consent !== true) failure('action_analysis_consent_required', 403);
    const sources = normalizeSources(req.body.sources);
    const owner = req.lakeAccount.id;
    if (running.has(owner)) failure('action_analysis_running', 409);
    running.add(owner);
    try {
      const accountName = clean(req.lakeAccount.displayName || req.lakeAccount.name, 120);
      let raw;
      try { raw = await extract(sources, accountName); }
      catch (error) {
        if (error instanceof ConnectionError) throw error;
        failure('action_analysis_unavailable', 502);
      }
      const expiresAt = now().getTime() + 30 * 60_000;
      const proposals = groundProposals(raw, sources).map(proposal => ({
        ...proposal, token: vault.seal({ proposal, expiresAt }, proposalContext(owner))
      }));
      res.json({ proposals });
    } finally { running.delete(owner); }
  }));

  router.post('/tasks', run(async (req, res) => {
    const input = req.body;
    if (!input || typeof input !== 'object' || Array.isArray(input)) failure('invalid_task');
    const owner = req.lakeAccount.id;
    let proposal;
    if (input.token !== undefined) {
      if (typeof input.token !== 'string' || input.token.length > 20000) failure('invalid_action_proposal');
      let payload;
      try { payload = vault.open(input.token, proposalContext(owner)); }
      catch { failure('invalid_action_proposal'); }
      if (payload?.expiresAt <= now().getTime() || !Array.isArray(payload?.proposal?.evidence)) {
        failure('action_proposal_expired', 409);
      }
      proposal = payload.proposal;
    }
    const { task, merged } = await store.update(owner, (state) =>
      addTask(state, proposal || input, proposal?.evidence || [], now().toISOString()));
    res.status(merged ? 200 : 201).json({ task, merged });
  }));

  router.patch('/tasks/:id', run(async (req, res) => {
    const { task } = await store.update(req.lakeAccount.id, (state) => ({
      task: editTask(state, { ...req.body, id: req.params.id }, now().toISOString())
    }));
    res.json({ task });
  }));

  router.post('/updates', run(async (req, res) => {
    const changes = req.body?.changes;
    if (!Array.isArray(changes) || !changes.length || changes.length > 50 ||
        new Set(changes.map(change => change?.id)).size !== changes.length) failure('invalid_task_update');
    const { tasks } = await store.update(req.lakeAccount.id, (state) => ({
      tasks: changes.map(change => editTask(state, change, now().toISOString()))
    }));
    res.json({ tasks });
  }));

  return router;
}

module.exports = { createActionCenterRouter };
