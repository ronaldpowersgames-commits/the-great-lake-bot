const { createCipheriv, createDecipheriv, randomBytes, randomUUID } = require('node:crypto');
const { ConnectionError } = require('./providers');

const databaseFailures = new Map([
  ['25006', 'database_read_only'], ['53100', 'database_disk_full'],
  ['57014', 'database_query_canceled'], ['PGRST003', 'database_pool_timeout']
]);

function storageError(failure, upstreamStatus) {
  const error = new ConnectionError('storage_unavailable', 503);
  error.storageFailure = failure;
  if (Number.isInteger(upstreamStatus)) error.upstreamStatus = upstreamStatus;
  return error;
}

const filterValue = value => /^[\w-]+$/.test(value) ? value : '"' + value.replace(/[\\"]/g, '\\$&') + '"';
const timedOut = error => ['AbortError', 'TimeoutError'].includes(error?.name);

function createVault(env = process.env, fetchImpl = fetch) {
  const key = Buffer.from(env.CONFLUENCE_ENCRYPTION_KEY || '', 'base64url');
  const enabled = Boolean(key.length === 32 && env.SUPABASE_URL && env.CONFLUENCE_SUPABASE_SECRET);
  function seal(value, context) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, nonce);
    cipher.setAAD(Buffer.from(context));
    const body = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), body]).toString('base64url');
  }
  function open(value, context) {
    const data = Buffer.from(value, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(data.subarray(12, 28));
    return JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]));
  }
  const context = (owner, bucket, id) => JSON.stringify([owner, bucket, id]);
  async function request(owner, bucket, { method = 'GET', id, ids, version, body, limit = 100, offset = 0,
    sourceKeys = false, select, afterOwner, afterId, prefer = 'return=representation', timeout = 10000 } = {}) {
    if (!enabled) throw new ConnectionError('storage_not_configured', 503);
    const url = new URL('/rest/v1/lake_confluence', env.SUPABASE_URL);
    if (method !== 'POST') {
      if (!sourceKeys) url.searchParams.set('owner', 'eq.' + owner);
      url.searchParams.set('bucket', 'eq.' + bucket);
    }
    if (ids) url.searchParams.set('id', 'in.(' + ids.map(filterValue).join(',') + ')');
    else if (id) url.searchParams.set('id', 'eq.' + id);
    if (version) url.searchParams.set('version', 'eq.' + version);
    if (select) url.searchParams.set('select', select);
    if (method === 'GET') {
      url.searchParams.set('order', sourceKeys ? 'owner.asc,id.asc' : 'created_at.desc,id.asc');
      if (sourceKeys) {
        url.searchParams.set('select', 'owner,id');
        if (afterOwner) url.searchParams.set('or', '(owner.gt.' + afterOwner + ',and(owner.eq.' + afterOwner + ',id.gt.' + afterId + '))');
      }
      url.searchParams.set('limit', limit);
      url.searchParams.set('offset', offset);
    }
    const secret = env.CONFLUENCE_SUPABASE_SECRET;
    const signal = AbortSignal.timeout(timeout);
    let response;
    try {
      response = await fetchImpl(url, {
        method,
        headers: { apikey: secret, ...(!secret.startsWith('sb_secret_') && { Authorization: 'Bearer ' + secret }),
          'Content-Type': 'application/json', Prefer: prefer },
        ...(body && { body: JSON.stringify(body) }),
        redirect: 'error', signal
      });
    } catch (error) {
      throw storageError(signal.aborted || timedOut(error) ? 'upstream_timeout' : 'upstream_network');
    }
    if (response.status === 409) throw new ConnectionError('concurrent_update', 409);
    if (!response.ok) {
      const data = await response.json().catch(error => {
        if (signal.aborted || timedOut(error)) throw storageError('upstream_timeout', response.status);
        return null;
      });
      throw storageError(databaseFailures.get(data?.code) || 'upstream_http', response.status);
    }
    const rows = await response.json().catch(error => {
      throw storageError(signal.aborted || timedOut(error) ? 'upstream_timeout' : 'invalid_response', response.status);
    });
    if (!Array.isArray(rows)) throw storageError('invalid_response', response.status);
    return rows;
  }
  function decode(owner, bucket, row) {
    if (!row) return null;
    try {
      return { id: row.id, version: row.version, value: open(row.sealed, context(owner, bucket, row.id)) };
    } catch {
      throw storageError('decryption_failed');
    }
  }
  return {
    enabled, seal, open,
    async get(owner, bucket, id) {
      return decode(owner, bucket, (await request(owner, bucket, { id }))[0]);
    },
    async getMany(owner, bucket, ids) {
      const unique = [...new Set(ids)];
      if (!unique.length) return new Map();
      const rows = await request(owner, bucket, { ids: unique, limit: unique.length, select: 'id,version,sealed', timeout: 18000 });
      return new Map(rows.map(row => [row.id, decode(owner, bucket, row)]));
    },
    async list(owner, bucket, limit, offset) {
      return (await request(owner, bucket, { limit, offset })).map(row => decode(owner, bucket, row));
    },
    async listSourceJobKeys(after, limit) {
      const identifier = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
      if (after && (!identifier.test(after.owner) || !identifier.test(after.id))) {
        throw new ConnectionError('invalid_source_cursor', 400);
      }
      return request(null, 'source_jobs', { sourceKeys: true, limit: Math.min(100, limit), afterOwner: after?.owner, afterId: after?.id });
    },
    async save(owner, bucket, id, value, previous) {
      const version = randomUUID();
      const sealed = seal(value, context(owner, bucket, id));
      const rows = await request(owner, bucket, previous
        ? { method: 'PATCH', id, version: previous, body: { version, sealed } }
        : { method: 'POST', body: { owner, bucket, id, version, sealed } });
      if (!rows.length) throw new ConnectionError('concurrent_update', 409);
      return decode(owner, bucket, rows[0]);
    },
    async insertMany(owner, bucket, items) {
      if (!items.length) return new Set();
      const body = items.map(({ id, value }) => ({
        owner, bucket, id, version: randomUUID(), sealed: seal(value, context(owner, bucket, id))
      }));
      const rows = await request(owner, bucket, { method: 'POST', body, select: 'id',
        prefer: 'return=representation,resolution=ignore-duplicates', timeout: 18000 });
      return new Set(rows.map(row => row.id));
    },
    async remove(owner, bucket, id, version) {
      const rows = await request(owner, bucket, { method: 'DELETE', id, version });
      if (version && !rows.length) throw new ConnectionError('concurrent_update', 409);
    }
  };
}

module.exports = { createVault };
