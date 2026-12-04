import { createLiveTranscript, elapsedLabel, toStudioProject } from './live-transcript.mjs';

const studio = document.getElementById('liveStudio');
const field = name => document.getElementById('liveMeeting' + name);
const activePhases = new Set(['requesting', 'connecting', 'live', 'paused', 'system-paused', 'finishing']);
const statuses = {
  requesting: 'Waiting for microphone access…',
  connecting: 'Connecting to live transcription…',
  live: 'Microphone on. Transcribing live.',
  paused: 'Microphone paused.',
  'system-paused': 'Microphone interrupted by this device. Captions will resume when audio returns.',
  finishing: 'Microphone off. Finishing the last captions…',
  interrupted: 'Transcription interrupted. Reconnect or end to review what was captured.',
  complete: 'Transcription ended. Review the captions and speaker labels.'
};
let phase = 'idle';
let available = false;
let availabilityMessage = 'Checking availability…';
let owner;
let capture;
let recovered;
let captureOwner;
let session;
let keepRecovery = false;
let drafts = [];
let vocabulary = [];
let language;
let started;
let everConnected;
let audioInterrupted;
let connectionIssue;
let generation = 0;
let saving;
let saveTimer;
let renderFrame;
let initializing;

const elapsed = () => Math.max(0, performance.now() - started);
const hasCapture = () => Boolean(capture || recovered);
const readCapture = () => recovered ?? capture?.snapshot();

async function getAccount() {
  const response = await fetch('/account/session', { credentials: 'same-origin', cache: 'no-store' });
  if (response.status === 401 || response.status === 403) return undefined;
  if (!response.ok) throw new Error('Lake sign-in could not be checked.');
  const result = await response.json();
  return result.user;
}

const getOwner = async () => (await getAccount())?.id;

function participantNames() {
  const names = new Map();
  for (const line of field('Participants').value.split('\n')) {
    const name = line.trim().slice(0, 100);
    if (name) names.set(name.normalize('NFKC').toLowerCase(), name);
  }
  return [...names.values()].slice(0, 24);
}

async function draftOperation(mode, perform) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('lake-meeting-live-recovery', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('drafts', { keyPath: 'key' }).createIndex('owner', 'owner');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('The browser is busy opening transcript recovery.'));
  });
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction('drafts', mode);
      const request = perform(transaction.objectStore('drafts'));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error ?? request.error);
    });
  } finally {
    db.close();
  }
}

async function listDrafts() {
  const requestedOwner = owner;
  if (!requestedOwner) return;
  try {
    const stored = await draftOperation('readonly', store => store.index('owner').getAll(requestedOwner));
    if (owner !== requestedOwner) return;
    drafts = stored;
    drafts.sort((left, right) => right.savedAt - left.savedAt);
    field('Draft').replaceChildren(...drafts.map(draft =>
      new Option(draft.capture.title + ' · ' + new Date(draft.savedAt).toLocaleString(), draft.key)
    ));
  } catch {
    field('DraftStatus').textContent = 'The browser could not open local transcript recovery.';
  }
  renderControls();
}

function scheduleSave(immediate = false) {
  if (!keepRecovery || !capture || !captureOwner) return;
  if (!immediate) {
    saveTimer ??= setTimeout(() => scheduleSave(true), 750);
    return;
  }
  clearTimeout(saveTimer);
  saveTimer = undefined;
  const snapshot = capture.snapshot();
  if (!snapshot.segments.length) return;
  const key = captureOwner + ':' + snapshot.id;
  const record = { key, owner: captureOwner, savedAt: Date.now(), capture: snapshot };
  saving = Promise.resolve(saving).then(() => draftOperation('readwrite', store => store.put(record)))
    .then(() => { field('DraftStatus').textContent = 'Recovery copy saved in this browser.'; })
    .catch(() => { field('DraftStatus').textContent = 'Browser recovery could not save. Download the transcript when you finish.'; });
}

function renderControls() {
  const capturing = hasCapture();
  const review = phase === 'complete';
  field('Status').textContent = capturing ? '' : availabilityMessage;
  field('Status').hidden = capturing;
  field('SignIn').hidden = Boolean(owner) || capturing || initializing;
  field('Form').hidden = !available || capturing;
  field('Drafts').hidden = capturing || !drafts.length;
  field('Controls').hidden = !capturing;
  field('Indicator').textContent = phase === 'interrupted' ? connectionIssue || statuses.interrupted : statuses[phase] ?? '';
  field('Indicator').classList.toggle('live-studio-mic-on', phase === 'live');
  const summaryStatus = field('SummaryStatus');
  summaryStatus.textContent = phase === 'live' ? 'Microphone on' : activePhases.has(phase) ? statuses[phase] : '';
  summaryStatus.hidden = !summaryStatus.textContent;
  field('Pause').hidden = phase !== 'live' && phase !== 'paused';
  field('Pause').textContent = phase === 'paused' ? 'Resume microphone' : 'Pause microphone';
  field('Reconnect').hidden = phase !== 'interrupted';
  field('End').hidden = (!activePhases.has(phase) && phase !== 'interrupted') || phase === 'finishing';
  field('End').textContent = phase === 'requesting' || phase === 'connecting' ? 'Cancel' : 'End transcription';
  field('Review').hidden = !review;
  field('EditorHint').hidden = !review;
  const showActions = review && Boolean(readCapture()?.segments.length);
  field('Editor').disabled = !showActions;
  field('Download').disabled = !showActions;
  field('Discard').textContent = showActions ? 'Discard live draft' : 'Back to setup';
}

function renderCaptions() {
  const segments = recovered?.segments ?? capture?.list({ includeProvisional: true }) ?? [];
  const preview = field('Preview');
  const list = field('Captions');
  const follow = preview.scrollHeight - preview.scrollTop - preview.clientHeight < 50;
  const rows = segments.slice(-80).map(segment => {
    const item = document.createElement('li');
    const header = document.createElement('div');
    const time = elapsedLabel(segment.startMs);
    const speaker = segment.speaker === 'capture-note' ? 'Capture note' : 'Unknown speaker';
    const badge = segment.status === 'provisional' ? ' · Live draft' : segment.status === 'incomplete' ? ' · Incomplete' : '';
    const timestamp = ['estimated', 'local-vad'].includes(segment.timing) ? '≈ ' + time : time;
    header.textContent = timestamp + ' · ' + speaker + badge;
    const message = document.createElement('p');
    message.textContent = segment.text;
    item.append(header, message);
    return item;
  });
  if (segments.length > rows.length) {
    const earlier = document.createElement('li');
    earlier.textContent = 'Earlier captions are included when you open the full transcript.';
    rows.unshift(earlier);
  }
  list.replaceChildren(...rows);
  field('Placeholder').hidden = Boolean(rows.length);
  if (!rows.length) field('Placeholder').textContent = phase === 'complete' ? 'No speech was transcribed.' : 'Captions will appear as people speak.';
  if (follow) preview.scrollTop = preview.scrollHeight;
}

function renderSoon() {
  if (renderFrame) return;
  renderFrame = requestAnimationFrame(() => {
    renderFrame = undefined;
    renderCaptions();
  });
}

function setPhase(next) {
  phase = next;
  renderControls();
  renderSoon();
}

function closeSession() {
  generation++;
  const previous = session;
  session = undefined;
  previous?.close();
}

function interrupt(detail) {
  capture.stopPending();
  if (everConnected) capture.openGap('Microphone connection interrupted', elapsed());
  connectionIssue = typeof detail === 'string' ? detail : undefined;
  closeSession();
  scheduleSave(true);
  setPhase('interrupted');
}

async function connect() {
  audioInterrupted = false;
  setPhase('requesting');
  const connection = ++generation;
  let audioContext;
  let createdSession = false;
  try {
    audioContext = window.LakeAudioSession.prepareTranscriptionAudio?.();
    const verifiedOwner = await getOwner();
    if (generation !== connection) {
      void audioContext?.close().catch(() => {});
      return;
    }
    if (verifiedOwner !== captureOwner) throw new Error('Your Lake account changed. Sign in again to continue.');
    session = window.LakeAudioSession.create({
      mode: 'transcription',
      language,
      vocabulary,
      audioContext,
      onState(state, detail) {
        if (generation !== connection) return;
        const next = typeof state === 'string' ? state : state?.status;
        if (next === 'connecting') setPhase('connecting');
        if (next === 'connected' && (phase === 'requesting' || phase === 'connecting')) {
          capture.closeGap(elapsed());
          capture.beginConnection(elapsed());
          everConnected = true;
          setPhase(audioInterrupted ? 'system-paused' : 'live');
          if (audioInterrupted) capture.openGap('Microphone temporarily interrupted by this device', elapsed());
        }
        if (next === 'disconnected' || next === 'failed' || next === 'closed') interrupt(detail);
      },
      onEvent(event) {
        if (generation !== connection) return;
        if (event.type === 'lake.audio.input_interrupted' || event.type === 'lake.audio.input_resumed') {
          audioInterrupted = event.type === 'lake.audio.input_interrupted';
          if (phase === 'live' && audioInterrupted) {
            capture.openGap('Microphone temporarily interrupted by this device', elapsed());
            setPhase('system-paused');
          } else if (phase === 'system-paused' && !audioInterrupted) {
            capture.closeGap(elapsed());
            setPhase('live');
          }
          scheduleSave(true);
          return;
        }
        if (capture.ingest(event, elapsed())) {
          renderSoon();
          if (event.type.endsWith('.completed') || event.type.endsWith('.failed')) scheduleSave();
        }
      }
    });
    createdSession = true;
    await session.connect();
  } catch (error) {
    if (!createdSession) void audioContext?.close().catch(() => {});
    if (generation === connection) interrupt(error.message);
  }
}

async function end() {
  if (phase === 'finishing') return;
  const shouldDrain = phase === 'live' || phase === 'paused' || phase === 'system-paused';
  setPhase('finishing');
  if (shouldDrain && session) {
    session.setMuted(true);
    session.flush?.();
    const minimum = performance.now() + 900;
    const deadline = performance.now() + 6000;
    while (session && performance.now() < deadline &&
      (performance.now() < minimum || capture.hasPending())) {
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
  if (!capture) return;
  closeSession();
  capture.stopPending();
  capture.closeGap(elapsed());
  scheduleSave(true);
  setPhase('complete');
}

function pauseOrResume() {
  if (phase === 'live') {
    session.setMuted(true);
    capture.openGap('Microphone paused', elapsed());
    scheduleSave(true);
    setPhase('paused');
  } else if (phase === 'paused') {
    capture.closeGap(elapsed());
    if (audioInterrupted) capture.openGap('Microphone temporarily interrupted by this device', elapsed());
    session.setMuted(false);
    scheduleSave(true);
    setPhase(audioInterrupted ? 'system-paused' : 'live');
  }
}

function studioFile(newProject = false) {
  const transcript = readCapture();
  const project = toStudioProject(transcript);
  if (newProject) project.id = crypto.randomUUID();
  const name = transcript.title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').trim() || 'Live meeting';
  return new File([JSON.stringify(project, null, 2)], name + '.json', { type: 'application/json' });
}

function download() {
  const file = studioFile();
  const url = URL.createObjectURL(file);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = file.name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function openInEditor() {
  const input = document.getElementById('transcriptFile');
  try {
    const transfer = new DataTransfer();
    transfer.items.add(studioFile(true));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    studio.open = false;
    document.getElementById('title').focus();
  } catch {
    download();
    field('DraftStatus').textContent = 'Capture downloaded. Choose Import transcript and select the JSON file.';
  }
}

async function discard() {
  if (readCapture()?.segments.length &&
    !window.confirm('Discard this live transcript draft? Any project you opened in the editor stays in the library.')) return;
  try {
    await saving;
    if (recovered || keepRecovery) {
      const key = (captureOwner ?? owner) + ':' + readCapture().id;
      await draftOperation('readwrite', store => store.delete(key));
    }
  } catch {
    field('DraftStatus').textContent = 'The browser could not remove the recovery copy. Try again.';
    return;
  }
  capture = undefined;
  recovered = undefined;
  captureOwner = undefined;
  field('Consent').checked = false;
  field('DraftStatus').textContent = '';
  setPhase('idle');
  await listDrafts();
}

const actionButton = document.getElementById('studioFindActions');
actionButton.addEventListener('click', async () => {
  const status = document.getElementById('studioActionStatus');
  if (activePhases.has(phase) || phase === 'interrupted') {
    status.textContent = 'End the live transcription before opening the Action Center.';
    return;
  }
  const label = document.getElementById('title').value.trim().slice(0, 124) || 'Meeting transcript';
  const reviewed = [...document.querySelectorAll('#turns .turn')].flatMap(turn => {
    if (!turn.querySelector('[data-action="review"][aria-pressed="false"]')) return [];
    const speaker = turn.querySelector('select')?.selectedOptions[0];
    const text = turn.querySelector('textarea')?.value.trim();
    if (!text || speaker?.value === 'capture-note') return [];
    const time = turn.querySelector('.time').textContent.trim();
    return [{
      id: 'meeting-studio:' + turn.dataset.id,
      label: label + ' · ' + time,
      text: time + ' · ' + (speaker?.textContent || 'Unknown speaker') + '\n' + text
    }];
  }).slice(0, 12);
  if (!reviewed.length) {
    status.textContent = 'Review at least one visible transcript turn. To stage only certain turns, narrow the transcript with Find.';
    return;
  }
  actionButton.disabled = true;
  try {
    const user = await getOwner();
    if (!user) throw new Error('Sign in to the Lake before opening the Action Center.');
    if (!window.LakeActionCenter) throw new Error('The Action Center is unavailable. Try reloading Meeting Studio.');
    await window.LakeActionCenter.openWithEvidence(reviewed, { expectedOwner: captureOwner ?? user });
  } catch (error) {
    status.textContent = error.message;
    actionButton.disabled = false;
  }
});

async function init() {
  if (initializing || hasCapture()) return;
  initializing = true;
  const [auth, config] = await Promise.allSettled([
    getOwner(),
    window.LakeAudioSession?.getConfig()
  ]);
  if (owner !== auth.value) {
    drafts = [];
    field('Draft').replaceChildren();
    field('CrewPicker').hidden = true;
    field('CrewSelect').replaceChildren();
    if (owner) field('Form').reset();
  }
  owner = auth.value;
  initializing = false;
  available = Boolean(owner && config.value?.transcription && navigator.mediaDevices?.getUserMedia && window.RTCPeerConnection);
  field('VocabularyField').hidden = !config.value?.transcriptionVocabulary;
  if (auth.status === 'rejected') availabilityMessage = 'Lake sign-in could not be checked. Close and reopen this section to retry.';
  else if (!owner) availabilityMessage = 'Sign in to start a live transcript or recover a draft.';
  else if (!config.value?.transcription) availabilityMessage = 'Live microphone transcription is unavailable here.';
  else if (!available) availabilityMessage = 'This browser does not offer live microphone access. Try an updated browser over HTTPS.';
  else availabilityMessage = 'Ready. Start when everyone agrees to be transcribed.';
  renderControls();
  await listDrafts();
}

field('Form').addEventListener('submit', event => {
  event.preventDefault();
  if (!available || !field('Consent').checked || hasCapture()) return;
  keepRecovery = field('Recovery').checked;
  language = field('Language').value.trim().toLowerCase() || 'auto';
  vocabulary = field('VocabularyField').hidden ? [] :
    field('Vocabulary').value.split(/[,\n]/).map(term => term.trim()).filter(Boolean).slice(0, 20);
  captureOwner = owner;
  everConnected = false;
  started = performance.now();
  capture = createLiveTranscript({
    id: crypto.randomUUID(),
    title: field('Title').value.trim() || 'Live meeting',
    startedAt: new Date().toISOString(),
    language,
    glossary: vocabulary.join(', '),
    participants: participantNames()
  });
  field('DraftStatus').textContent = keepRecovery ? 'Recovery starts after the first finalized caption.' :
    'Closing this page clears the live capture. Open it in the editor or download it to keep a copy.';
  void connect();
});
field('Pause').addEventListener('click', pauseOrResume);
field('End').addEventListener('click', () => void end());
field('Reconnect').addEventListener('click', () => void connect());
field('Editor').addEventListener('click', openInEditor);
field('Download').addEventListener('click', download);
field('Discard').addEventListener('click', () => void discard());
field('LoadCrew').addEventListener('click', async () => {
  const button = field('LoadCrew');
  const status = field('CrewStatus');
  button.disabled = true;
  try {
    const user = await getAccount();
    if (user?.id !== owner || !user?.email) throw new Error('Sign in to choose names from your Crew.');
    const keyFor = name => 'lake_' + user.email + '_' + name;
    const key = keyFor('crewMemoryV1');
    const raw = await window.LakeSessionStore.readCrewMemory(key);
    const store = { getItem: name => name === key ? raw : localStorage.getItem(name) };
    const crew = window.LakeMemoryAnchors.create(store, keyFor).read('crew');
    if (await getOwner() !== user.id) throw new Error('Your Lake account changed. Reopen live transcription.');
    const labels = [...new Set(crew.records.map(member => member.codename || member.name))]
      .filter(name => typeof name === 'string' && name.trim()).sort((left, right) => left.localeCompare(right));
    if (!labels.length) {
      status.textContent = 'No Crew names are available on this device. Enter participant names below.';
      return;
    }
    field('CrewSelect').replaceChildren(...labels.map(name => new Option(name, name)));
    field('CrewPicker').hidden = false;
    status.textContent = '';
  } catch {
    status.textContent = 'Could not load Crew names. You can enter participant names below.';
  } finally {
    button.disabled = false;
  }
});
field('AddCrew').addEventListener('click', () => {
  const name = field('CrewSelect').value;
  if (!name) return;
  const names = participantNames();
  if (!names.includes(name) && names.length < 24) field('Participants').value = [...names, name].join('\n');
});
field('Recover').addEventListener('click', async () => {
  try {
    if (!owner || await getOwner() !== owner) {
      drafts = [];
      await init();
      return;
    }
    const draft = drafts.find(draft => draft.key === field('Draft').value);
    if (!draft || hasCapture()) return;
    recovered = draft.capture;
    field('DraftStatus').textContent = 'Recovered the last saved captions.';
    setPhase('complete');
  } catch {
    availabilityMessage = 'Could not verify your account to open this draft.';
    renderControls();
  }
});
studio.addEventListener('toggle', () => {
  if (studio.open) void init();
});
window.addEventListener('pageshow', () => { actionButton.disabled = false; });
window.addEventListener('pagehide', () => {
  if (!session) return;
  if (capture && activePhases.has(phase)) {
    capture.stopPending();
    capture.openGap('Page closed before transcription ended', elapsed());
    capture.closeGap(elapsed());
    scheduleSave(true);
    setPhase('complete');
  }
  closeSession();
});
