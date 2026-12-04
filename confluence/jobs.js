const { randomUUID } = require('node:crypto');
const { ConnectionError } = require('./providers');

const bucket = 'source_jobs';
const daily = 24 * 60 * 60 * 1000;
const leaseDuration = 5 * 60 * 1000;
const limits = { jobs: 20, results: 12, excerpt: 500 };
const identifier = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const fail = (code, status) => { throw new ConnectionError(code, status); };

function runWindow(now, zone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23'
  }).formatToParts(now);
  const part = name => parts.find(item => item.type === name).value;
  return { date: [part('year'), part('month'), part('day')].join('-'), hour: Number(part('hour')) };
}

function searchPlan(input, now) {
  const label = typeof input.label === 'string' && input.label.length <= 100 && input.label.trim();
  const query = typeof input.query === 'string' && input.query.length <= 500 && input.query.trim();
  const zone = typeof input.zone === 'string' && input.zone.length <= 100 && input.zone;
  const hour = input.hour;
  if (!label || !query || !zone || typeof input.provider !== 'string' ||
      !Number.isInteger(hour) || hour < 0 || hour > 23 || input.consent !== true) {
    fail('invalid_source_job', 400);
  }
  try { runWindow(now, zone); }
  catch { fail('invalid_source_job', 400); }
  return { label, query, zone, hour };
}

const resultUrl = value => {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch { return null; }
};

function jobView(row, now) {
  const { binding, lease, ...job } = row.value;
  return {
    ...job, id: row.id, revision: row.version,
    ...(job.result && now - job.result.time >= 7 * daily && { result: null }),
    running: Boolean(!job.paused && lease?.until > now)
  };
}

function createSourceJobs({ vault, resolveBinding, search, audit, now = Date.now, onError = () => {} }) {
  const enabled = Boolean(vault.enabled && vault.listSourceJobKeys);
  let cursor;
  let ticking = false;
  async function get(owner, id) {
    const row = await vault.get(owner, bucket, id);
    if (!row) fail('source_job_not_found', 404);
    return row;
  }
  async function save(owner, row, value) {
    return vault.save(owner, bucket, row.id, value, row.version);
  }
  async function list(owner) {
    return (await vault.list(owner, bucket, limits.jobs + 1)).map(row => jobView(row, now()));
  }
  async function log(owner, operation, details) {
    try { await audit(owner, operation, details); }
    catch (error) { onError(error); }
  }
  async function create(owner, input) {
    const time = now();
    const plan = searchPlan(input, time);
    const id = input.requestId || randomUUID();
    if (!identifier.test(id)) fail('invalid_source_job', 400);
    const checkRetry = row => {
      if (row.value.provider !== input.provider || Object.keys(plan).some(field => row.value[field] !== plan[field])) {
        fail('concurrent_update', 409);
      }
      return jobView(row, time);
    };
    const existing = await vault.get(owner, bucket, id);
    if (existing) return checkRetry(existing);
    if ((await list(owner)).length >= limits.jobs) fail('source_job_limit', 409);
    const binding = await resolveBinding(owner, input.provider);
    let row;
    try {
      row = await vault.save(owner, bucket, id, {
        schemaVersion: 1, provider: input.provider, ...plan, binding, createdAt: time, paused: false
      });
    } catch (error) {
      if (error.code !== 'concurrent_update') throw error;
      return checkRetry(await get(owner, id));
    }
    await log(owner, 'create_source_job', { connection: input.provider, retained: true });
    return jobView(row, time);
  }
  async function change(owner, id, input) {
    const row = await get(owner, id);
    if (row.version !== input.revision) fail('concurrent_update', 409);
    if (typeof input.paused !== 'boolean') fail('invalid_source_job', 400);
    if (!input.paused) {
      const binding = await resolveBinding(owner, row.value.provider);
      if (binding !== row.value.binding) fail('source_connection_changed', 409);
    }
    const updated = await save(owner, row, { ...row.value, paused: input.paused, lease: null });
    await log(owner, input.paused ? 'pause_source_job' : 'resume_source_job', { connection: row.value.provider });
    return jobView(updated, now());
  }
  async function remove(owner, id, revision) {
    const row = await get(owner, id);
    if (row.version !== revision) fail('concurrent_update', 409);
    await vault.remove(owner, bucket, id, revision);
    await log(owner, 'delete_source_job', { connection: row.value.provider });
  }
  async function run(owner, row, manual) {
    const time = now();
    const job = row.value;
    if (job.paused || job.lease?.until > time) {
      if (manual) fail('source_job_busy_or_paused', 409);
      return null;
    }
    const window = runWindow(time, job.zone);
    if (!manual && (window.hour !== job.hour || job.lastDate === window.date)) return null;
    const leased = await save(owner, row, { ...job, lease: { until: time + leaseDuration } });
    let outcome;
    try {
      const current = await vault.get(owner, bucket, row.id);
      if (current?.version !== leased.version) return null;
      const found = await search(owner, job.provider, job.binding, job.query);
      outcome = {
        result: {
          time: now(), more: Boolean(found.cursor || found.records.length > limits.results),
          matches: found.records.slice(0, limits.results).map(record => ({
            id: record.evidenceId, label: String(record.title || record.subject || record.author || job.provider).slice(0, 180),
            url: resultUrl(record.url), text: String(record.text || record.snippet || record.excerpt || '').slice(0, limits.excerpt)
          }))
        },
        error: null
      };
    } catch (error) {
      outcome = { error: error instanceof ConnectionError ? error.code : 'request_failed' };
    }
    const finished = await save(owner, leased, { ...job, ...outcome, lastDate: window.date, lastRun: now(), lease: null });
    return jobView(finished, now());
  }
  async function tick() {
    if (!enabled || ticking) return;
    ticking = true;
    try {
      const keys = await vault.listSourceJobKeys(cursor, 25);
      for (const key of keys) {
        try {
          let row = await vault.get(key.owner, bucket, key.id);
          if (!row) continue;
          if (row.value.result && now() - row.value.result.time >= 7 * daily && !(row.value.lease?.until > now())) {
            row = await save(key.owner, row, { ...row.value, result: null, lease: null });
          }
          await run(key.owner, row, false);
        } catch (error) {
          if (error.code !== 'concurrent_update') onError(error);
        }
      }
      cursor = keys.length === 25 ? keys.at(-1) : null;
    } catch (error) { onError(error); }
    finally { ticking = false; }
  }
  return {
    enabled, list, create, change, remove, tick,
    async runNow(owner, id) {
      const row = await get(owner, id);
      return run(owner, row, true);
    }
  };
}

module.exports = { createSourceJobs, runWindow };
