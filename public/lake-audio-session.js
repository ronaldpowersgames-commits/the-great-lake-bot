(function (root, build) {
  const api = build(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.LakeAudioSession = api;
})(globalThis, function (root) {
  'use strict';

  const endpoint = '/live-voice';
  const eventTypes = new Set([
    'session.created', 'session.updated', 'transcription_session.created', 'transcription_session.updated',
    'input_audio_buffer.speech_started', 'input_audio_buffer.speech_stopped', 'input_audio_buffer.committed',
    'conversation.item.input_audio_transcription.delta', 'conversation.item.input_audio_transcription.completed',
    'conversation.item.input_audio_transcription.failed', 'conversation.item.added', 'conversation.item.created',
    'conversation.item.truncated', 'response.created', 'response.done', 'response.output_audio_transcript.delta',
    'response.output_audio_transcript.done', 'output_audio_buffer.started', 'output_audio_buffer.stopped',
    'output_audio_buffer.cleared', 'error'
  ]);
  let activeSession;

  function supported(env = root) {
    return env.isSecureContext !== false && typeof env.RTCPeerConnection === 'function' &&
      typeof env.navigator?.mediaDevices?.getUserMedia === 'function';
  }

  function canTranscribe(env) { return typeof (env.AudioContext || env.webkitAudioContext) === 'function'; }

  function prepareTranscriptionAudio(env = root) {
    const AudioContext = env.AudioContext || env.webkitAudioContext;
    if (!AudioContext) return undefined;
    try {
      const context = new AudioContext();
      void context.resume().catch(() => {});
      return context;
    } catch { return undefined; }
  }

  async function getConfig(env = root) {
    if (!supported(env)) return { call: false, transcription: false, browserSupported: false };
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 7000);
    try {
      const response = await env.fetch(endpoint + '/config', { credentials: 'same-origin', cache: 'no-store',
        signal: controller.signal });
      if (response.ok) {
        const config = await response.json();
        return { ...config, browserSupported: true, transcription: Boolean(config.transcription && canTranscribe(env)) };
      }
    } catch { /* Discovery is retryable. */ }
    finally { clearTimeout(timeout); }
    return { call: false, transcription: false, browserSupported: true, unavailable: true };
  }

  function providerEvent(data) {
    if (typeof data !== 'string' || data.length > 256 * 1024) return null;
    let message;
    try { message = JSON.parse(data); } catch { return null; }
    if (!eventTypes.has(message?.type)) return null;
    const event = { type: message.type };
    for (const field of ['event_id', 'item_id', 'previous_item_id', 'response_id']) {
      if (typeof message[field] === 'string') event[field] = message[field].slice(0, 192);
    }
    for (const field of ['audio_start_ms', 'audio_end_ms', 'content_index']) {
      if (Number.isFinite(message[field]) && message[field] >= 0) event[field] = message[field];
    }
    for (const field of ['transcript', 'delta']) {
      if (typeof message[field] === 'string') event[field] = message[field].slice(0, 64000);
    }
    if (message.item?.type === 'message' && ['user', 'assistant'].includes(message.item.role)) {
      event.item = { id: String(message.item.id || '').slice(0, 192), type: 'message', role: message.item.role };
    }
    if (message.response && typeof message.response.id === 'string') {
      event.response = { id: message.response.id.slice(0, 192), status: message.response.status };
    }
    // Session configuration, API error bodies and raw audio buffers never leave the transport adapter.
    if (message.session?.type === 'realtime' || message.session?.type === 'transcription') event.sessionType = message.session.type;
    if (typeof message.error?.code === 'string') event.errorCode = message.error.code.slice(0, 80);
    if (typeof message.error?.event_id === 'string') event.requestEventId = message.error.event_id.slice(0, 192);
    return event;
  }

  function create(options = {}, env = root) {
    const { mode = 'call', output, onState, onEvent, onMetric } = options;
    if (!['call', 'transcription'].includes(mode)) throw new Error('Unknown live audio mode.');
    const scheduleMeter = env.setInterval?.bind(env) || setInterval;
    const cancelMeter = env.clearInterval?.bind(env) || clearInterval;
    let state = 'idle';
    let connection;
    let muted = Boolean(options.muted);
    const session = { connect, close, setMuted, flush, stopInput, interrupt, resumeOutput, chooseOutput,
      get state() { return state; }, get muted() { return muted; },
      get canChooseOutput() { return Boolean(output?.setSinkId && env.navigator.mediaDevices?.selectAudioOutput); } };
    return session;

    function setState(next, detail) {
      if (next === state) return;
      state = next;
      onState?.(state, detail);
    }

    function emit(type, detail) { onEvent?.({ type, ...detail }); }
    function current(candidate) { return connection === candidate && !candidate.released; }
    function tick() { return env.performance?.now() ?? Date.now(); }

    async function connect() {
      if (connection) return;
      if (!supported(env)) throw new Error('This browser does not support live audio.');
      if (mode === 'transcription' && !canTranscribe(env)) throw new Error('This browser cannot process live transcription.');
      if (activeSession && activeSession !== session) throw new Error('End the other Lake audio session first.');
      activeSession = session;
      const attempt = { controller: new AbortController(), listeners: [], ready: false, eventIds: new Set() };
      connection = attempt;
      setState('requesting');
      try {
        if (mode === 'transcription') {
          attempt.meter = options.audioContext || prepareTranscriptionAudio(env);
          if (!attempt.meter) throw new Error('The browser could not start live transcription.');
          attempt.pendingCommits = [];
        }
        const stream = await (options.stream || env.navigator.mediaDevices.getUserMedia({ audio: {
          echoCancellation: true, noiseSuppression: true, autoGainControl: true,
          ...(options.deviceId && { deviceId: { exact: options.deviceId } })
        }, video: false }));
        attempt.ownsStream = !options.stream || options.stopProvidedStream === true;
        if (!current(attempt)) {
          if (attempt.ownsStream) stream.getTracks().forEach(track => track.stop());
          return;
        }
        attempt.stream = stream;
        attempt.track = stream.getAudioTracks().find(track => track.readyState !== 'ended');
        if (!attempt.track) throw new Error('A working microphone could not be found.');
        attempt.wasEnabled = attempt.track.enabled;
        // Only send input after signaling, transport and the correct provider mode are confirmed.
        setTrackEnabled(attempt);
        const audioSession = env.navigator.audioSession;
        if (audioSession) {
          try {
            attempt.audioSession = audioSession;
            attempt.previousAudioType = audioSession.type;
            attempt.audioType = 'play-and-record';
            audioSession.type = attempt.audioType;
            listen(attempt, audioSession, 'statechange', () => {
              attempt.audioInterrupted = audioSession.state === 'interrupted';
              setTrackEnabled(attempt);
              updateInterruption(attempt);
              if (!attempt.audioInterrupted && mode === 'call' && output?.paused && output.srcObject) void resumeOutput();
            });
          } catch { /* The browser controls audio routing when Audio Session is unavailable. */ }
        }
        listen(attempt, attempt.track, 'ended', () => {
          if (!attempt.inputStopped) fail(attempt, 'Microphone disconnected. Reconnect to continue.');
        });
        attempt.trackMuted = attempt.track.muted;
        listen(attempt, attempt.track, 'mute', () => { attempt.trackMuted = true; updateInterruption(attempt); });
        listen(attempt, attempt.track, 'unmute', () => { attempt.trackMuted = false; updateInterruption(attempt); });
        listen(attempt, env, 'pagehide', close);
        setState('connecting');
        const peer = attempt.peer = new env.RTCPeerConnection();
        const data = attempt.data = peer.createDataChannel('oai-events');
        peer.addTransceiver(attempt.track, { direction: mode === 'call' ? 'sendrecv' : 'sendonly', streams: [stream] });
        listen(attempt, peer, 'connectionstatechange', () => updatePeer(attempt));
        listen(attempt, peer, 'iceconnectionstatechange', () => updatePeer(attempt));
        listen(attempt, data, 'open', () => updatePeer(attempt));
        listen(attempt, data, 'message', message => receive(attempt, message.data));
        listen(attempt, data, 'close', () => fail(attempt, 'The voice connection ended. Reconnect to continue.'));
        listen(attempt, data, 'error', () => fail(attempt, 'The voice connection was interrupted.'));
        if (mode === 'call' && output) {
          output.autoplay = true;
          output.playsInline = true;
          listen(attempt, peer, 'track', ({ streams, track }) => {
            if (!current(attempt) || track.kind !== 'audio') return;
            output.srcObject = streams[0] || new env.MediaStream([track]);
            void resumeOutput();
          });
        }
        attempt.connectTimer = setTimeout(() => fail(attempt, 'The live audio connection timed out. Try reconnecting.'), 25000);
        const offer = await peer.createOffer();
        if (!current(attempt)) return;
        await peer.setLocalDescription(offer);
        if (!current(attempt)) return;
        const response = await env.fetch(endpoint + '/session', {
          method: 'POST', credentials: 'same-origin', cache: 'no-store', signal: attempt.controller.signal,
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
            mode, sdp: offer.sdp, voice: options.voice, language: options.language, accent: options.accent,
            outputLanguage: options.outputLanguage, character: options.character, vocabulary: options.vocabulary,
            context: options.context, continuity: options.continuity
          })
        });
        const answer = await response.json().catch(() => ({}));
        if (typeof answer.hangupTicket === 'string') attempt.ticket = answer.hangupTicket;
        if (!current(attempt)) { requestHangup(attempt); return; }
        if (!response.ok || typeof answer.sdp !== 'string') {
          throw new Error(answer.error || 'The live audio connection could not be started.');
        }
        await peer.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
        updatePeer(attempt);
      } catch (error) {
        if (!current(attempt)) return;
        let message = error.message || 'A live audio connection could not be started.';
        if (error.name === 'NotAllowedError') message = 'Allow microphone access in this browser to use live audio.';
        if (error.name === 'NotFoundError') message = 'Connect a microphone to use live audio.';
        fail(attempt, message);
        throw new Error(message);
      }
    }

    function listen(attempt, target, type, listener) {
      if (!target?.addEventListener) return;
      target.addEventListener(type, listener);
      attempt.listeners.push(() => target.removeEventListener(type, listener));
    }

    function setTrackEnabled(attempt) {
      if (attempt.track?.readyState === 'live') {
        attempt.track.enabled = Boolean(attempt.ready && !muted && !attempt.audioInterrupted &&
          !attempt.meterInterrupted && !attempt.networkInterrupted);
      }
    }

    function updateInterruption(attempt) {
      const interrupted = Boolean(attempt.trackMuted || attempt.audioInterrupted || attempt.meterInterrupted);
      if (interrupted === Boolean(attempt.reportedInterrupted)) return;
      attempt.reportedInterrupted = interrupted;
      emit(interrupted ? 'lake.audio.input_interrupted' : 'lake.audio.input_resumed');
    }

    function updatePeer(attempt) {
      if (!current(attempt) || !attempt.peer) return;
      const peerState = attempt.peer.connectionState || attempt.peer.iceConnectionState;
      if (peerState === 'failed' || peerState === 'closed') {
        fail(attempt, 'The voice connection ended. Reconnect to continue.');
        return;
      }
      if (peerState === 'disconnected') {
        attempt.networkInterrupted = true;
        setTrackEnabled(attempt);
        setState('disconnected');
        attempt.recoveryTimer ||= setTimeout(() => fail(attempt, 'Connection lost. Reconnect to continue.'), 9000);
        return;
      }
      if (!['connected', 'completed'].includes(peerState) || attempt.data.readyState !== 'open' || !attempt.providerReady) return;
      clearTimeout(attempt.connectTimer);
      clearTimeout(attempt.recoveryTimer);
      attempt.recoveryTimer = null;
      attempt.networkInterrupted = false;
      attempt.ready = true;
      if (mode === 'transcription' && !attempt.meterInterval) {
        try { startMeter(attempt); }
        catch { fail(attempt, 'The browser could not start its live transcription meter.'); return; }
      }
      setTrackEnabled(attempt);
      setState('connected');
      updateInterruption(attempt);
    }

    function startMeter(attempt) {
      const meter = attempt.meter;
      const source = attempt.meterSource = meter.createMediaStreamSource(attempt.stream);
      const analyser = attempt.analyser = meter.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      const initialTick = tick();
      let noiseFloor = 0.004;
      let candidateStart;
      let quietStart;
      const updateMeter = () => {
        const interrupted = meter.state !== 'running';
        if (interrupted === attempt.meterInterrupted) return;
        attempt.meterInterrupted = interrupted;
        setTrackEnabled(attempt);
        updateInterruption(attempt);
      };
      listen(attempt, meter, 'statechange', updateMeter);
      updateMeter();
      attempt.meterInterval = scheduleMeter(() => {
        if (!current(attempt)) return;
        if (muted || attempt.networkInterrupted || attempt.audioInterrupted || meter.state !== 'running') {
          if (attempt.localSegment) commitMeetingSegment(attempt);
          candidateStart = quietStart = undefined;
          return;
        }
        const elapsed = tick() - initialTick;
        analyser.getFloatTimeDomainData(samples);
        let power = 0;
        for (const sample of samples) power += sample * sample;
        samples.fill(0);
        const energy = Math.sqrt(power / samples.length);
        const vocal = energy >= Math.max(.012, noiseFloor * 3);
        if (!attempt.localSegment) {
          if (vocal) {
            candidateStart ??= elapsed;
            if (elapsed - candidateStart >= 65) {
              attempt.localSegment = { start: Math.round(candidateStart), end: Math.round(elapsed) };
              emit('input_audio_buffer.speech_started', { audio_start_ms: attempt.localSegment.start, timingSource: 'local-vad' });
            }
          } else {
            noiseFloor = noiseFloor * .92 + energy * .08;
            candidateStart = undefined;
          }
          return;
        }
        if (vocal) { quietStart = undefined; attempt.localSegment.end = Math.round(elapsed); }
        else quietStart ??= elapsed;
        if ((quietStart !== undefined && elapsed - quietStart >= 650) || elapsed - attempt.localSegment.start >= 15000) {
          commitMeetingSegment(attempt);
          candidateStart = quietStart = undefined;
        }
      }, 80);
    }

    function commitMeetingSegment(attempt) {
      const segment = attempt.localSegment;
      if (!segment) return false;
      attempt.localSegment = undefined;
      const requestId = `lake_${env.crypto?.randomUUID?.() || `${Date.now()}_${Math.random().toString(36).slice(2)}`}`;
      if (!send('input_audio_buffer.commit', requestId)) return false;
      if (attempt.pendingCommits.length >= 32) attempt.pendingCommits.shift();
      attempt.pendingCommits.push({ ...segment, requestId });
      emit('input_audio_buffer.speech_stopped', { audio_end_ms: segment.end, timingSource: 'local-vad' });
      return true;
    }

    function receive(attempt, raw) {
      if (!current(attempt)) return;
      const event = providerEvent(raw);
      if (!event) return;
      if (event.event_id) {
        if (attempt.eventIds.has(event.event_id)) return;
        if (attempt.eventIds.size >= 1024) attempt.eventIds.delete(attempt.eventIds.values().next().value);
        attempt.eventIds.add(event.event_id);
      }
      if (/^session\.(?:created|updated)$/.test(event.type) || /^transcription_session\.(?:created|updated)$/.test(event.type)) {
        const type = event.sessionType || (event.type.startsWith('transcription_') ? 'transcription' : 'realtime');
        if (type !== (mode === 'call' ? 'realtime' : 'transcription')) {
          fail(attempt, 'The live audio service returned the wrong session mode.');
          return;
        }
        attempt.providerReady = true;
        updatePeer(attempt);
      }
      if (event.type === 'input_audio_buffer.speech_started') {
        attempt.openInput = event.item_id;
        if (attempt.audioPlaying) attempt.interruptionStart = tick();
      }
      if (event.type === 'input_audio_buffer.speech_stopped' || event.type === 'input_audio_buffer.committed') {
        attempt.openInput = undefined;
        if (event.type === 'input_audio_buffer.speech_stopped') attempt.detectedSpeechEnd = tick();
      }
      if (mode === 'transcription' && event.type === 'input_audio_buffer.committed') {
        const segment = attempt.pendingCommits.shift();
        if (segment) Object.assign(event, { audio_start_ms: segment.start, audio_end_ms: segment.end, timingSource: 'local-vad' });
      }
      if (mode === 'transcription' && event.type === 'error' && event.requestEventId) {
        attempt.pendingCommits = attempt.pendingCommits.filter(segment => segment.requestId !== event.requestEventId);
      }
      if (event.type === 'output_audio_buffer.started') {
        attempt.audioPlaying = true;
        if (attempt.detectedSpeechEnd !== undefined) onMetric?.({ name: 'serverSpeechEndToOutput', ms: tick() - attempt.detectedSpeechEnd });
        attempt.detectedSpeechEnd = undefined;
      }
      if (event.type === 'output_audio_buffer.stopped' || event.type === 'output_audio_buffer.cleared') {
        attempt.audioPlaying = false;
        if (event.type === 'output_audio_buffer.cleared' && attempt.interruptionStart !== undefined) {
          onMetric?.({ name: 'serverInterruptionToOutputCleared', ms: tick() - attempt.interruptionStart });
        }
        attempt.interruptionStart = undefined;
      }
      onEvent?.(event);
    }

    function send(type, eventId) {
      const data = connection?.data;
      if (data?.readyState !== 'open' || data.bufferedAmount > 64 * 1024) return false;
      try { data.send(JSON.stringify({ type, ...(eventId && { event_id: eventId }) })); return true; }
      catch { return false; }
    }

    function setMuted(value) {
      muted = Boolean(value);
      if (connection) setTrackEnabled(connection);
    }

    function flush() {
      setMuted(true);
      if (mode === 'transcription') return connection ? commitMeetingSegment(connection) : false;
      if (!connection?.openInput || !send('input_audio_buffer.commit')) return false;
      connection.openInput = undefined;
      return true;
    }

    function stopInput() {
      setMuted(true);
      if (!connection?.ownsStream) return;
      connection.inputStopped = true;
      connection.stream?.getTracks().forEach(track => track.stop());
    }

    function interrupt() {
      if (mode !== 'call') return;
      send('response.cancel');
      send('output_audio_buffer.clear');
    }

    async function resumeOutput() {
      if (!output?.srcObject) return false;
      const attempt = connection;
      try {
        await output.play();
        if (attempt && current(attempt)) emit('lake.audio.output_playing');
        return true;
      } catch {
        if (attempt && current(attempt)) emit('lake.audio.output_blocked');
        return false;
      }
    }

    async function chooseOutput() {
      if (!session.canChooseOutput) return false;
      const info = await env.navigator.mediaDevices.selectAudioOutput();
      await output.setSinkId(info.deviceId);
      return true;
    }

    function requestHangup(attempt) {
      if (!attempt.ticket) return;
      const ticket = attempt.ticket;
      attempt.ticket = null;
      void env.fetch(endpoint + '/hangup', { method: 'POST', credentials: 'same-origin', keepalive: true,
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ticket }) }).catch(() => {});
    }

    function release(attempt) {
      if (!current(attempt)) return;
      attempt.released = true;
      connection = undefined;
      if (activeSession === session) activeSession = undefined;
      attempt.controller.abort();
      clearTimeout(attempt.connectTimer);
      clearTimeout(attempt.recoveryTimer);
      cancelMeter(attempt.meterInterval);
      attempt.listeners.forEach(unlisten => unlisten());
      if (attempt.ownsStream) attempt.stream?.getTracks().forEach(track => track.stop());
      else if (attempt.track?.readyState === 'live') attempt.track.enabled = attempt.wasEnabled;
      if (output) { output.pause(); output.srcObject = null; }
      attempt.data?.close();
      attempt.peer?.close();
      attempt.meterSource?.disconnect();
      if (attempt.meter?.state !== undefined && attempt.meter.state !== 'closed') void attempt.meter.close().catch(() => {});
      if (attempt.audioSession?.type === attempt.audioType && attempt.previousAudioType !== undefined) {
        try { attempt.audioSession.type = attempt.previousAudioType; } catch { /* Best-effort platform restore. */ }
      }
      requestHangup(attempt);
    }

    function fail(attempt, message) {
      if (!current(attempt)) return;
      release(attempt);
      setState('failed', message);
    }

    function close() {
      if (connection) release(connection);
      setState('closed');
    }
  }

  return { supported, getConfig, create, prepareTranscriptionAudio };
});
