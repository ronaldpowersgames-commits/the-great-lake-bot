const CAPTIONS = {
  start: 'input_audio_buffer.speech_started',
  stop: 'input_audio_buffer.speech_stopped',
  commit: 'input_audio_buffer.committed',
  delta: 'conversation.item.input_audio_transcription.delta',
  final: 'conversation.item.input_audio_transcription.completed',
  failed: 'conversation.item.input_audio_transcription.failed'
};
const captionEvents = new Set(Object.values(CAPTIONS));
const speakerId = 'speaker-unknown';
const noteId = 'capture-note';

function milliseconds(value, fallback) {
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

export function createLiveTranscript({ id, title, startedAt, language, glossary, participants = [] }) {
  const turns = new Map();
  const seen = new Set();
  let sequence = 0;
  let connection = 0;
  let connectionStart = 0;
  let gap;

  function ingest(event, elapsedMs) {
    if (!captionEvents.has(event?.type) || typeof event.item_id !== 'string') return false;
    if (event.event_id) {
      if (seen.has(event.event_id)) return false;
      seen.add(event.event_id);
    }
    const key = connection + ':' + event.item_id;
    const turn = turns.get(key) ?? {
      id: key,
      kind: 'speech',
      speaker: speakerId,
      text: '',
      sequence: sequence++,
      receivedAtMs: elapsedMs,
      endReceivedAtMs: elapsedMs,
      status: 'provisional',
      revision: 0
    };
    turns.set(key, turn);
    turn.endReceivedAtMs = Math.max(elapsedMs, turn.endReceivedAtMs);
    if (event.type === CAPTIONS.start && Number.isFinite(event.audio_start_ms)) {
      turn.startMs = connectionStart + Math.max(0, event.audio_start_ms);
    } else if (event.type === CAPTIONS.stop && Number.isFinite(event.audio_end_ms)) {
      turn.endMs = connectionStart + Math.max(0, event.audio_end_ms);
    } else if (event.type === CAPTIONS.commit) {
      if (typeof event.previous_item_id === 'string') turn.previousId = connection + ':' + event.previous_item_id;
      if (Number.isFinite(event.audio_start_ms)) turn.startMs = connectionStart + Math.max(0, event.audio_start_ms);
      if (Number.isFinite(event.audio_end_ms)) turn.endMs = connectionStart + Math.max(0, event.audio_end_ms);
      if (event.timingSource === 'local-vad') turn.timingSource = 'local-vad';
    } else if (event.type === CAPTIONS.delta && turn.status === 'provisional' && typeof event.delta === 'string') {
      turn.text += event.delta;
      turn.revision++;
    } else if (event.type === CAPTIONS.final && turn.status !== 'final' && typeof event.transcript === 'string') {
      turn.text = event.transcript;
      turn.status = 'final';
      turn.revision++;
    } else if (event.type === CAPTIONS.failed && turn.status === 'provisional') {
      turn.status = 'incomplete';
      turn.revision++;
    }
    return true;
  }

  function beginConnection(elapsedMs) {
    connection++;
    connectionStart = elapsedMs;
  }

  function stopPending() {
    for (const turn of turns.values()) {
      if (turn.status === 'provisional') {
        turn.status = 'incomplete';
        turn.revision++;
      }
    }
  }

  function openGap(reason, elapsedMs) {
    if (gap) return;
    gap = {
      id: 'gap-' + sequence,
      kind: 'gap',
      speaker: noteId,
      text: '[' + reason + ']',
      sequence: sequence++,
      startMs: elapsedMs,
      endMs: elapsedMs,
      status: 'open',
      revision: 1
    };
    turns.set(gap.id, gap);
  }

  function closeGap(elapsedMs) {
    if (!gap) return;
    gap.endMs = Math.max(elapsedMs, gap.startMs);
    gap.status = 'final';
    gap.revision++;
    gap = undefined;
  }

  function list({ includeProvisional = false } = {}) {
    const ordered = [...turns.values()].sort((left, right) =>
      milliseconds(left.startMs, left.receivedAtMs) - milliseconds(right.startMs, right.receivedAtMs) ||
      left.sequence - right.sequence
    );
    const emitted = new Set();
    const visiting = new Set();
    const result = [];
    function append(turn) {
      if (emitted.has(turn.id) || visiting.has(turn.id)) return;
      visiting.add(turn.id);
      const previous = turns.get(turn.previousId);
      if (previous && (!Number.isFinite(turn.startMs) || !Number.isFinite(previous.startMs))) append(previous);
      visiting.delete(turn.id);
      emitted.add(turn.id);
      if (turn.status === 'provisional' && !includeProvisional) return;
      const text = turn.text.trim();
      if (!text && turn.status !== 'incomplete') return;
      const startMs = milliseconds(turn.startMs, turn.receivedAtMs);
      const endMs = Math.max(startMs, milliseconds(turn.endMs, turn.endReceivedAtMs));
      const timing = turn.kind === 'gap' ? 'device-clock' :
        Number.isFinite(turn.startMs) && Number.isFinite(turn.endMs) ? turn.timingSource || 'provider-vad' : 'estimated';
      return result.push({
        id: turn.id,
        kind: turn.kind,
        speaker: turn.speaker,
        status: turn.status,
        revision: turn.revision,
        timing,
        startMs,
        endMs,
        text: text || '[Speech was detected but could not be transcribed.]'
      });
    }
    ordered.forEach(append);
    return result;
  }

  function snapshot() {
    return {
      version: 1,
      id,
      title,
      startedAt,
      language,
      glossary,
      participants,
      source: 'microphone',
      speakerAttribution: 'unidentified',
      segments: list()
    };
  }

  return {
    ingest,
    beginConnection,
    openGap,
    closeGap,
    stopPending,
    list,
    snapshot,
    hasPending: () => [...turns.values()].some(turn => turn.status === 'provisional')
  };
}

export function toStudioProject(capture) {
  const candidates = Object.fromEntries((capture.participants ?? [])
    .map((name, index) => ['meeting-participant-' + (index + 1), name]));
  return {
    version: 1,
    id: capture.id,
    title: capture.title,
    ...(capture.glossary ? { glossary: capture.glossary } : {}),
    speakers: { [speakerId]: 'Unknown speaker', [noteId]: 'Capture note', ...candidates },
    segments: capture.segments.map(segment => ({
      id: segment.id,
      start: segment.startMs / 1000,
      end: segment.endMs / 1000,
      speaker: segment.speaker,
      text: segment.status === 'incomplete' && !segment.text.startsWith('[')
        ? '[Incomplete] ' + segment.text : segment.text,
      review: true
    })),
    liveCapture: capture
  };
}

export function elapsedLabel(elapsedMs) {
  const seconds = Math.max(0, Math.floor(elapsedMs / 1000));
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(value => String(value).padStart(2, '0')).join(':');
}
