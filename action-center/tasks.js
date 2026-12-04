const { randomUUID } = require('node:crypto');
const { ConnectionError } = require('../confluence/providers');

const KINDS = new Set(['action', 'decision', 'fyi']);
const STATUSES = new Set(['open', 'waiting_on_others', 'on_hold', 'completed', 'reviewed', 'dismissed']);
const TASK_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const MAX_TASKS = 650;
const MAX_EVIDENCE = 24;
const MAX_BYTES = 1_500_000;
const failure = (code, status = 400) => { throw new ConnectionError(code, status); };
const clean = (value, max) => typeof value === 'string' && value.length <= max ? value.trim() : '';
const canonical = (value) => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const optionalFields = { owner: 120, crew: 120, project: 120, nextAction: 500, decision: 500, holdReason: 240 };

function cleanDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  const parsed = new Date(value + 'T00:00:00Z');
  return Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== value ? '' : value;
}

function taskDetails(input) {
  const title = clean(input.title, 160);
  if (!canonical(title)) failure('invalid_task_title');
  if (!KINDS.has(input.kind)) failure('invalid_task_kind');
  return {
    title, kind: input.kind, effort: input.kind !== 'fyi' && input.effort === 'quick' ? 'quick' : 'normal',
    actor: input.kind !== 'fyi' && input.actor === 'you' ? 'you' : 'unspecified',
    ...Object.fromEntries(Object.entries(optionalFields).map(([field, max]) => [field, clean(input[field], max)])),
    dueDate: cleanDate(input.dueDate), reviewDate: cleanDate(input.reviewDate)
  };
}

function matchingTasks(tasks, details) {
  return tasks.filter(task => {
    if (task.kind !== details.kind || canonical(task.title) !== canonical(details.title)) return false;
    for (const field of ['owner', 'project']) {
      if (task[field] && details[field] && canonical(task[field]) !== canonical(details[field])) return false;
    }
    return !(task.dueDate && details.dueDate && task.dueDate !== details.dueDate);
  });
}

function addTask(state, input, evidence, now) {
  const details = taskDetails(input);
  const matches = matchingTasks(state.tasks, details);
  if (matches.length > 1) failure('ambiguous_action_match', 409);
  const existing = matches[0];
  if (existing) {
    const seen = new Set(existing.evidence.map(item => JSON.stringify([item.sourceId, item.quote])));
    const newEvidence = evidence.filter(item => {
      const key = JSON.stringify([item.sourceId, item.quote]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (!newEvidence.length) return { task: existing, changed: false, merged: true };
    if (existing.evidence.length + newEvidence.length > MAX_EVIDENCE) failure('task_evidence_limit', 422);
    const task = { ...existing, evidence: [...existing.evidence, ...newEvidence], updatedAt: now,
      needsReview: existing.needsReview || ['completed', 'reviewed', 'dismissed'].includes(existing.status),
      evidenceAssessment: 'user_reviewed', revision: randomUUID() };
    state.tasks = state.tasks.map(item => item.id === task.id ? task : item);
    audit(state, task, 'evidence_added', now);
    return { task, changed: true, merged: true };
  }
  if (state.tasks.length >= MAX_TASKS) failure('action_center_limit', 422);
  const task = { ...details, id: randomUUID(), revision: randomUUID(), status: 'open', createdAt: now,
    updatedAt: now, evidence, needsReview: false, evidenceAssessment: evidence.length ? 'user_reviewed' : 'manual' };
  state.tasks = [...state.tasks, task];
  audit(state, task, 'created', now);
  return { task, changed: true, merged: false };
}

function editTask(state, change, now) {
  if (!TASK_ID.test(change?.id || '') || !TASK_ID.test(change.revision || '')) failure('invalid_task_update');
  const current = state.tasks.find(task => task.id === change.id);
  if (!current) failure('task_not_found', 404);
  if (current.revision !== change.revision) failure('task_changed', 409);
  const status = change.status ?? current.status;
  if (!STATUSES.has(status) || (current.kind === 'fyi' && ['completed', 'waiting_on_others', 'on_hold'].includes(status)) ||
      (current.kind !== 'fyi' && status === 'reviewed')) failure('invalid_task_status');

  const detailsPatch = change.details && typeof change.details === 'object' && !Array.isArray(change.details) ? change.details : {};
  const details = taskDetails({ ...current, ...detailsPatch, kind: current.kind });
  const changedIdentity = ['title', 'owner', 'project', 'dueDate'].some(key => details[key] !== current[key]);
  if (changedIdentity && matchingTasks(state.tasks.filter(item => item.id !== current.id), details).length) {
    failure('duplicate_task_title', 409);
  }
  const task = { ...current, ...details, status, revision: randomUUID(), updatedAt: now,
    needsReview: change.acknowledgeEvidence === true ? false : current.needsReview };
  state.tasks = state.tasks.map(item => item.id === task.id ? task : item);
  audit(state, task, status === current.status ? 'updated' : 'status_changed', now, current.status);
  return task;
}

function audit(state, task, operation, timestamp, previousStatus) {
  state.events = [...state.events.slice(-299), { taskId: task.id, operation, timestamp,
    ...(previousStatus && { previousStatus }), status: task.status }];
}

function createTaskStore(vault) {
  async function read(owner) {
    const row = await vault.get(owner, 'action_center', 'tasks_v1');
    const state = row?.value || { schemaVersion: 1, tasks: [], events: [] };
    if (state.schemaVersion !== 1 || !Array.isArray(state.tasks) || !Array.isArray(state.events)) {
      failure('unsupported_action_center_version', 503);
    }
    return { state, version: row?.version };
  }

  async function update(owner, mutate) {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const { state, version } = await read(owner);
      const result = mutate(state);
      if (result.changed === false) return result;
      if (Buffer.byteLength(JSON.stringify(state), 'utf8') > MAX_BYTES) failure('action_center_limit', 422);
      try {
        await vault.save(owner, 'action_center', 'tasks_v1', state, version);
        return result;
      } catch (error) {
        if (error.code !== 'concurrent_update') throw error;
      }
    }
    failure('concurrent_update', 409);
  }

  return { read, update };
}

module.exports = { addTask, editTask, createTaskStore, taskDetails, clean, cleanDate, failure };
