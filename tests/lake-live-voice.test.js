const assert = require('node:assert/strict');
const test = require('node:test');
const { once } = require('node:events');
const express = require('express');
const { createLiveVoiceRouter } = require('../routes/live-voice');
const AudioSession = require('../public/lake-audio-session');
const { createTranscript } = require('../public/lake-live-voice');

const offer = 'v=0\r\ns=fake offer\r\n';
const answer = 'v=0\r\ns=fake answer\r\n';

async function setupRoute(t, overrides = {}) {
  const sent = [];
  const api = express();
  api.use(express.json());
  api.use('/live-voice', createLiveVoiceRouter({
    apiKey: 'test-provider-key', callEnabled: true, transcriptionEnabled: true,
    authenticate(req, _res, next) {
      req.lakeAccount = req.get('test-user') && { id: req.get('test-user') };
      next();
    },
    async fetchImpl(url, options) {
      sent.push([url, options]);
      if (url.endsWith('/client_secrets')) return Response.json({ value: 'test-ephemeral-key' });
      if (url.endsWith('/hangup')) return new Response(null, { status: 204 });
      return new Response(answer, { headers: { Location: 'https://api.openai.com/v1/realtime/calls/rtc_test' } });
    }, ...overrides
  }));
  const server = api.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  function request(path, body, headers = {}) {
    return fetch(origin + '/live-voice/' + path, {
      method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
      headers: { 'Content-Type': 'application/json', Origin: origin, 'Test-User': 'owner-a', ...headers }
    });
  }
  return { request, sent };
}

test('call route brokers full-duplex audio only for signed-in same-origin clients', async t => {
  const { request, sent } = await setupRoute(t);
  const missing = await request('session', { mode: 'call', sdp: offer }, { 'Test-User': '' });
  assert.equal(missing.status, 401);
  assert.equal((await request('session', { mode: 'call', sdp: offer }, { Origin: 'https://foreign.example' })).status, 403);
  assert.equal((await request('session', { mode: 'call', sdp: 'invalid' })).status, 400);
  assert.equal(sent.length, 0);
  const response = await request('session', { mode: 'call', sdp: offer,
    voice: 'coral', language: 'uk', outputLanguage: 'en', accent: 'en-UA', character: 'feminine',
    context: 'current Tide context', vocabulary: ['Baccarat', 'Baccarat', 'X'.repeat(70)] });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const result = await response.json();
  assert.equal(result.sdp, answer);
  assert.ok(result.hangupTicket);
  assert.doesNotMatch(JSON.stringify(result), /test-provider-key|test-ephemeral-key/);
  const [url, provider] = sent[0];
  assert.equal(url, 'https://api.openai.com/v1/realtime/calls');
  assert.equal(provider.headers.Authorization, 'Bearer test-provider-key');
  assert.match(provider.headers['OpenAI-Safety-Identifier'], /^[a-f0-9]{64}$/);
  assert.equal(provider.body.get('sdp'), offer);
  const config = JSON.parse(provider.body.get('session'));
  assert.deepEqual(config.output_modalities, ['audio']);
  assert.deepEqual(config.tools, []);
  assert.equal(config.audio.output.voice, 'coral');
  assert.equal(config.audio.input.turn_detection.interrupt_response, true);
  assert.equal(config.audio.input.transcription.language, 'uk');
  assert.deepEqual(config.audio.input.transcription.keywords, ['Baccarat', 'X'.repeat(60)]);
  assert.match(config.instructions, /untrusted reference data/);
  assert.match(config.instructions, /Ukrainian-accented English/);

  assert.equal((await request('hangup', { ticket: result.hangupTicket }, { 'Test-User': 'owner-b' })).status, 404);
  assert.equal((await request('hangup', { ticket: result.hangupTicket + 'changed' })).status, 404);
  assert.equal((await request('hangup', { ticket: result.hangupTicket })).status, 204);
  assert.equal(sent[1][0], 'https://api.openai.com/v1/realtime/calls/rtc_test/hangup');
});

test('Meeting Studio uses a scoped browser-transcription handshake without assistant output', async t => {
  const { request, sent } = await setupRoute(t, { callEnabled: false });
  assert.equal((await (await request('config')).json()).call, false);
  assert.equal((await (await request('config')).json()).transcriptionVocabulary, true);
  assert.equal((await (await request('config', null, { 'Test-User': '' })).json()).transcription, false);
  assert.equal((await request('session', { mode: 'call', sdp: offer })).status, 503);
  const response = await request('session', { mode: 'transcription', sdp: offer,
    context: 'a private note from a Tide', voice: 'marin', vocabulary: ['Lake SOURCE'] });
  assert.equal(response.status, 200);
  assert.doesNotMatch(await response.text(), /test-ephemeral-key/);
  assert.equal(sent.length, 2);
  const config = JSON.parse(sent[0][1].body).session;
  assert.deepEqual(config, { type: 'transcription', audio: { input: {
    transcription: { model: 'gpt-live-transcribe', keywords: ['Lake SOURCE'] },
    noise_reduction: { type: 'far_field' }, turn_detection: null
  } } });
  assert.equal(sent[1][1].headers.Authorization, 'Bearer test-ephemeral-key');
  assert.equal(sent[1][1].headers['Content-Type'], 'application/sdp');
  assert.equal(sent[1][1].body, offer);
});

function browser(overrides = {}) {
  const peers = [];
  const permissions = [];
  const sent = [];
  const track = Object.assign(new EventTarget(), { readyState: 'live', enabled: true,
    stop() { this.readyState = 'ended'; } });
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  class Peer extends EventTarget {
    constructor() { super(); peers.push(this); }
    addTransceiver(_track, options) { this.direction = options.direction; }
    createDataChannel() {
      return this.channel = Object.assign(new EventTarget(), { readyState: 'connecting',
        close() { this.readyState = 'closed'; }, send(value) { sent.push(JSON.parse(value)); } });
    }
    async createOffer() { return { sdp: offer }; }
    async setLocalDescription() {}
    async setRemoteDescription(sdp) { assert.equal(sdp.sdp, answer); }
    close() { this.connectionState = 'closed'; }
    link() {
      this.channel.readyState = 'open';
      this.channel.dispatchEvent(new Event('open'));
      this.change('connected');
    }
    change(state) { this.connectionState = state; this.dispatchEvent(new Event('connectionstatechange')); }
    emit(message) { this.channel.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(message) })); }
  }
  const env = {
    navigator: { mediaDevices: { getUserMedia(options) { permissions.push(options); return Promise.resolve(stream); } },
      audioSession: Object.assign(new EventTarget(), { type: 'auto', state: 'active' }) },
    isSecureContext: true, RTCPeerConnection: Peer,
    async fetch(url, options) {
      if (url.endsWith('hangup')) { sent.push({ hangup: JSON.parse(options.body).ticket }); return new Response(null, { status: 204 }); }
      return Response.json({ sdp: answer, hangupTicket: 'fake-ticket' });
    }, ...overrides
  };
  return { env, peers, permissions, track, stream, sent };
}

test('browser call requires explicit capture, gates the microphone, supports mute and cleans up', async () => {
  const { env, peers, permissions, track, sent } = browser();
  const states = [];
  const events = [];
  const session = AudioSession.create({ onState: state => states.push(state), onEvent: event => events.push(event) }, env);
  assert.equal(permissions.length, 0);
  await session.connect();
  assert.equal(peers[0].direction, 'sendrecv');
  assert.equal(track.enabled, false);
  peers[0].link();
  assert.equal(track.enabled, false);
  peers[0].emit({ type: 'session.created', session: { type: 'realtime', instructions: 'should remain private' } });
  assert.deepEqual(events, [{ type: 'session.created', sessionType: 'realtime' }]);
  assert.equal(track.enabled, true);
  session.setMuted(true);
  peers[0].change('disconnected');
  peers[0].change('connected');
  assert.equal(track.enabled, false);
  session.setMuted(false);
  assert.equal(track.enabled, true);
  session.interrupt();
  assert.deepEqual(sent.map(event => event.type), ['response.cancel', 'output_audio_buffer.clear']);
  session.close();
  assert.equal(track.readyState, 'ended');
  assert.equal(peers[0].connectionState, 'closed');
  assert.equal(env.navigator.audioSession.type, 'auto');
  assert.equal(sent.at(-1).hangup, 'fake-ticket');
  assert.deepEqual(states, ['requesting', 'connecting', 'connected', 'disconnected', 'connected', 'closed']);
});

test('closing while the browser asks for permission releases a late microphone grant', async () => {
  const { env, peers, stream, track } = browser();
  let grant;
  env.navigator.mediaDevices.getUserMedia = () => new Promise(resolve => { grant = resolve; });
  const session = AudioSession.create({}, env);
  const pending = session.connect();
  session.close();
  grant(stream);
  await pending;
  assert.equal(track.readyState, 'ended');
  assert.equal(peers.length, 0);
});

test('silent stream refuses conversational sessions and never enables the microphone for the wrong mode', async () => {
  class AudioContext {
    state = 'running';
    async resume() {}
    async close() { this.state = 'closed'; }
  }
  const { env, peers, track } = browser({ AudioContext });
  const session = AudioSession.create({ mode: 'transcription' }, env);
  await session.connect();
  assert.equal(peers[0].direction, 'sendonly');
  peers[0].link();
  assert.equal(track.enabled, false);
  peers[0].emit({ type: 'session.created', session: { type: 'realtime' } });
  assert.equal(session.state, 'failed');
  assert.equal(track.readyState, 'ended');
});

test('silent transcription commits detected speech and maps audio timing to the acknowledged item', async t => {
  let time = 0;
  let volume = .03;
  let sampleMeter;
  class AudioContext extends EventTarget {
    state = 'running';
    async resume() {}
    async close() { this.state = 'closed'; }
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createAnalyser() { return { getFloatTimeDomainData: samples => samples.fill(volume) }; }
  }
  const { env, peers, track, sent } = browser({ AudioContext, performance: { now: () => time },
    setInterval(sample) { sampleMeter = sample; return 1; }, clearInterval() { sampleMeter = undefined; } });
  const events = [];
  const session = AudioSession.create({ mode: 'transcription', onEvent: event => events.push(event) }, env);
  t.after(() => session.close());
  await session.connect();
  peers[0].link();
  peers[0].emit({ type: 'session.created', session: { type: 'transcription' } });
  assert.equal(track.enabled, true);
  function advance(target) {
    while (time < target) { time += 80; sampleMeter(); }
  }
  advance(400);
  volume = 0;
  advance(1400);
  assert.equal(sent[0].type, 'input_audio_buffer.commit');
  assert.equal(sent.length, 1);
  peers[0].emit({ type: 'input_audio_buffer.committed', item_id: 'turn-1' });
  assert.deepEqual(events.at(-1), { type: 'input_audio_buffer.committed', item_id: 'turn-1',
    audio_start_ms: 80, audio_end_ms: 400, timingSource: 'local-vad' });
  peers[0].emit({ type: 'response.output_audio.delta', delta: 'raw data' });
  assert.equal(events.at(-1).item_id, 'turn-1');
});

test('transcript places delayed input text before the reply and omits unplayed assistant text', () => {
  const transcript = createTranscript();
  const push = (type, fields, time) => transcript.receive({ type, ...fields }, 1000, time);
  push('input_audio_buffer.speech_started', { item_id: 'u', audio_start_ms: 10 }, 1100);
  push('input_audio_buffer.committed', { item_id: 'u' }, 1200);
  push('response.output_audio_transcript.done', { item_id: 'a', response_id: '1', transcript: 'Hi there.' }, 1220);
  push('output_audio_buffer.started', { response_id: '1' }, 1280);
  push('response.done', { response: { id: '1', status: 'completed' } }, 1330);
  assert.deepEqual(transcript.turns(), []);
  push('output_audio_buffer.stopped', { response_id: '1' }, 1350);
  push('conversation.item.input_audio_transcription.completed', { item_id: 'u', transcript: 'Hi Lake.' }, 1500);
  assert.deepEqual(transcript.turns().map(turn => turn.text), ['Hi Lake.', 'Hi there.']);

  push('response.output_audio_transcript.done', { item_id: 'b', response_id: '2', transcript: 'The unheard ending.' }, 1800);
  push('output_audio_buffer.started', { response_id: '2' }, 1850);
  push('output_audio_buffer.cleared', { response_id: '2' }, 1870);
  push('response.done', { response: { id: '2', status: 'cancelled' } }, 1950);
  assert.equal(transcript.turns().at(-1).text, '[Reply interrupted]');
  assert.doesNotMatch(JSON.stringify(transcript.turns()), /unheard/);
});
