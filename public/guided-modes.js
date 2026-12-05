(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.LakeGuidedModes = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  const modes = {
    'career-coach': {
      command: 'work', label: 'Career Coach', icon: '🧭', endLabel: 'End coaching',
      opening: 'Help me work out what I want from my working life and how I might move toward it.'
    },
    coach: {
      command: 'coach', label: 'Coach', icon: '🧭', endLabel: 'End coaching',
      opening: 'Help me work through something that matters to me, one question at a time.'
    },
    'lost-found': {
      command: 'lostfound', label: 'Lost & Found', icon: '🔎', endLabel: 'End search',
      opening: 'Help me retrace what happened to an item I misplaced.'
    },
    '3q': {
      command: '3q', label: '3Q · Body, Heart & Mind', icon: '💬', endLabel: 'End 3Q',
      opening: 'Help me find three natural questions for my social conversation.'
    }
  };

  function action(value) {
    if (typeof value !== 'string') return null;
    const match = /^(career-coach|coach|lost-found|3q)-(start|turn|end)$/.exec(value);
    return match ? {mode: match[1], phase: match[2]} : null;
  }

  function active(history) {
    for (let index = history.length - 1; index >= 0; index--) {
      const message = history[index];
      if (message.role === 'assistant' && message.guidedCompleted === '3q') return null;
      if (message.role !== 'user') continue;
      const guided = action(message.action);
      if (guided?.phase === 'start') return {mode: guided.mode, type: message.coachingType};
      if (guided?.phase === 'end' || message.action === 'debate-start' || message.mirror?.control === 'start') return null;
    }
    return null;
  }

  function fromCommand(code) {
    return Object.keys(modes).find(mode => modes[mode].command === code);
  }

  return {modes, action, active, fromCommand};
});
