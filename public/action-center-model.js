((root) => {
  const STATUS_LABELS = Object.freeze({
    open: 'Open', waiting_on_others: 'Waiting on others', on_hold: 'On hold',
    completed: 'Completed', reviewed: 'Reviewed', dismissed: 'Dismissed'
  });
  const KIND_LABELS = Object.freeze({ action: 'Action', decision: 'Decision', fyi: 'FYI' });
  const VIEWS = Object.freeze([
    ['all', 'All tasks'], ['quick', 'Quick Wins'], ['decision', 'Needs Decision'], ['you', 'Waiting on You'],
    ['late', 'Overdue'], ['others', 'Waiting on Others'], ['hold', 'On Hold'], ['fyi', 'FYI'],
    ['done', 'Completed'], ['reviewed', 'Reviewed'], ['dismissed', 'Dismissed']
  ]);
  const isResolved = (task) => ['completed', 'reviewed', 'dismissed'].includes(task.status);
  const isFinished = (task) => task.status === 'completed' || task.status === 'reviewed';
  const completedStatus = (task) => task.kind === 'fyi' ? 'reviewed' : 'completed';
  const dateToday = (date = new Date()) => (
    [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('-')
  );

  function inView(task, view, today = dateToday()) {
    if (view === 'all') return true;
    if (view === 'done') return task.status === 'completed';
    if (view === 'reviewed') return task.status === 'reviewed';
    if (view === 'dismissed') return task.status === 'dismissed';
    if (isResolved(task)) return false;
    if (view === 'late') return task.kind !== 'fyi' && Boolean(task.dueDate && task.dueDate < today);
    if (view === 'others') return task.status === 'waiting_on_others';
    if (view === 'hold') return task.status === 'on_hold';
    if (task.status !== 'open') return false;
    if (view === 'quick') return task.kind !== 'fyi' && task.effort === 'quick';
    if (view === 'you') return task.kind !== 'fyi' && task.actor === 'you';
    if (view === 'decision') return task.kind === 'decision';
    return view === 'fyi' && task.kind === 'fyi';
  }

  function filterTasks(tasks, view, query, order, today = dateToday()) {
    const search = query.trim().toLowerCase().split(/\s+/);
    return [...new Map(tasks.map(task => [task.id, task])).values()].filter(task => {
      if (!inView(task, view, today)) return false;
      const haystack = [task.title, task.owner, task.crew, task.project, task.nextAction, task.decision, task.holdReason,
        ...task.evidence.flatMap(item => [item.label, item.quote])].join(' ').toLowerCase();
      return search.every(word => haystack.includes(word));
    }).sort((first, second) => {
      if (order === 'title') return first.title.localeCompare(second.title);
      if (order === 'due') return (first.dueDate || '9999').localeCompare(second.dueDate || '9999');
      return second.updatedAt.localeCompare(first.updatedAt);
    });
  }

  const model = Object.freeze({ STATUS_LABELS, KIND_LABELS, VIEWS, inView, isResolved, isFinished, completedStatus,
    filterTasks, dateToday });
  if (typeof module === 'object' && module.exports) module.exports = model;
  else root.LakeActionCenterModel = model;
})(globalThis);
