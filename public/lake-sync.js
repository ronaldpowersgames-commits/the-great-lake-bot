(function (root) {
  const partSize = 256 * 1024;
  const downloadBatchSize = 8;
  const uploadBatchSize = 4;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

  const hashValue = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    byte => byte.toString(16).padStart(2, '0')).join('');

  function encode(bytes) {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(binary);
  }

  function decodePart(value) {
    if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(value);
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function* batchesForDownload(downloads) {
    let batch = [];
    for (const [id, ref] of downloads) {
      for (const [index, partId] of ref.parts.entries()) {
        batch.push({ id, hash: ref.hash, partId, last: index + 1 === ref.parts.length });
        if (batch.length === downloadBatchSize) {
          yield batch;
          batch = [];
        }
      }
    }
    if (batch.length) yield batch;
  }

  function plan(local, remote, base, choices = new Map()) {
    const conflicts = [];
    const decisions = [];
    const ids = new Set([...local.keys(), ...Object.keys(remote), ...Object.keys(base)]);
    for (const id of ids) {
      const here = local.get(id)?.hash ?? null;
      const there = remote[id]?.hash ?? null;
      const before = base[id] ?? null;
      if (here === there) continue;
      if (Object.hasOwn(base, id)) {
        if (here === before) { decisions.push([id, 'remote']); continue; }
        if (there === before) { decisions.push([id, 'local']); continue; }
      } else {
        if (here === null) { decisions.push([id, 'remote']); continue; }
        if (!Object.hasOwn(remote, id)) { decisions.push([id, 'local']); continue; }
      }
      // Tides share an account copy. Only a conflict needs to favor it over a device edit.
      if (id.startsWith('tide:')) { decisions.push([id, 'remote']); continue; }
      const chosen = choices.get(id);
      if (chosen?.here === here && chosen.there === there) decisions.push([id, chosen.side]);
      else conflicts.push({ id, here, there });
    }
    return { conflicts, decisions };
  }

  function create({ owner, capture, apply, applyTide, refreshTides, getBase, saveBase, canSync, report, prepare, crewMemoryInIndexedDB }) {
    let busy = false;
    let ready = false;
    let enabled = false;
    let paused = false;
    let lastSync;
    let activationFailure;
    let downloadProgress;
    const choices = new Map();
    let conflicts = [];
    const transfers = new Map();

    const request = async (path = '', body) => {
      const headers = { 'X-Lake-Account': owner };
      if (crewMemoryInIndexedDB) headers['X-Lake-Crew-Storage'] = 'indexeddb';
      const response = await fetch('/account/sync' + path, {
        cache: 'no-store', headers: body === undefined ? headers : { ...headers, 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(30000)
      });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        const error = new Error(result?.error || 'Lake sync is temporarily unavailable.');
        error.status = response.status;
        throw error;
      }
      return response.json();
    };

    async function requestWithRetry(path, body) {
      try {
        return await request(path, body);
      } catch (error) {
        const retryable = [502, 503, 504].includes(error.status) ||
          ['TypeError', 'AbortError', 'TimeoutError'].includes(error.name);
        if (!retryable) throw error;
        // Index and part reads are safe to repeat. Part writes accept identical retries.
        await new Promise(resolve => setTimeout(resolve, 400));
        if (paused || !canSync()) throw error;
        return request(path, body);
      }
    }

    async function readLocal(entry, asBytes = false) {
      if (!entry) return null;
      if (!entry.load) return asBytes ? encoder.encode(entry.value) : entry.value;
      const value = await entry.load();
      if (typeof value === 'string') {
        const bytes = encoder.encode(value);
        if (await hashValue(bytes) === entry.hash) return asBytes ? bytes : value;
      }
      throw new Error('This device changed during sync. Changes will retry automatically.');
    }

    async function upload(id, entry) {
      const bytes = await readLocal(entry, true);
      let part = transfers.get(id);
      if (part?.hash !== entry.hash) part = { hash: entry.hash, parts: [] };
      transfers.set(id, part);
      const count = Math.max(1, Math.ceil(bytes.length / partSize));
      if (count > 1024) throw new Error('A Lake item is too large to sync. Keep its local copy or export a package.');
      while (part.parts.length < count) part.parts.push(crypto.randomUUID());
      for (let i = part.sent || 0; i < count; i += uploadBatchSize) {
        const parts = part.parts.slice(i, i + uploadBatchSize).map((partId, j) => {
          const offset = (i + j) * partSize;
          return { id: partId, data: encode(bytes.subarray(offset, offset + partSize)) };
        });
        await requestWithRetry('/parts', { parts });
        part.sent = i + parts.length;
      }
      return { hash: entry.hash, parts: part.parts };
    }

    async function verifyDownload(blob, hash) {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (await hashValue(bytes) !== hash) throw new Error('A synced item could not be verified. Your local data was kept.');
      return decoder.decode(bytes);
    }

    async function download(downloads, stage) {
      if (!downloads.size) return true;
      let total = 0;
      for (const ref of downloads.values()) total += ref.parts.length;
      downloadProgress = { completed: 0, total };
      status();

      // A batch can contain parts from several entries. Release a Tide's parts before saving it.
      let chunks = [];
      for (const batch of batchesForDownload(downloads)) {
        if (paused || !canSync()) return false;
        const { parts } = await requestWithRetry('/read', { ids: batch.map(({ partId }) => partId) });
        if (!Array.isArray(parts) || parts.length !== batch.length || parts.some(value => typeof value !== 'string')) {
          throw new Error('A synced item could not be verified. Your local data was kept.');
        }
        for (const [index, { id, hash, last }] of batch.entries()) {
          chunks.push(decodePart(parts[index]));
          if (!last) continue;
          const verification = verifyDownload(new Blob(chunks), hash);
          chunks = [];
          const next = await verification;
          if (!await stage(id, next, hash)) return false;
        }
        downloadProgress = { completed: downloadProgress.completed + batch.length, total };
        status();
      }
      return true;
    }

    function status(message) {
      const failure = !busy && !enabled && !paused ? activationFailure : undefined;
      report({ ready, enabled, paused, busy, message: message || failure, conflicts, choices, lastSync, downloadProgress });
    }

    async function reconcile(activate, updatedTides) {
      const remote = await requestWithRetry();
      ready = true;
      enabled = remote.version !== null;
      if (enabled) activationFailure = undefined;
      if (paused) return;
      if (!activate && !enabled) { await prepare(); return; }
      const items = await capture();
      const local = new Map();
      for (const [id, item] of items) {
        if (paused || !canSync()) return;
        const load = typeof item === 'function' ? item : null;
        const value = load ? await load() : item;
        if (value === null) throw new Error('This device changed during sync. Changes will retry automatically.');
        const hash = await hashValue(encoder.encode(value));
        local.set(id, load ? { load, hash } : { value, hash });
      }
      const base = await getBase() || {};
      const result = plan(local, remote.entries, base, choices);
      conflicts = result.conflicts;
      if (conflicts.length && !result.decisions.length) return;
      const runId = crypto.randomUUID();
      const next = { ...remote.entries };
      const edits = new Map();
      const downloads = new Map();
      const uploadedReaders = [];
      const stage = async (id, value, hash) => {
        if (paused || !canSync()) return false;
        const previous = await readLocal(local.get(id));
        if (paused || !canSync()) return false;
        const edit = { previous, next: value };
        if (applyTide && id.startsWith('tide:')) {
          await applyTide(id, edit, hash, runId);
          updatedTides.add(id);
        } else edits.set(id, edit);
        return true;
      };
      let publish = !enabled;
      for (const [id, side] of result.decisions) {
        if (paused || !canSync()) return;
        if (side === 'local') {
          const entry = local.get(id);
          next[id] = entry ? await upload(id, entry) : null;
          if (entry?.load) uploadedReaders.push(entry);
          publish = true;
        } else if (remote.entries[id]) {
          downloads.set(id, remote.entries[id]);
        } else {
          if (!await stage(id, null, null)) return;
        }
      }
      if (!await download(downloads, stage)) return;
      if (paused || !canSync()) return;
      if (publish) {
        for (const entry of uploadedReaders) {
          await readLocal(entry);
          if (paused || !canSync()) return;
        }
        try {
          await request('', { version: remote.version, entries: next });
        } catch (error) {
          // A conflict or rate limit rejected the manifest before publishing it. Keep its staged parts.
          if (![409, 429].includes(error.status)) transfers.clear();
          throw error;
        }
        transfers.clear();
        enabled = true;
        activationFailure = undefined;
      }
      if (edits.size) await apply(edits, runId);
      const synced = Object.fromEntries(Object.entries(next).map(([id, ref]) => [id, ref?.hash ?? null]));
      for (const { id } of conflicts) {
        if (Object.hasOwn(base, id)) synced[id] = base[id];
        else delete synced[id];
      }
      await saveBase(synced);
      transfers.clear();
      choices.clear();
      lastSync = new Date();
      if (!conflicts.length) await prepare();
    }

    async function sync(activate = false) {
      if (busy || paused || !canSync()) return;
      busy = true;
      status();
      let message;
      const updatedTides = new Set();
      try {
        if (navigator.locks) await navigator.locks.request('lake-sync:' + owner, { ifAvailable: true },
          lock => lock && reconcile(activate, updatedTides));
        else await reconcile(activate, updatedTides);
      } catch (error) {
        ready = true;
        message = error.status === 409 ? 'Your Lake changed during sync. Changes will retry automatically.' : error.message;
        if (activate && !enabled) {
          if (error.status === 409) message = 'Your Lake changed during setup. Choose Turn on account sync to try again.';
          if (error.status === 429) message = 'Account sync is temporarily limited. Try turning it on again after the limit resets.';
          activationFailure = message;
        }
      } finally {
        if (updatedTides.size && refreshTides) {
          try { await refreshTides(updatedTides); }
          catch (error) { message ||= error.message; }
        }
        downloadProgress = undefined;
        busy = false;
        status(message);
      }
    }

    return {
      sync,
      pause(value) { paused = value; status(); if (!paused) void sync(); },
      resolve(id, side) {
        const conflict = conflicts.find(item => item.id === id);
        if (!conflict || !['local', 'remote'].includes(side)) return;
        choices.set(id, { ...conflict, side });
        status();
        void sync(true);
      }
    };
  }

  const api = { create, plan };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LakeAccountSync = api;
})(typeof window === 'undefined' ? globalThis : window);
