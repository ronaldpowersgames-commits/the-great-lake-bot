const test = require('node:test');
const assert = require('node:assert/strict');

const workspace = import('../public/meeting-studio/live-transcript.mjs');
const make = createLiveTranscript => createLiveTranscript({
  id: 'meeting-123',
  title: 'Weekly review',
  startedAt: '2026-12-04T11:00:00Z',
  language: 'en',
  glossary: 'Sonar',
  participants: ['Expected guest', 'Crew member']
});
const transcriptEvent = (status, id, fields) => ({
  type: 'conversation.item.input_audio_transcription.' + status,
  item_id: id,
  ...fields
});

test('live drafts are revised by final transcripts and duplicate events do not alter a caption', async () => {
  const { createLiveTranscript, toStudioProject } = await workspace;
  const meeting = make(createLiveTranscript);
  meeting.beginConnection(500);
  meeting.ingest({ type: 'input_audio_buffer.speech_started', item_id: 'a', audio_start_ms: 250 }, 800);
  const delta = transcriptEvent('delta', 'a', { event_id: 'd1', delta: 'Lake Store' });
  meeting.ingest(delta, 910);
  meeting.ingest(delta, 930);
  assert.equal(meeting.list({ includeProvisional: true })[0].text, 'Lake Store');
  assert.deepEqual(meeting.snapshot().segments, []);
  meeting.ingest({ type: 'input_audio_buffer.speech_stopped', item_id: 'a', audio_end_ms: 900 }, 1450);
  meeting.ingest(transcriptEvent('completed', 'a', { transcript: 'Lake SOURCE' }), 1500);
  meeting.ingest(transcriptEvent('delta', 'a', { delta: ' ignored' }), 1550);
  const snapshot = meeting.snapshot();
  assert.equal(snapshot.segments[0].text, 'Lake SOURCE');
  assert.equal(snapshot.segments[0].startMs, 750);
  assert.equal(snapshot.segments[0].endMs, 1400);
  assert.equal(snapshot.segments[0].timing, 'provider-vad');
  assert.equal(snapshot.segments[0].speaker, 'speaker-unknown');
  assert.equal(meeting.hasPending(), false);
  const project = toStudioProject(snapshot);
  assert.equal(project.title, 'Weekly review');
  assert.equal(project.segments[0].start, 0.75);
  assert.equal(project.segments[0].review, true);
  assert.equal(project.speakers[project.segments[0].speaker], 'Unknown speaker');
  assert.deepEqual(project.liveCapture.participants, ['Expected guest', 'Crew member']);
  assert.equal(project.speakers['meeting-participant-1'], 'Expected guest');
});

test('out-of-order finals preserve committed predecessor ordering and approximate local timings', async () => {
  const { createLiveTranscript, elapsedLabel } = await workspace;
  const meeting = make(createLiveTranscript);
  meeting.beginConnection(1200);
  meeting.ingest(transcriptEvent('completed', 'second', { transcript: 'Second' }), 1500);
  meeting.ingest({ type: 'input_audio_buffer.committed', item_id: 'second', previous_item_id: 'first' }, 1550);
  meeting.ingest(transcriptEvent('completed', 'first', { transcript: 'First' }), 1600);
  assert.deepEqual(meeting.list().map(segment => segment.text), ['First', 'Second']);
  meeting.ingest({
    type: 'input_audio_buffer.committed',
    item_id: 'second',
    previous_item_id: 'first',
    audio_start_ms: 1600,
    audio_end_ms: 2400,
    timingSource: 'local-vad'
  }, 3640);
  assert.equal(meeting.list()[1].startMs, 2800);
  assert.equal(meeting.list()[1].endMs, 3600);
  assert.equal(meeting.list()[1].timing, 'local-vad');
  assert.equal(elapsedLabel(3728000), '01:02:08');
});

test('interruption retains finalized and incomplete audio turns, marks the gap and isolates reconnected item IDs', async () => {
  const { createLiveTranscript, toStudioProject } = await workspace;
  const meeting = make(createLiveTranscript);
  meeting.beginConnection(100);
  meeting.ingest(transcriptEvent('delta', 'same', { delta: 'Start of a thought' }), 2000);
  meeting.stopPending();
  meeting.openGap('Microphone connection interrupted', 2500);
  meeting.closeGap(4400);
  meeting.beginConnection(4400);
  meeting.ingest(transcriptEvent('completed', 'same', { transcript: 'We are back' }), 4800);
  meeting.ingest(transcriptEvent('failed', 'lost'), 6500);

  const snapshot = meeting.snapshot();
  assert.deepEqual(snapshot.segments.map(segment => segment.status), ['incomplete', 'final', 'final', 'incomplete']);
  assert.notEqual(snapshot.segments[0].id, snapshot.segments[2].id);
  assert.equal(snapshot.segments[1].startMs, 2500);
  assert.equal(snapshot.segments[1].endMs, 4400);
  assert.equal(snapshot.segments[1].kind, 'gap');
  const project = toStudioProject(snapshot);
  assert.equal(project.segments[0].text, '[Incomplete] Start of a thought');
  assert.equal(project.segments[1].speaker, 'capture-note');
  assert.equal(project.segments[2].text, 'We are back');
  assert.match(project.segments[3].text, /could not be transcribed/);
  assert.equal(project.liveCapture.source, 'microphone');
});
