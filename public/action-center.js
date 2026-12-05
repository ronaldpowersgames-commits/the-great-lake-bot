(() => {
  const { STATUS_LABELS, KIND_LABELS, VIEWS, inView, isResolved, isFinished, completedStatus,
    filterTasks } = LakeActionCenterModel;
  const $ = (id) => document.getElementById(id);
  const form = $('task-form');
  const editor = $('task-editor');
  const fields = form.elements;
  const messages = {
    lake_sign_in_required: 'Sign into your Lake account to open the Action Center.',
    account_session_unavailable: 'The Lake could not check your sign-in. Try again.',
    action_storage_not_configured: 'Action Center account storage is unavailable. The Lake administrator can enable it.',
    action_center_unavailable: 'The Action Center is temporarily unavailable. Try again.',
    storage_unavailable: 'The Lake could not reach account storage. Try again.',
    invalid_action_request: 'The Lake rejected this request. Reopen the Action Center and try again.',
    action_account_changed: 'Your signed-in account changed. Reloading the Action Center.',
    task_changed: 'This task changed on another device. Your view has been refreshed. Review it before editing again.',
    concurrent_update: 'Another device updated your tasks. Your view has been refreshed.',
    task_not_found: 'This task is no longer available.',
    invalid_task_title: 'Enter a task title containing letters or numbers.',
    duplicate_task_title: 'A matching task already uses that title. Open it to update its details.',
    ambiguous_action_match: 'Several existing tasks match this title. Give the task a more specific title, owner, project or due date.',
    action_center_limit: 'This Action Center has reached its storage limit. Export a copy to retain the saved history.',
    task_evidence_limit: 'This task has reached its evidence limit.',
    action_analysis_not_configured: 'Evidence analysis is unavailable. You can add tasks manually.',
    action_analysis_unavailable: 'The analysis model is temporarily unavailable. Try again.',
    action_analysis_limited: 'Analysis is temporarily limited. Wait a minute and try again.',
    action_analysis_running: 'An analysis is already running for this account.',
    action_proposal_expired: 'This proposal expired. Find actions again to refresh it.',
    incomplete_extraction: 'The analysis stopped before finishing. Try again with fewer excerpts.',
    invalid_extraction_response: 'The analysis returned an unreadable result. Try again with fewer excerpts.'
  };
  const selection = new Set();
  const expanded = new Set();
  let accountId;
  let canAnalyze = false;
  let tasks = [];
  let sources = [];
  let proposals = [];
  let view = 'all';
  let selecting = false;
  let writing = false;
  let analyzing = false;
  let loading = false;
  let generation = 0;
  let accountGeneration = 0;
  let editing;
  let undoChanges;
  let retryChanges;
  let optimisticBase;
  let addTaskOnArrival = new URLSearchParams(location.search).get('add') === '1';
  if (addTaskOnArrival) $('sign-in').href = '/?open=new-task';

  function node(tag, content, className) {
    const element = document.createElement(tag);
    if (content) element.textContent = content;
    if (className) element.className = className;
    return element;
  }

  function button(text, handler) {
    const element = node('button', text);
    element.type = 'button';
    element.addEventListener('click', handler);
    return element;
  }

  async function api(path = '', method = 'GET', payload) {
    const response = await fetch('/action-center' + path, {
      method, cache: 'no-store', signal: AbortSignal.timeout(35000),
      ...(method !== 'GET' && {
        headers: { 'Content-Type': 'application/json', 'X-Lake-Action-Center': '1', 'X-Lake-Owner': accountId },
        body: JSON.stringify(payload)
      })
    });
    const data = await response.json().catch(() => ({}));
    if (response.ok) return data;
    const error = new Error(data.error || 'action_center_unavailable');
    error.code = data.error;
    error.status = response.status;
    throw error;
  }

  function describe(error) {
    return messages[error.code] || (error.code ? 'The Lake could not complete this request. Try again.' :
      'The Lake could not connect. Check your connection and try again.');
  }

  function feedback(message) {
    $('feedback').hidden = !message;
    $('message').textContent = message;
    $('undo').hidden = !undoChanges?.length;
    $('retry-edit').hidden = !retryChanges?.length;
  }

  function clearAccount() {
    generation += 1;
    accountGeneration += 1;
    accountId = null;
    canAnalyze = false;
    tasks = [];
    sources = [];
    proposals = [];
    expanded.clear();
    selection.clear();
    optimisticBase = null;
    undoChanges = null;
    retryChanges = null;
    if (editor.open) editor.close();
    render();
    renderEvidence();
    feedback('');
    $('workspace').hidden = true;
    $('add-task').disabled = true;
  }

  function serviceStatus(message, isSignIn = false) {
    $('service-message').textContent = message;
    $('service-status').hidden = !message;
    $('sign-in').hidden = !isSignIn;
    $('retry-load').hidden = !message;
  }

  async function load() {
    if (loading || writing) return;
    loading = true;
    const marker = generation;
    try {
      const data = await api();
      if (generation !== marker || writing) return;
      if (accountId && data.accountId !== accountId) clearAccount();
      if (!accountId) sources = LakeActionCenter.takeEvidence(data.accountId);
      accountId = data.accountId;
      tasks = data.tasks;
      canAnalyze = data.enabled.analysis;
      $('workspace').hidden = false;
      $('add-task').disabled = false;
      serviceStatus('');
      render();
      renderEvidence();
      if (addTaskOnArrival) {
        addTaskOnArrival = false;
        const url = new URL(location.href);
        url.searchParams.delete('add');
        history.replaceState(history.state, '', url);
        $('sign-in').href = '/?open=tasks';
        openEditor();
      }
    } catch (error) {
      if (generation !== marker) return;
      if (error.status === 401) clearAccount();
      serviceStatus(describe(error), error.status === 401);
    } finally {
      loading = false;
    }
  }

  function sourceList(entries, quoteKey) {
    const list = node('ul', '', 'sources');
    for (const item of entries) {
      const row = node('li');
      const label = node('strong', item.label);
      if (item.url) {
        try {
          const url = new URL(item.url, location.origin);
          if (!url.username && !url.password && (url.origin === location.origin || url.protocol === 'https:')) {
            const link = node('a', item.label);
            link.href = url.href;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            label.replaceChildren(link);
          }
        } catch { /* The source label remains readable. */ }
      }
      row.append(label, node('blockquote', item[quoteKey]));
      list.append(row);
    }
    return list;
  }

  function renderEvidence() {
    $('evidence-review').hidden = !sources.length;
    $('find-actions').disabled = analyzing || !canAnalyze;
    $('discard-evidence').disabled = analyzing;
    if (!sources.length) return;
    const details = node('details');
    details.append(node('summary', 'Review ' + sources.length + (sources.length === 1 ? ' excerpt' : ' excerpts')),
      sourceList(sources, 'text'));
    $('selected-sources').replaceChildren(details);
    if (!canAnalyze) $('evidence-feedback').textContent = messages.action_analysis_not_configured;
    $('proposals').replaceChildren(...proposals.map(item => {
      const row = node('article', '', 'proposal');
      const add = button('Add task', () => addProposal(item, add));
      add.disabled = writing;
      add.setAttribute('aria-label', 'Add task: ' + item.title);
      row.append(node('h3', item.title), node('p', KIND_LABELS[item.kind] +
        (item.owner ? ' · ' + item.owner : '') + (item.dueDate ? ' · Due ' + item.dueDate : ''), 'metadata'));
      if (item.nextAction) row.append(node('p', item.nextAction));
      const evidence = node('details');
      evidence.append(node('summary', 'Review supporting quotes'), sourceList(item.evidence, 'quote'));
      row.append(evidence, add);
      return row;
    }));
  }

  async function analyze() {
    if (analyzing || !canAnalyze) return;
    const marker = accountGeneration;
    analyzing = true;
    proposals = [];
    $('evidence-feedback').textContent = 'Finding open obligations in the selected excerpts…';
    renderEvidence();
    try {
      const result = await api('/propose', 'POST', { consent: true, sources });
      if (marker !== accountGeneration) return;
      proposals = result.proposals;
      $('evidence-feedback').textContent = proposals.length ?
        'Review the suggestions before adding them to your account.' : 'No evidence-backed actions were found in this selection.';
    } catch (error) {
      if (marker === accountGeneration) $('evidence-feedback').textContent = describe(error);
    } finally {
      analyzing = false;
      renderEvidence();
    }
  }

  function replaceTasks(updated) {
    const byId = new Map(tasks.map(task => [task.id, task]));
    for (const task of updated) byId.set(task.id, task);
    tasks = [...byId.values()];
  }

  async function addProposal(item, control) {
    if (writing) return;
    const marker = ++generation;
    writing = true;
    control.disabled = true;
    undoChanges = null;
    retryChanges = null;
    try {
      const result = await api('/tasks', 'POST', { token: item.token });
      if (marker !== generation) return;
      replaceTasks([result.task]);
      proposals = proposals.filter(proposal => proposal.token !== item.token);
      $('evidence-feedback').textContent = result.merged ? 'Evidence added to the matching task.' : 'Task saved to your account.';
    } catch (error) {
      if (marker === generation) $('evidence-feedback').textContent = describe(error);
    } finally {
      writing = false;
      render();
      renderEvidence();
    }
  }

  function renderViews() {
    $('views').replaceChildren(...VIEWS.map(([key, label]) => {
      const control = button(label, () => {
        view = key;
        selection.clear();
        render();
      });
      control.dataset.focusKey = 'view-' + key;
      control.setAttribute('aria-pressed', String(view === key));
      const count = node('span', ' ' + tasks.filter(task => inView(task, key)).length, 'view-count');
      control.append(count);
      return control;
    }));
    $('view-title').textContent = VIEWS.find(([key]) => key === view)[1];
  }

  function taskRow(task) {
    const row = node('li', '', 'task-row');
    if (isResolved(task)) row.classList.add('is-resolved');
    const body = node('div', '', 'task-main');
    if (selecting) {
      const selector = node('input', '', 'selector');
      selector.type = 'checkbox';
      selector.checked = selection.has(task.id);
      selector.setAttribute('aria-label', 'Select ' + task.title);
      selector.addEventListener('change', () => {
        if (selector.checked) selection.add(task.id);
        else selection.delete(task.id);
        renderBulk();
      });
      body.append(selector);
    }
    const check = button('', () => statusChanges([{ id: task.id, revision: task.revision,
      status: isFinished(task) ? 'open' : completedStatus(task) }]));
    check.className = 'completion';
    check.dataset.focusKey = 'check-' + task.id;
    check.setAttribute('role', 'checkbox');
    check.setAttribute('aria-checked', String(isFinished(task)));
    check.setAttribute('aria-label', (isFinished(task) ? 'Reopen ' : task.kind === 'fyi' ? 'Mark reviewed: ' :
      'Complete ') + task.title);
    check.disabled = writing || task.status === 'dismissed';
    const circle = node('span', isFinished(task) ? '✓' : '');
    circle.setAttribute('aria-hidden', 'true');
    check.append(circle);
    const info = node('div', '', 'task-text');
    const meta = [KIND_LABELS[task.kind], task.owner && 'Owner ' + task.owner, task.project,
      task.dueDate && 'Due ' + task.dueDate].filter(Boolean);
    info.append(node('h3', task.title), node('p', meta.join(' · '), 'metadata'));
    if (task.status !== 'open' || task.needsReview) info.append(node('p',
      [task.status !== 'open' && STATUS_LABELS[task.status], task.needsReview && 'New evidence to review'].filter(Boolean).join(' · '),
      'task-status'));
    const editTask = button('Edit', () => openEditor(task));
    editTask.className = 'task-edit';
    editTask.dataset.focusKey = 'edit-' + task.id;
    editTask.disabled = writing;
    editTask.setAttribute('aria-label', 'Edit ' + task.title);
    body.append(check, info, editTask);
    row.append(body);

    const details = node('details', '', 'task-context');
    details.open = expanded.has(task.id);
    details.addEventListener('toggle', () => {
      if (details.open) expanded.add(task.id);
      else expanded.delete(task.id);
    });
    details.append(node('summary', task.evidence.length ? 'Details and evidence' : 'Details'));
    for (const [label, value] of [
      ['Next action', task.nextAction], ['Decision', task.decision], ['Crew member', task.crew],
      ['Hold reason', task.holdReason], ['Review on', task.reviewDate]
    ]) {
      if (value) details.append(node('p', label + ' · ' + value));
    }
    details.append(node('p', task.evidenceAssessment === 'user_reviewed' ? 'Evidence reviewed when added' :
      'Added manually', 'metadata'));
    const updated = node('time', 'Updated ' + new Date(task.updatedAt).toLocaleString(), 'metadata');
    updated.dateTime = task.updatedAt;
    details.append(updated);
    if (task.evidence.length) details.append(sourceList(task.evidence, 'quote'));
    details.append(button('Discuss in The Lake', () => discuss([task])));
    if (task.needsReview) {
      const clear = button('Mark new evidence reviewed', () => statusChanges([{
        id: task.id, revision: task.revision, acknowledgeEvidence: true
      }], { allowUndo: false }));
      clear.disabled = writing;
      details.append(clear);
    }
    row.append(details);
    return row;
  }

  function renderBulk() {
    $('bulk-actions').hidden = !selecting;
    $('select-tasks').setAttribute('aria-pressed', String(selecting));
    $('selection-count').textContent = selection.size + ' selected';
    $('finish-selection').disabled = writing || !tasks.some(task => selection.has(task.id) && !isResolved(task));
    $('dismiss-selection').disabled = writing || !tasks.some(task => selection.has(task.id) && task.status !== 'dismissed');
    $('discuss-selection').disabled = writing || !selection.size;
  }

  async function discuss(chosen) {
    const owner = accountId;
    if (!owner || !chosen.length) return;
    const parts = chosen.slice(0, 12).map(task => [
      task.title, 'Status · ' + STATUS_LABELS[task.status],
      task.project && 'Project · ' + task.project,
      task.dueDate && 'Due · ' + task.dueDate,
      task.nextAction && 'Next action · ' + task.nextAction
    ].filter(Boolean).join('\n'));
    const file = new File([parts.join('\n\n')], 'lake-actions.txt', { type: 'text/plain' });
    try {
      const id = await LakeSessionStore.stagePackage(file, owner);
      if (accountId === owner) location.assign('/#lake-evidence=' + id);
    } catch {
      serviceStatus('The browser could not stage these actions for a Tide.');
    }
  }

  function render() {
    const focusKey = document.activeElement?.dataset.focusKey;
    renderViews();
    const visible = filterTasks(optimisticBase || tasks, view, $('query').value, $('sort').value);
    const shownTasks = optimisticBase ? new Map(tasks.map(task => [task.id, task])) : null;
    $('tasks').replaceChildren(...visible.map(task => taskRow(shownTasks?.get(task.id) || task)));
    $('empty-state').hidden = visible.length > 0;
    $('empty-state').textContent = $('query').value.trim() ? 'No tasks match your search.' :
      (view === 'all' ? 'Add a task or bring in selected evidence from Lake SOURCE.' : 'No tasks in this view.');
    renderBulk();
    if (focusKey) {
      const restored = [...document.querySelectorAll('[data-focus-key]')].find(control =>
        control.dataset.focusKey === focusKey && !control.disabled);
      if (restored) restored.focus({ preventScroll: true });
      else if (!writing) $('view-title').focus({ preventScroll: true });
    }
  }

  function transitionStatusText(changes, saved, before) {
    if (saved.length > 1) return saved.length + ' tasks updated.';
    const task = saved[0];
    if (changes[0].acknowledgeEvidence) return 'New evidence reviewed.';
    if (task.status === 'open' && before[0].status !== 'open') return 'Task reopened.';
    return 'Marked ' + STATUS_LABELS[task.status].toLowerCase() + '.';
  }

  async function statusChanges(changes, { allowUndo = true } = {}) {
    if (writing || !changes.length) return;
    const marker = ++generation;
    const originals = tasks;
    const previous = changes.map(change => originals.find(task => task.id === change.id));
    if (previous.some(task => !task)) return;
    const startingFocus = document.activeElement?.dataset.focusKey;
    writing = true;
    optimisticBase = originals;
    undoChanges = null;
    retryChanges = null;
    replaceTasks(previous.map((task, index) => ({
      ...task, ...(changes[index].status ? { status: changes[index].status } : {}),
      ...(changes[index].acknowledgeEvidence ? { needsReview: false } : {})
    })));
    feedback('Saving to your Lake account…');
    render();
    let refresh = false;
    try {
      const data = await api('/updates', 'POST', { changes });
      if (marker !== generation) return;
      replaceTasks(data.tasks);
      selection.clear();
      if (allowUndo) undoChanges = data.tasks.map((task, index) => ({
        id: task.id, revision: task.revision, status: previous[index].status
      }));
      feedback(transitionStatusText(changes, data.tasks, previous));
    } catch (error) {
      if (marker !== generation) return;
      tasks = originals;
      refresh = [401, 409].includes(error.status);
      if (!refresh) retryChanges = changes;
      feedback(describe(error));
    } finally {
      optimisticBase = null;
      writing = false;
      render();
      if (refresh) await load();
      if (startingFocus && document.activeElement === document.body) {
        const restore = [...document.querySelectorAll('[data-focus-key]')].find(control =>
          control.dataset.focusKey === startingFocus && !control.disabled);
        (restore || (undoChanges?.length && $('undo')) || $('view-title')).focus({ preventScroll: true });
      }
    }
  }

  function bulk(dismiss) {
    const chosen = tasks.filter(task => selection.has(task.id) && (dismiss ? task.status !== 'dismissed' : !isResolved(task)));
    if (chosen.length > 50) {
      feedback('Select up to 50 tasks at a time.');
      return;
    }
    return statusChanges(chosen.map(task => ({
      id: task.id, revision: task.revision, status: dismiss ? 'dismissed' : completedStatus(task)
    })));
  }

  function editorFields() {
    $('hold-fields').hidden = fields.status.value !== 'on_hold';
    $('decision-field').hidden = (editing?.kind || fields.kind.value) !== 'decision';
  }

  function openEditor(task) {
    editing = task;
    form.reset();
    $('editor-title').textContent = task ? 'Edit task' : 'Add task';
    $('editor-feedback').textContent = '';
    $('reload-editor').hidden = true;
    $('save-task').disabled = false;
    $('kind-field').hidden = Boolean(task);
    $('status-field').hidden = !task;
    fields.status.replaceChildren();
    if (task) {
      const statuses = task.kind === 'fyi' ? ['open', 'reviewed', 'dismissed'] :
        ['open', 'waiting_on_others', 'on_hold', 'completed', 'dismissed'];
      fields.status.append(...statuses.map(status => new Option(STATUS_LABELS[status], status)));
      for (const field of fields) {
        if (Object.hasOwn(task, field.name)) field.value = task[field.name];
      }
    }
    editorFields();
    editor.showModal();
    fields.title.focus();
  }

  async function saveTask(event) {
    event.preventDefault();
    if (writing) return;
    const task = editing;
    const { status, ...details } = Object.fromEntries(new FormData(form));
    const marker = ++generation;
    writing = true;
    $('save-task').disabled = true;
    $('editor-feedback').textContent = 'Saving…';
    let refresh = false;
    let staleDraft = false;
    try {
      const result = task ? await api('/tasks/' + task.id, 'PATCH', { status, revision: task.revision, details }) :
        await api('/tasks', 'POST', details);
      if (marker !== generation) return;
      replaceTasks([result.task]);
      retryChanges = null;
      undoChanges = task && task.status !== result.task.status ?
        [{ id: task.id, revision: result.task.revision, status: task.status }] : null;
      editor.close();
      feedback(result.merged ? 'A matching task is already in the Action Center.' : 'Task saved to your account.');
    } catch (error) {
      if (marker !== generation) return;
      refresh = ['task_changed', 'concurrent_update', 'action_account_changed'].includes(error.code) || error.status === 401;
      staleDraft = error.code === 'task_changed';
      $('reload-editor').hidden = !staleDraft;
      $('editor-feedback').textContent = describe(error);
    } finally {
      writing = false;
      $('save-task').disabled = staleDraft;
      render();
      if (refresh) await load();
    }
  }

  $('add-task').addEventListener('click', () => { if (!writing && accountId) openEditor(); });
  $('close-editor').addEventListener('click', () => editor.close());
  $('reload-editor').addEventListener('click', async () => {
    await load();
    const latest = tasks.find(task => task.id === editing?.id);
    if (!latest || !editor.open) return;
    editor.close();
    openEditor(latest);
  });
  $('select-tasks').addEventListener('click', () => {
    selecting = !selecting;
    selection.clear();
    render();
  });
  $('finish-selection').addEventListener('click', () => bulk(false));
  $('dismiss-selection').addEventListener('click', () => bulk(true));
  $('discuss-selection').addEventListener('click', () => discuss(tasks.filter(task => selection.has(task.id))));
  $('undo').addEventListener('click', () => statusChanges(undoChanges || [], { allowUndo: false }));
  $('retry-edit').addEventListener('click', () => statusChanges(retryChanges || []));
  $('query').addEventListener('input', () => {
    selection.clear();
    render();
  });
  $('sort').addEventListener('change', render);
  $('find-actions').addEventListener('click', analyze);
  $('discard-evidence').addEventListener('click', () => {
    sources = [];
    proposals = [];
    $('evidence-feedback').textContent = '';
    renderEvidence();
  });
  $('retry-load').addEventListener('click', load);
  fields.kind.addEventListener('change', editorFields);
  fields.status.addEventListener('change', editorFields);
  form.addEventListener('submit', saveTask);
  window.addEventListener('online', load);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
  setInterval(() => { if (!document.hidden) load(); }, 45_000);
  if (typeof BroadcastChannel === 'function') {
    const channel = new BroadcastChannel('lake-account');
    channel.addEventListener('message', event => {
      if (event.data === 'signed-out') {
        clearAccount();
        serviceStatus(messages.lake_sign_in_required, true);
      }
    });
  }
  load();
})();
