(function () {
  const get = id => document.getElementById(id);
  const dialog = get('lakeAudioDialog');
  const player = get('lakeExportPlayer');
  const voice = get('lakeAudioVoice');
  const locale = get('lakeAudioLocale');
  const delivery = get('lakeAudioDelivery');
  const character = get('lakeAudioCharacter');
  const speedInput = get('lakeAudioSpeed');
  const preview = get('previewLakeAudio');
  const samplePlayer = get('lakeVoicePreviewPlayer');
  const sampleStatus = get('lakeVoicePreviewStatus');
  const make = get('generateLakeAudio');
  const status = get('lakeAudioStatus');
  const actions = get('lakeAudioActions');
  const share = get('shareLakeAudio');
  const restore = get('fileAudioRestore');
  const limit = 4000;
  const maxLength = 40000;
  const ukrainianWoman = 'ukrainian-woman';
  const accentHint = document.createElement('p');
  accentHint.id = 'lakeAudioVoicePresetHint';
  accentHint.textContent = 'AI-generated voice with Ukrainian-accented English and native Ukrainian pronunciation. The text stays in its original language.';
  accentHint.hidden = true;
  let source, request, file, fileUrl, sampleRequest, sampleUrl, keepPlaying = false;
  let ownsMedia = false;
  let previousAudioType;

  voice.add(new Option('Ukrainian woman · AI voice',ukrainianWoman),1);
  voice.closest('label').after(accentHint);
  for (const [value,[label]] of Object.entries(LakeAudioPronunciation)) locale.add(new Option(label,value));

  async function fetchAudio(text, settings, format, signal) {
    const response = await fetch('/audio', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({ text, ...settings, format }), signal
    });
    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Could not generate audio.');
    const bytes = await response.arrayBuffer();
    if (!bytes.byteLength || (format==='pcm' && bytes.byteLength % 2)) throw new Error('The voice service returned incomplete audio.');
    return bytes;
  }

  function audioSettings() {
    return { voice:voice.value, speed:Number(speedInput.value), locale:locale.value, delivery:delivery.value, character:character.value };
  }

  function updateVoiceControls() {
    const preset = voice.value === ukrainianWoman;
    locale.disabled = character.disabled = preset || Boolean(request);
    accentHint.hidden = !preset;
    if (preset) voice.setAttribute('aria-describedby',accentHint.id);
    else voice.removeAttribute('aria-describedby');
  }

  function clearSample() {
    sampleRequest?.abort();
    sampleRequest = null;
    samplePlayer.pause();
    samplePlayer.removeAttribute('src');
    samplePlayer.load();
    samplePlayer.hidden = true;
    sampleStatus.textContent = '';
    preview.disabled = false;
    if (sampleUrl) URL.revokeObjectURL(sampleUrl);
    sampleUrl = null;
  }

  preview.onclick = async () => {
    if (request || sampleRequest || !speedInput.reportValidity()) return;
    if (sampleUrl) {
      samplePlayer.currentTime = 0;
      try { await samplePlayer.play(); } catch {}
      return;
    }
    const task = new AbortController();
    sampleRequest = task;
    preview.disabled = true;
    sampleStatus.textContent = 'Preparing a voice sample…';
    try {
      const sampleText=voice.value === ukrainianWoman
        ? 'Take a breath and get comfortable. Доброго вечора. Як минув твій день?'
        : LakeAudioPronunciation[locale.value][1];
      const bytes=await fetchAudio(sampleText,audioSettings(),'mp3',task.signal);
      if (sampleRequest !== task) return;
      sampleUrl = URL.createObjectURL(new Blob([bytes], { type:'audio/mpeg' }));
      samplePlayer.src = sampleUrl;
      samplePlayer.hidden = false;
      sampleStatus.textContent = '';
      try { await samplePlayer.play(); }
      catch { if (sampleRequest === task) sampleStatus.textContent = 'Press Play to hear the sample.'; }
    } catch (error) {
      if (sampleRequest === task && error.name !== 'AbortError') sampleStatus.textContent = error.message;
    } finally {
      if (sampleRequest === task) { sampleRequest = null; preview.disabled = false; }
    }
  };
  samplePlayer.addEventListener('play', () => { player.pause(); releaseNativeMedia(); stopSpeech(); });
  voice.addEventListener('change',() => {
    try { localStorage.setItem(storageKey('exportAudioVoice'),voice.value); } catch { /* The picker still works without saved preferences. */ }
    updateVoiceControls();
    clearSample();
  });
  locale.addEventListener('change',clearSample);
  delivery.addEventListener('change',clearSample);
  character.addEventListener('change',clearSample);
  speedInput.addEventListener('input',clearSample);

  function split(text) {
    const parts = [];
    while (text.length > limit) {
      const head = text.slice(0, limit);
      let end = head.lastIndexOf('\n');
      if (end < limit / 2) end = head.lastIndexOf(' ');
      if (end < limit / 2) end = limit;
      if (/[\uD800-\uDBFF]/.test(text.charAt(end - 1))) end--;
      parts.push(text.slice(0, end).trim());
      text = text.slice(end).trimStart();
    }
    if (text) parts.push(text);
    return parts;
  }

  function wav(parts) {
    const bytes = parts.reduce((total, part) => total + part.byteLength, 0);
    const header = new ArrayBuffer(44);
    const view = new DataView(header);
    const label = (offset, value) => [...value].forEach((letter, index) => view.setUint8(offset + index, letter.charCodeAt(0)));
    label(0, 'RIFF'); view.setUint32(4, 36 + bytes, true); label(8, 'WAVE');
    label(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
    view.setUint16(22, 1, true); view.setUint32(24, 24000, true); view.setUint32(28, 48000, true);
    view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    label(36, 'data'); view.setUint32(40, bytes, true);
    return [header, ...parts];
  }

  function clearFile() {
    player.pause();
    releaseNativeMedia();
    player.removeAttribute('src');
    player.load();
    player.hidden = actions.hidden = restore.hidden = true;
    if (fileUrl) URL.revokeObjectURL(fileUrl);
    fileUrl = file = null;
  }

  function open({ title, text, speed, parent, prepare = false }) {
    text = text.trim();
    if (!text) { showToast('Choose some text to turn into audio first.'); return; }
    request?.abort();
    request = null;
    clearFile();
    clearSample();
    source = { title, text, parent, prepare };
    get('lakeAudioScope').textContent = title;
    speedInput.value = speed;
    try {
      voice.value = localStorage.getItem(storageKey('exportAudioVoice')) || 'marin';
      locale.value = localStorage.getItem(storageKey('exportAudioLocale')) || 'auto';
      delivery.value = localStorage.getItem(storageKey('exportAudioDelivery')) || 'lake';
      character.value = localStorage.getItem(storageKey('exportAudioCharacter')) || 'feminine';
    } catch {}
    if (!voice.value) voice.value = 'marin';
    if (!locale.value) locale.value = 'auto';
    if (!delivery.value) delivery.value = 'lake';
    if (!character.value) character.value = 'feminine';
    make.disabled = text.length > maxLength;
    voice.disabled = speedInput.disabled = delivery.disabled = false;
    updateVoiceControls();
    status.textContent = make.disabled
      ? 'This selection is too long for one audio file. Choose up to 40,000 characters using Tide excerpts.'
      : '';
    if (!dialog.open) dialog.showModal();
    if (prepare && !make.disabled) void generateAudio();
  }

  async function generateAudio() {
    if (!source || request || source.text.length > maxLength || !speedInput.reportValidity()) return;
    clearFile();
    clearSample();
    const task = new AbortController();
    request = task;
    const parts = split(source.text);
    const multi = parts.length > 1;
    const format = multi ? 'pcm' : 'mp3';
    const extension = multi ? 'wav' : 'mp3';
    const type = multi ? 'audio/wav' : 'audio/mpeg';
    const settings = audioSettings();
    try {
      localStorage.setItem(storageKey('exportAudioVoice'), settings.voice);
      localStorage.setItem(storageKey('exportAudioLocale'), settings.locale);
      localStorage.setItem(storageKey('exportAudioDelivery'), settings.delivery);
      localStorage.setItem(storageKey('exportAudioCharacter'), settings.character);
    } catch {}
    make.disabled = voice.disabled = speedInput.disabled = delivery.disabled = preview.disabled = true;
    updateVoiceControls();
    try {
      const audio = [];
      for (const [index,text] of parts.entries()) {
        status.textContent = multi ? 'Generating part ' + (index + 1) + ' of ' + parts.length + '…' :
          source.prepare ? 'Preparing the rest of this Wave in a Lake voice…' : 'Generating audio…';
        audio.push(await fetchAudio(text,settings,format,task.signal));
      }
      if (request !== task) return;
      file = new File(multi ? wav(audio) : audio, LakeExportNames.artifact(source.title + '-audio', extension), { type });
      fileUrl = URL.createObjectURL(file);
      player.src = fileUrl;
      player.hidden = actions.hidden = false;
      try { share.hidden = !(navigator.share && navigator.canShare?.({ files:[file] })); }
      catch { share.hidden = true; }
      status.textContent = source.prepare ? 'Ready. Tap Play in background to start.' :
        extension.toUpperCase() + ' ready · ' + (settings.voice === ukrainianWoman ? 'Ukrainian woman' : settings.voice) + ' · ' + settings.speed + '×';
    } catch (error) {
      if (request === task && error.name !== 'AbortError') status.textContent = error.message;
    } finally {
      if (request === task) {
        request = null;
        make.disabled = voice.disabled = speedInput.disabled = delivery.disabled = preview.disabled = false;
        updateVoiceControls();
      }
    }
  }
  make.onclick = generateAudio;

  function seek(time) {
    if (Number.isFinite(player.duration) && Number.isFinite(time)) {
      player.currentTime = Math.max(0, Math.min(player.duration, time));
    }
  }

  const mediaActions = {
    play: () => { void player.play().catch(() => {}); },
    pause: () => player.pause(),
    stop: () => { player.pause(); seek(0); },
    seekbackward: event => seek(player.currentTime - (event.seekOffset ?? 5)),
    seekforward: event => seek(player.currentTime + (event.seekOffset ?? 5)),
    seekto: event => seek(event.seekTime)
  };

  function usePlaybackSession() {
    if (previousAudioType !== undefined || !navigator.audioSession) return;
    try {
      const oldType = navigator.audioSession.type;
      if (oldType === 'playback') return;
      navigator.audioSession.type = 'playback';
      previousAudioType = oldType;
    } catch { /* Native audio remains usable without the Audio Session API. */ }
  }

  function updateNativeMedia() {
    const media = navigator.mediaSession;
    if (!ownsMedia || !media) return;
    media.playbackState = player.paused ? 'paused' : 'playing';
    if (Number.isFinite(player.duration) && player.duration > 0) {
      try {
        media.setPositionState?.({duration:player.duration, playbackRate:player.playbackRate,
          position:Math.max(0, Math.min(player.duration, player.currentTime))});
      } catch { /* Some mobile browsers expose only part of Media Session. */ }
    }
  }

  function releaseNativeMedia() {
    const media = navigator.mediaSession;
    if (ownsMedia && media) {
      for (const action of Object.keys(mediaActions)) {
        try { media.setActionHandler(action, null); } catch { /* Unsupported action. */ }
      }
      media.metadata = null;
      media.playbackState = 'none';
      try { media.setPositionState?.(); } catch { /* Optional API. */ }
    }
    ownsMedia = false;
    if (previousAudioType !== undefined) {
      try {
        if (navigator.audioSession?.type === 'playback') navigator.audioSession.type = previousAudioType;
      } catch { /* A newer audio session can own the platform type. */ }
      previousAudioType = undefined;
    }
  }

  player.addEventListener('play', () => {
    samplePlayer.pause();
    stopSpeech();
    usePlaybackSession();
    const media = navigator.mediaSession;
    if (media && !ownsMedia) {
      for (const [action, handler] of Object.entries(mediaActions)) {
        try { media.setActionHandler(action, handler); } catch { /* Unsupported action. */ }
      }
      if (typeof MediaMetadata === 'function') media.metadata = new MediaMetadata({ title:'The Great Lake', artist:'Lake audio' });
      ownsMedia = true;
    }
    updateNativeMedia();
  });
  for (const event of ['pause','timeupdate','durationchange','ratechange','seeked']) {
    player.addEventListener(event, updateNativeMedia);
  }
  player.addEventListener('ended', releaseNativeMedia);
  get('downloadLakeAudio').onclick = () => {
    if (!file) return;
    const link = document.createElement('a');
    link.href = fileUrl;
    link.download = file.name;
    link.click();
  };
  share.onclick = async () => {
    if (!file) return;
    try { await navigator.share({ title:'The Great Lake · Audio', files:[file] }); }
    catch (error) { if (error.name !== 'AbortError') status.textContent = 'Use Download audio to attach the file manually.'; }
  };
  get('backgroundLakeAudio').onclick = async () => {
    if (!fileUrl) return;
    try {
      usePlaybackSession();
      await player.play();
      if (!dialog.open) return;
      keepPlaying = true;
      dialog.close();
      source.parent?.close();
      source.parent = null;
      restore.hidden = false;
    } catch {
      if (player.paused) releaseNativeMedia();
      status.textContent = 'Press Play to start audio before switching to Background.';
    }
  };
  restore.onclick = () => { restore.hidden = true; dialog.showModal(); };
  dialog.addEventListener('close', () => {
    if (keepPlaying) { keepPlaying = false; return; }
    request?.abort();
    request = null;
    clearFile();
    clearSample();
  });
  window.LakeAudioExport = { open, pause:() => { player.pause(); samplePlayer.pause(); releaseNativeMedia(); } };
})();
