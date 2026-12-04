const { randomUUID } = require('node:crypto');
const { ConnectionError } = require('./providers');

const bucket = 'source_projects';
const state = ['active', 'on_hold', 'closed'];
const maxProjects = 50;
const validId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const fail = (code, status) => { throw new ConnectionError(code, status); };

function projectData(input) {
  const read = (key, max) => {
    const value = input[key] ?? '';
    if (typeof value !== 'string' || value.length > max) fail('invalid_source_project', 400);
    return value.trim();
  };
  const name = read('name', 100);
  if (!name || !state.includes(input.status)) fail('invalid_source_project', 400);
  const tide = read('tide', 100);
  if (tide && !/^[\w-]{1,100}$/.test(tide)) fail('invalid_source_project', 400);
  return {
    schemaVersion: 1, name, status: input.status, tide: tide || null,
    objective: read('objective', 600), nextStep: read('nextStep', 600),
    crew: read('crew', 300), notes: read('notes', 2000)
  };
}

function createSourceProjects({ vault, audit, now = () => new Date().toISOString(), onError = () => {} }) {
  const view = row => ({ ...row.value, id: row.id, revision: row.version });
  async function read(owner, id) {
    if (!validId.test(id || '')) fail('source_project_not_found', 404);
    const row = await vault.get(owner, bucket, id);
    if (!row) fail('source_project_not_found', 404);
    return row;
  }
  async function log(owner, operation, details) {
    try { await audit(owner, operation, details); }
    catch (error) { onError(error); }
  }
  return {
    async list(owner) {
      return (await vault.list(owner, bucket, maxProjects + 1)).map(view);
    },
    async save(owner, input, id) {
      const data = projectData(input);
      let previous;
      if (id) {
        previous = await read(owner, id);
        if (previous.version !== input.revision) fail('concurrent_update', 409);
      } else {
        if ((await vault.list(owner, bucket, maxProjects)).length >= maxProjects) fail('source_project_limit', 409);
        id = randomUUID();
      }
      const time = now();
      const row = await vault.save(owner, bucket, id, {
        ...data, createdAt: previous?.value.createdAt || time, updatedAt: time
      }, previous?.version);
      await log(owner, previous ? 'update_source_project' : 'create_source_project', { retained: true });
      return view(row);
    },
    async remove(owner, id, revision) {
      const row = await read(owner, id);
      if (row.version !== revision) fail('concurrent_update', 409);
      await vault.remove(owner, bucket, id, revision);
      await log(owner, 'delete_source_project');
    }
  };
}

module.exports = { createSourceProjects, projectData };
