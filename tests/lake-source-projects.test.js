const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createSourceProjects } = require('../confluence/projects');

test('Lake SOURCE projects retain explicit notes and Tide identity without crossing accounts', async () => {
  const rows = new Map();
  const events = [];
  const vault = {
    get: async (owner, bucket, id) => rows.get([owner, bucket, id].join('/')),
    list: async (owner, bucket) => [...rows.entries()].filter(([key]) => key.startsWith([owner, bucket, ''].join('/'))).map(([, row]) => row),
    async save(owner, bucket, id, value) {
      const row = { id, version: randomUUID(), value };
      rows.set([owner, bucket, id].join('/'), row);
      return row;
    },
    async remove(owner, bucket, id) { rows.delete([owner, bucket, id].join('/')); }
  };
  const source = createSourceProjects({ vault, audit: async (...event) => events.push(event) });
  const plan = { name: 'Launch', status: 'active', tide: 'live_123', objective: 'Ship the launch.', nextStep: 'Ask about dates.',
    notes: 'Use the revised scope.', crew: 'Sam' };
  await assert.rejects(source.save('one', { ...plan, tide: 'https://example.test' }), { code: 'invalid_source_project' });
  const project = await source.save('one', plan);
  assert.equal(project.tide, 'live_123');
  assert.equal(project.notes, 'Use the revised scope.');
  assert.deepEqual(await source.list('two'), []);
  await assert.rejects(source.remove('two', project.id, project.revision), { code: 'source_project_not_found' });
  const edited = await source.save('one', { ...plan, revision: project.revision, status: 'on_hold' }, project.id);
  assert.equal(edited.createdAt, project.createdAt);
  assert.equal(edited.status, 'on_hold');
  await assert.rejects(source.remove('one', project.id, project.revision), { code: 'concurrent_update' });
  await source.remove('one', project.id, edited.revision);
  assert.deepEqual(await source.list('one'), []);
  assert.ok(events.every(event => !JSON.stringify(event).includes(plan.notes)));
});
