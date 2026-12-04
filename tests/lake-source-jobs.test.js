const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createSourceJobs, runWindow } = require('../confluence/jobs');
const { ConnectionError } = require('../confluence/providers');

function fixture() {
  const rows = new Map();
  const calls = [];
  const events = [];
  let connection = 'personal mailbox';
  let clock = Date.UTC(2026, 11, 4, 13, 59);
  const keyFor = (owner, bucket, id) => [owner, bucket, id].join('/');
  const vault = {
    enabled: true,
    listSourceJobKeys: async () => [...rows.keys()].map(key => {
      const [owner, , id] = key.split('/');
      return { owner, id };
    }),
    get: async (owner, bucket, id) => rows.get(keyFor(owner, bucket, id)),
    list: async (owner, bucket) => [...rows.entries()].filter(([key]) => key.startsWith([owner, bucket, ''].join('/'))).map(([, row]) => row),
    async save(owner, bucket, id, value, previous) {
      const key = keyFor(owner, bucket, id);
      if (rows.get(key)?.version !== previous) throw new ConnectionError('concurrent_update', 409);
      const updated = { id, version: randomUUID(), value: structuredClone(value) };
      rows.set(key, updated);
      return updated;
    },
    async remove(owner, bucket, id, previous) {
      const key = keyFor(owner, bucket, id);
      if (rows.get(key)?.version !== previous) throw new ConnectionError('concurrent_update', 409);
      rows.delete(key);
    }
  };
  const options = {
    vault, now: () => clock, resolveBinding: async () => connection, audit: async (...event) => events.push(event),
    async search(owner, provider, binding, query) {
      if (binding !== connection) throw new ConnectionError('source_connection_changed', 409);
      calls.push({ owner, provider, query });
      return { cursor: 'next', records: [{ evidenceId: 'test-item', title: 'Follow-up', text: 'Confirm delivery.',
        url: 'https://example.test/thread' }, { evidenceId: 'with-secret', url: 'https://token@example.test/thread', text: 'Keep private.' }] };
    }
  };
  return { jobs: createSourceJobs(options), options, calls, events, rows, changeAccount: value => { connection = value; },
    moveClock: value => { clock = Date.parse(value); } };
}

const consent = { provider: 'gmail', label: 'Supplier deliveries', query: 'delivery', zone: 'America/Toronto', hour: 9, consent: true };

test('authorized Lake SOURCE schedules resume across workers, lease concurrent runs, and honor window and pause', async () => {
  const { jobs, options, calls, moveClock, events } = fixture();
  await assert.rejects(jobs.create('owner-a', { ...consent, consent: false }), { code: 'invalid_source_job' });
  const job = await jobs.create('owner-a', consent);
  assert.equal(job.binding, undefined);
  assert.equal(events[0][1], 'create_source_job');
  await jobs.tick();
  assert.equal(calls.length, 0);
  const restarted = createSourceJobs(options);
  moveClock('2026-12-04T14:05:00Z');
  await Promise.all([jobs.tick(), restarted.tick()]);
  assert.equal(calls.length, 1);
  await restarted.tick();
  assert.equal(calls.length, 1);
  const [complete] = await restarted.list('owner-a');
  assert.equal(complete.result.matches[0].text, 'Confirm delivery.');
  assert.equal(complete.result.matches[1].url, null);
  assert.equal(complete.result.more, true);
  await assert.rejects(restarted.runNow('owner-b', job.id), { code: 'source_job_not_found' });
  await assert.rejects(restarted.change('owner-a', job.id, { paused: true, revision: job.revision }), { code: 'concurrent_update' });
  const paused = await restarted.change('owner-a', job.id, { paused: true, revision: complete.revision });
  await assert.rejects(restarted.runNow('owner-a', job.id), { code: 'source_job_busy_or_paused' });
  moveClock('2026-12-05T14:05:00Z');
  await restarted.tick();
  assert.equal(calls.length, 1);
  await restarted.remove('owner-a', job.id, paused.revision);
  assert.deepEqual(await restarted.list('owner-a'), []);
});

test('retrying the same Lake SOURCE job submission keeps one schedule', async () => {
  const { jobs, events } = fixture();
  const request = { ...consent, requestId: randomUUID() };
  const [left, right] = await Promise.all([jobs.create('owner-a', request), jobs.create('owner-a', request)]);
  assert.equal(left.id, right.id);
  assert.equal((await jobs.list('owner-a')).length, 1);
  assert.equal(events.length, 1);
  await assert.rejects(jobs.create('owner-a', { ...request, query: 'different' }), { code: 'concurrent_update' });
});

test('Lake SOURCE prevents a schedule from using a replacement account and expires the saved result', async () => {
  const { jobs, calls, changeAccount, moveClock, rows } = fixture();
  const job = await jobs.create('owner-a', consent);
  const completed = await jobs.runNow('owner-a', job.id);
  assert.equal(completed.result.matches.length, 2);
  changeAccount('replacement account');
  moveClock('2026-12-05T14:15:00Z');
  await jobs.tick();
  const [blocked] = await jobs.list('owner-a');
  assert.equal(blocked.error, 'source_connection_changed');
  assert.equal(calls.length, 1);
  moveClock('2026-12-11T20:00:00Z');
  await jobs.tick();
  assert.equal([...rows.values()][0].value.result, null);
  assert.equal(runWindow(Date.parse('2026-07-15T13:00:00Z'), 'America/Toronto').hour, 9);
});
