(function (root, build) {
  const api = build(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.LakeLiveVoice = api;
})(globalThis, function (root) {
  'use strict';

  function createTranscript() {
    const items = new Map();
    const responses = new Map();
    let sequence = 0;
    let listening = false;
    let speaking = false;
    let gap = false;

    function item(id, role, timestamp) {
      if (!id) return null;
      if (!items.has(id)) items.set(id, { id, role, timestamp, order: sequence++ });
      return items.get(id);
    }

    function response(id) {
      if (!id) return null;
      if (!responses.has(id)) responses.set(id, {});
      return responses.get(id);
    }

    function receive(event, sourceEpoch, receivedAt = Date.now()) {
      const { type, item_id: id, response_id: responseId } = event;
      if (type === 'input_audio_buffer.speech_started') {
        listening = true;
        item(id, 'user', event.audio_start_ms === undefined ? receivedAt : sourceEpoch + event.audio_start_ms);
      }
      if (type === 'input_audio_buffer.speech_stopped' || type === 'input_audio_buffer.committed') listening = false;
      if (type === 'input_audio_buffer.committed') {
        const committed = item(id, 'user', receivedAt);
        if (committed) committed.pending = true;
      }
      if (event.item?.role === 'user' || event.item?.role === 'assistant') item(event.item.id, event.item.role, receivedAt);
      if (type === 'conversation.item.input_audio_transcription.completed') {
        const user = item(id, 'user', receivedAt);
        if (user) {
          user.pending = false;
          user.text = event.transcript?.trim() || '';
        }
      }
      if (type === 'conversation.item.input_audio_transcription.failed') {
        const user = item(id, 'user', receivedAt);
        if (user) { user.pending = false; user.text = '[Speech could not be transcribed]'; }
        gap = true;
      }
      if (type === 'response.output_audio_transcript.delta' || type === 'response.output_audio_transcript.done') {
        const model = item(id, 'assistant', receivedAt);
        const output = response(responseId);
        if (model && output) {
          model.response = output;
          if (type.endsWith('.done')) model.text = event.transcript?.trim() || '';
        }
      }
      if (type === 'response.done') {
        const output = response(event.response?.id);
        if (output) output.status = event.response.status;
      }
      if (type.startsWith('output_audio_buffer.')) {
        const output = response(responseId);
        if (type === 'output_audio_buffer.started') {
          speaking = true;
          if (output) output.started = true;
        } else {
          speaking = false;
          if (output) output.playback = type === 'output_audio_buffer.stopped' ?
            (event.outputUnavailable ? 'unavailable' : 'drained') : 'interrupted';
        }
      }
      if (type === 'conversation.item.truncated') {
        const output = items.get(id)?.response;
        if (output) output.playback = 'interrupted';
      }
    }

    function interruptConnection() {
      if (listening || speaking || [...items.values()].some(entry => entry.pending)) gap = true;
      for (const output of responses.values()) {
        if (output.started && !output.playback) output.playback = 'interrupted';
      }
      listening = false;
      speaking = false;
      for (const entry of items.values()) entry.pending = false;
    }

    function turns() {
      return Array.from(items.values()).sort((left, right) => left.timestamp - right.timestamp || left.order - right.order)
        .flatMap(({ id, role, timestamp, text, response: output }) => {
          if (role === 'assistant') {
            if (!output?.started) return [];
            if (output.playback === 'unavailable') {
              return [{ id, role, timestamp, text: '[Reply audio did not play]', interrupted: true }];
            }
            if (output.playback === 'interrupted' || (output.playback === 'drained' && output.status && output.status !== 'completed')) {
              return [{ id, role, timestamp, text: '[Reply interrupted]', interrupted: true }];
            }
            if (output.playback !== 'drained' || output.status !== 'completed') return [];
          }
          return text ? [{ id, role, timestamp, text }] : [];
        });
    }

    return { receive, turns, interruptConnection,
      get listening() { return listening; }, get speaking() { return speaking; },
      get complete() { return !gap && !listening && !speaking && ![...items.values()].some(entry => entry.pending); }
    };
  }

  let active;

  function open(options = {}) {
    if (active) { active.show(); return active; }
    active = buildDialog(options);
    active.show();
    return active;
  }

  function close() { return active?.close(); }

  function buildDialog(options) {
    const document = root.document;
    const create = (tag, text) => {
      const element = document.createElement(tag);
      if (text) element.textContent = text;
      return element;
    };
    const id = root.crypto.randomUUID();
    const dialog = create('dialog');
    dialog.className = 'lake-live-dialog';
    dialog.setAttribute('aria-label', 'Live call with The Lake');
    const header = create('header');
    const title = create('h2', 'Live call with The Lake');
    const minimize = create('button', '−');
    minimize.setAttribute('aria-label', 'Minimize live call');
    minimize.type = 'button';
    header.append(title, minimize);
    const orb = create('div', '🌊');
    orb.className = 'lake-live-orb';
    orb.setAttribute('aria-hidden', 'true');
    const status = create('p', 'Checking live audio…');
    status.className = 'lake-live-status';
    status.setAttribute('role', 'status');
    const disclosure = create('p', 'Microphone audio goes to OpenAI during the call. The Lake saves text only. Your browser and device control background audio and Bluetooth routing.');
    disclosure.className = 'lake-live-hint';

    const settings = create('details');
    settings.className = 'lake-live-preferences';
    settings.append(create('summary', 'Voice and privacy'));
    const preferences = create('div');
    preferences.className = 'lake-live-preference-grid';
    const select = (label, entries, selected) => {
      const wrapper = create('label', label);
      const field = create('select');
      for (const [value, caption] of entries) field.add(new root.Option(caption, value));
      if (Array.from(field.options).some(option => option.value === selected)) field.value = selected;
      wrapper.append(field);
      preferences.append(wrapper);
      return field;
    };
    const languages = [
      ['auto', 'Automatic'], ['en', 'English'], ['uk', 'Ukrainian'], ['es', 'Spanish'], ['pt', 'Portuguese'],
      ['fr', 'French'], ['de', 'German'], ['it', 'Italian'], ['nl', 'Dutch'], ['pl', 'Polish'], ['ru', 'Russian'],
      ['hi', 'Hindi'], ['ja', 'Japanese'], ['ko', 'Korean'], ['id', 'Indonesian'], ['zh', 'Mandarin Chinese']
    ];
    const lang = select('Input language', languages, options.language || 'auto');
    const outputLang = select('Spoken language', languages, options.outputLanguage || 'en');
    const voice = select('Voice', [['marin', 'Marin']], options.voice || 'marin');
    const accent = select('Accent request', [['en-UA', 'English with Ukrainian pronunciation'], ['auto', 'Voice default'],
      ...Object.entries(root.LakeAudioPronunciation || {}).filter(([code]) => code !== 'auto').map(([code, setting]) => [code, setting[0]])],
    options.accent || 'en-UA');
    const character = select('Voice presentation', [['feminine', 'Feminine'], ['masculine', 'Masculine'], ['default', 'Voice default']], options.character || 'feminine');
    const accentHint = create('p', 'Accent and presentation are requests to the selected voice. Results vary with the selected voice and language.');
    accentHint.className = 'lake-live-hint';
    settings.append(preferences, accentHint);
    const privacy = create('div');
    privacy.className = 'lake-live-privacy';
    const checkbox = (label, value) => {
      const wrapper = create('label');
      const box = create('input');
      box.type = 'checkbox';
      box.checked = value;
      wrapper.append(box, document.createTextNode(label));
      privacy.append(wrapper);
      return box;
    };
    const save = checkbox('Save a transcript to a Tide', true);
    const followups = typeof options.onEnd === 'function' && options.allowFollowups !== false
      ? checkbox('Review follow-ups after saving', false) : undefined;
    const useContext = typeof options.context === 'string' && options.context.trim()
      ? checkbox('Share the prepared Tide and Crew context with OpenAI for this call', false) : undefined;
    const caption = create('div');
    caption.className = 'lake-live-caption';
    caption.hidden = true;
    const audio = create('audio');
    audio.hidden = true;
    const actions = create('div');
    actions.className = 'lake-live-actions';
    const button = (label, fn, css) => {
      const node = create('button', label);
      node.type = 'button';
      if (css) node.className = css;
      node.addEventListener('click', fn);
      actions.append(node);
      return node;
    };
    const start = button('Start call', () => void connect(), 'lake-live-start');
    const mute = button('Mute', toggleMute);
    const stopSpeech = button('Stop reply', () => transport?.interrupt());
    const output = button('Choose audio output', () => void transport?.chooseOutput().catch(() => { status.textContent = 'Audio output selection was unavailable.'; }));
    const resume = button('Enable speaker audio', () => void transport?.resumeOutput());
    const finish = button('End call', () => void end('ended'), 'lake-live-end');
    const retrySave = button('Retry saving transcript', () => void saveFinal());
    const download = button('Download transcript', downloadFinal);
    const fallback = typeof options.onFallback === 'function' ? button('Open Lake Voice', () => {
      void closeDialog().then(options.onFallback);
    }) : undefined;
    start.disabled = true;
    dialog.append(header, orb, status, disclosure, settings, privacy, caption, actions, audio);
    document.body.append(dialog);
    const badge = create('button', 'Live call');
    badge.className = 'lake-live-badge';
    badge.type = 'button';
    badge.hidden = true;
    badge.addEventListener('click', show);
    document.body.append(badge);

    const transcript = createTranscript();
    let transport;
    let transportState = 'idle';
    let config;
    let startedAt;
    let sourceEpoch;
    let speakerBlocked = false;
    let audioInterrupted = false;
    let ending = false;
    let finalized = false;
    let checkpoint = '';
    let checkpointError = false;
    let pending = Promise.resolve();
    let statusMessage = '';
    let endingWork;
    let finalResult;
    let finalSaveFailed = false;
    let reviewCancelled = false;
    render();

    minimize.addEventListener('click', () => {
      if (!startedAt || finalized) { dispose(); return; }
      dialog.close();
      badge.hidden = false;
    });
    save.addEventListener('change', render);
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      minimize.click();
    });
    root.addEventListener('pagehide', onLeave);
    void root.LakeAudioSession.getConfig().then(result => { config = result; render(); });
    const controller = { show, close: closeDialog };
    return controller;

    function show() {
      if (!dialog.open) dialog.showModal();
      badge.hidden = true;
    }

    function packet(reason) {
      return {
        id, startedAt, endedAt: Date.now(), turns: transcript.turns(), complete: transcript.complete,
        save: save.checked, reviewFollowups: !reviewCancelled && Boolean(followups?.checked), reason
      };
    }

    function persistCheckpoint() {
      if (!options.onTranscript || !save.checked) return;
      const snapshot = packet('ongoing');
      const key = JSON.stringify(snapshot.turns);
      if (!snapshot.turns.length || key === checkpoint) return;
      checkpoint = key;
      pending = pending.then(async () => { checkpointError = await options.onTranscript(snapshot) === false; })
        .catch(() => { checkpointError = true; });
    }

    function handleEvent(event) {
      if (finalized) return;
      if (event.type === 'lake.audio.output_blocked') speakerBlocked = true;
      if (event.type === 'lake.audio.output_playing') speakerBlocked = false;
      if (event.type === 'lake.audio.input_interrupted') audioInterrupted = true;
      if (event.type === 'lake.audio.input_resumed') audioInterrupted = false;
      if (event.type === 'error' && event.errorCode !== 'response_cancel_not_active' && !ending) {
        statusMessage = 'The voice service reported an error. Continue speaking or reconnect.';
      }
      const settling = event.type.includes('input_audio') || event.type === 'output_audio_buffer.cleared' ||
        event.type === 'output_audio_buffer.stopped' || event.type === 'conversation.item.truncated';
      if (!ending || settling) {
        const outputUnavailable = speakerBlocked || (ending && event.type === 'output_audio_buffer.stopped');
        transcript.receive({ ...event, outputUnavailable }, sourceEpoch);
      }
      if (event.type.endsWith('.completed') || event.type === 'response.done' || event.type.startsWith('output_audio_buffer.') ||
          event.type === 'conversation.item.truncated' || event.type.endsWith('.failed')) persistCheckpoint();
      render();
    }

    async function connect() {
      if (start.disabled || ending || finalized) return;
      const reconnecting = Boolean(startedAt);
      const before = transport?.muted || false;
      transport?.close();
      if (reconnecting) transcript.interruptConnection();
      startedAt ||= Date.now();
      sourceEpoch = Date.now();
      statusMessage = '';
      speakerBlocked = false;
      audioInterrupted = false;
      audio.muted = false;
      let sourceConnected = false;
      const continuity = reconnecting ? transcript.turns().filter(turn => !turn.interrupted).slice(-10)
        .map(({ role, text }) => `${role === 'user' ? 'Caller' : 'Lake'}: ${text}`).join('\n').slice(-4000) : undefined;
      transport = root.LakeAudioSession.create({ mode: 'call', output: audio, muted: before,
        voice: voice.value, language: lang.value, accent: accent.value, outputLanguage: outputLang.value,
        character: character.value, context: useContext?.checked ? options.context : undefined, continuity,
        onEvent: handleEvent, onMetric: options.onMetric,
        onState(state, message) {
          transportState = state;
          if (state === 'connected' && !sourceConnected) { sourceEpoch = Date.now(); sourceConnected = true; }
          if (state === 'failed') {
            statusMessage = message;
            transcript.interruptConnection();
            persistCheckpoint();
          }
          render();
        }
      });
      try { await transport.connect(); }
      catch (error) { statusMessage = error.message; render(); }
    }

    function toggleMute() {
      transport?.setMuted(!transport.muted);
      render();
    }

    function onLeave() {
      if (!ending && !finalized) void end('page_left', true);
    }

    async function closeDialog() {
      reviewCancelled = true;
      if (finalResult) finalResult.reviewFollowups = false;
      if (ending && transport) transport.close();
      await end('closed', true);
      if (active === controller) dispose();
    }

    function end(reason, immediate = false) {
      if (endingWork) return endingWork;
      if (!startedAt) { dispose(); return; }
      endingWork = finishCall(reason, immediate);
      return endingWork;
    }

    async function finishCall(reason, immediate) {
      ending = true;
      const connected = transportState === 'connected';
      if (transport) {
        audio.muted = true;
        transport.flush();
        transport.stopInput();
        transport.interrupt();
      }
      if (!immediate && connected && (transcript.speaking || !transcript.complete)) {
        render();
        await new Promise(resolve => root.setTimeout(resolve, 2200));
      }
      const complete = transcript.complete;
      transcript.interruptConnection();
      transport?.close();
      finalResult = { ...packet(reason), complete };
      finalized = true;
      ending = false;
      render();
      await pending;
      await saveFinal();
    }

    async function saveFinal() {
      const snapshot = finalResult;
      if (!snapshot || retrySave.disabled) return;
      retrySave.disabled = true;
      finalSaveFailed = false;
      try {
        const result = await options.onEnd?.(snapshot);
        if (snapshot.save && snapshot.turns.length && typeof options.onEnd === 'function') {
          finalSaveFailed = result === false;
          statusMessage = finalSaveFailed ? 'The call ended. Saving the transcript could not finish.' : 'Call ended. Transcript saved.';
        } else if (checkpointError) { finalSaveFailed = true; statusMessage = 'The call ended. Saving the transcript could not finish.'; }
        else statusMessage = 'Call ended.';
      } catch { finalSaveFailed = true; statusMessage = 'The call ended. Saving the transcript could not finish.'; }
      retrySave.disabled = false;
      render();
    }

    function downloadFinal() {
      if (!finalResult?.turns.length) return;
      const lines = finalResult.turns.map(({ role, timestamp, text }) =>
        `[${new Date(timestamp).toLocaleTimeString()}] ${role === 'user' ? 'You' : 'The Lake'}\n${text}`);
      const anchor = create('a');
      anchor.download = `lake-call-${new Date(startedAt).toISOString().slice(0, 10)}.txt`;
      anchor.href = root.URL.createObjectURL(new root.Blob([lines.join('\n\n')], { type: 'text/plain;charset=utf-8' }));
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      root.setTimeout(() => root.URL.revokeObjectURL(anchor.href), 30000);
    }

    function dispose() {
      dialog.remove();
      badge.remove();
      root.removeEventListener('pagehide', onLeave);
      if (active === controller) active = undefined;
    }

    function render() {
      const connected = transportState === 'connected';
      const inProgress = ['requesting', 'connecting'].includes(transportState);
      let text = statusMessage;
      if (finalized) text ||= 'Call ended.';
      else if (ending) text = 'Ending call and finishing the transcript…';
      else if (inProgress) text = transportState === 'requesting' ? 'Waiting for microphone access…' : 'Connecting call…';
      else if (!config) text = 'Checking live audio…';
      else if (!config.browserSupported) text = 'This browser cannot start a live call. Dictation and read-aloud are still available.';
      else if (config.unavailable) text = 'Live audio is temporarily unavailable. Open Live Call again to retry.';
      else if (!config.account) text = 'Sign in to The Lake to start a live call.';
      else if (!config.call) text = 'Live calls are unavailable on this server. Dictation and read-aloud are still available.';
      else if (transportState === 'disconnected') text = 'Connection interrupted. Waiting to reconnect…';
      else if (connected) text ||= speakerBlocked ? 'Tap Enable speaker audio to hear The Lake.' :
        audioInterrupted ? 'Your device has paused the microphone.' :
          transport?.muted ? 'Connected. Microphone muted.' : transcript.speaking ? 'The Lake is speaking.' :
            transcript.listening ? 'Listening to you…' : 'Connected. Speak whenever you’re ready.';
      else text ||= 'Ready to connect';
      if (status.textContent !== text) status.textContent = text;
      if (config?.voices?.length && voice.options.length === 1) {
        const selected = options.voice || config.defaultVoice;
        voice.replaceChildren(...config.voices.map(value => new root.Option(value[0].toUpperCase() + value.slice(1), value)));
        if (config.voices.includes(selected)) voice.value = selected;
      }
      orb.dataset.state = !ending && connected && !speakerBlocked && transcript.speaking ? 'speaking' :
        !ending && connected && !audioInterrupted && !transport?.muted && transcript.listening ? 'listening' : 'still';
      const latest = transcript.turns().at(-1);
      caption.hidden = !latest;
      if (latest) caption.textContent = `${latest.role === 'user' ? 'You' : 'The Lake'} · ${latest.text}`;
      start.hidden = connected || inProgress || ending || finalized;
      start.disabled = !config?.call;
      start.textContent = startedAt ? 'Reconnect' : 'Start call';
      disclosure.hidden = Boolean(startedAt);
      privacy.hidden = Boolean(startedAt);
      settings.hidden = connected || inProgress || ending || finalized;
      if (followups) followups.disabled = !save.checked;
      mute.hidden = !connected || ending || finalized;
      mute.textContent = transport?.muted ? 'Unmute' : 'Mute';
      mute.setAttribute('aria-pressed', String(Boolean(transport?.muted)));
      stopSpeech.hidden = !connected || !transcript.speaking || ending || finalized;
      output.hidden = !connected || !transport?.canChooseOutput || ending || finalized;
      resume.hidden = !connected || !speakerBlocked || ending || finalized;
      finish.hidden = !startedAt || finalized;
      finish.disabled = ending;
      retrySave.hidden = !finalized || !finalSaveFailed || typeof options.onEnd !== 'function';
      download.hidden = !finalized || !finalResult?.turns.length;
      if (fallback) fallback.hidden = !config || Boolean(config.call) || Boolean(startedAt);
      minimize.textContent = !startedAt || finalized ? '×' : '−';
      minimize.setAttribute('aria-label', !startedAt || finalized ? 'Close live call' : 'Minimize live call');
      badge.textContent = finalized ? 'Call ended' : transport?.muted ? 'Live call · muted' : 'Live call';
    }
  }

  return { open, close, createTranscript };
});
