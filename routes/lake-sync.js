const express = require('express');
const { createVault } = require('../confluence/vault');

const bucket = 'lake-sync';
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const digest = /^[a-f0-9]{64}$/;
const key = /^(?:tide:[a-z0-9_-]{1,180}|value:[a-z0-9]{1,80}|folders|portable)$/i;
const maxEntries = 10000;
const batchSize = 8;
// 256 KiB of binary data per part, encoded as base64 for the JSON transport.
const maxPartLength = 349528;
const crewMemoryEntry = 'value:crewMemoryV1';
const changedAccount = 'The account Lake changed. Sync will retry.';

function validEntries(entries) {
  if (!entries || typeof entries !== 'object' || Array.isArray(entries)) return false;
  const items = Object.entries(entries);
  return items.length <= maxEntries && items.every(([name, ref]) => key.test(name) &&
    (ref === null || ref && digest.test(ref.hash) && Array.isArray(ref.parts) &&
      ref.parts.length >= 1 && ref.parts.length <= 1024 && ref.parts.every(id => typeof id === 'string' && uuid.test(id))));
}

const partIds = entries => new Set(Object.values(entries).flatMap(ref => ref?.parts || []));

function createLakeSyncRouter(vault = createVault()) {
  const router = express.Router();
  const handle = (step, operation) => async (req, res) => {
    const owner = req.lakeAccount?.id;
    if (!owner || !uuid.test(owner) || req.get('X-Lake-Account') !== owner) {
      return res.status(401).json({ error: 'Sign in to sync your Lake.' });
    }
    if (!vault.enabled) return res.status(503).json({ error: 'Lake sync storage is unavailable.' });
    try { await operation(req, res, owner); }
    catch (error) {
      if (error?.status === 409) return res.status(409).json({ error: changedAccount });
      console.warn('Lake sync storage failure', {
        step, reason: error?.storageFailure || 'unexpected', upstreamStatus: error?.upstreamStatus
      });
      res.status(503).json({ error: 'Lake sync storage could not complete the request. Try again.' });
    }
  };

  router.get('/', handle('read account index', async (_req, res, owner) => {
    const row = await vault.get(owner, bucket, 'head');
    res.json({ version: row?.version || null, entries: row?.value.entries || {} });
  }));

  router.post('/parts', handle('upload parts', async (req, res, owner) => {
    const parts = req.body.parts;
    if (!Array.isArray(parts) || parts.length < 1 || parts.length > batchSize ||
        parts.some(part => !part || typeof part.id !== 'string' || !uuid.test(part.id) ||
          typeof part.data !== 'string' || part.data.length > maxPartLength ||
          (part.data !== '' && (part.data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(part.data))))) {
      return res.status(400).json({ error: 'Invalid Lake sync data part.' });
    }
    const incoming = new Map();
    for (const { id, data } of parts) {
      if (incoming.has(id) && incoming.get(id) !== data) return res.status(409).json({ error: changedAccount });
      incoming.set(id, data);
    }
    const inserted = await vault.insertMany(owner, bucket, [...incoming].map(([id, data]) => ({ id, value: { data } })));
    const repeated = [...incoming.keys()].filter(id => !inserted.has(id));
    if (repeated.length) {
      const existing = await vault.getMany(owner, bucket, repeated);
      if (repeated.some(id => existing.get(id)?.value.data !== incoming.get(id))) {
        return res.status(409).json({ error: changedAccount });
      }
    }
    res.json({ ok: true });
  }));

  router.post('/read', handle('download parts', async (req, res, owner) => {
    const ids = req.body.ids;
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > batchSize ||
        ids.some(id => typeof id !== 'string' || !uuid.test(id))) {
      return res.status(400).json({ error: 'Invalid Lake sync part request.' });
    }
    const rows = await vault.getMany(owner, bucket, ids);
    if (ids.some(id => !rows.has(id))) return res.status(409).json({ error: changedAccount });
    res.json({ parts: ids.map(id => rows.get(id).value.data) });
  }));

  router.post('/', handle('publish account index', async (req, res, owner) => {
    const { version, entries } = req.body;
    if ((version !== null && (typeof version !== 'string' || !uuid.test(version))) || !validEntries(entries)) {
      return res.status(400).json({ error: 'Invalid Lake sync index.' });
    }
    const previous = await vault.get(owner, bucket, 'head');
    if ((previous?.version || null) !== version) return res.status(409).json({ error: changedAccount });
    // An old tab can mistake the migrated browser key for a deletion or write a stale copy.
    const currentCrew = previous?.value.entries[crewMemoryEntry];
    if (req.get('X-Lake-Crew-Storage') !== 'indexeddb' &&
        (currentCrew?.hash ?? null) !== (entries[crewMemoryEntry]?.hash ?? null)) {
      return res.status(426).json({ error: 'Reload The Lake to sync Crew changes from this tab.' });
    }
    const saved = await vault.save(owner, bucket, 'head', { entries }, previous?.version);
    res.json({ version: saved.version });
    const active = partIds(entries);
    const retired = [...partIds(previous?.value.entries || {})].filter(id => !active.has(id));
    // A replaced item's part IDs are retired. Clients allocate new IDs for later edits.
    for (let i = 0; i < retired.length; i += batchSize) {
      await Promise.allSettled(retired.slice(i, i + batchSize).map(id => vault.remove(owner, bucket, id)));
    }
  }));

  return router;
}

module.exports = { createLakeSyncRouter };
