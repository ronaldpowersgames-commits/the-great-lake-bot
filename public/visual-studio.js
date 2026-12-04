'use strict';

const $ = id => document.getElementById(id);
const chartTools = globalThis.LakeVisualChart;
const canvas = $('visual-chart');
const libraryLimit = 12;
const imageLimit = 10 * 1024 * 1024;
const stageKey = 'lake-visual-prompt-v1';
const imageStatus = message => { $('image-status').textContent = message; };
let chart = chartTools.headAndShoulders(100, 50);
let owner;
let versions = [];
let parentId;
let currentRequest;
let thumbnailUrls = [];

function download(file, name) {
  const url = URL.createObjectURL(file);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
function downloadJson(data, name) {
  download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), name);
}
function renderChart() {
  const selected = Number($('chart-point').value);
  chartTools.draw(canvas, chart, selected);
  const point = chart.points[selected];
  $('chart-value').textContent = point.name + ' · ' + chartTools.money(point.value);
  $('chart-formula').textContent = 'Measured target = neckline − (head − neckline) = ' +
    chartTools.money(chart.neckline) + ' − ' + chartTools.money(chart.height) + ' = ' + chartTools.money(chart.target);
}
$('chart-point').addEventListener('input', renderChart);
$('chart-form').addEventListener('submit', event => {
  event.preventDefault();
  try {
    chart = chartTools.headAndShoulders($('chart-head').valueAsNumber, $('chart-neckline').valueAsNumber);
    $('chart-error').textContent = '';
    renderChart();
  } catch (error) { $('chart-error').textContent = error.message; }
});
$('download-chart').onclick = () => canvas.toBlob(file => file && download(file, 'head-and-shoulders.png'));
$('download-chart-data').onclick = () => downloadJson(chart, 'head-and-shoulders.json');
renderChart();

function chooseReference(id) {
  parentId = id;
  const reference = versions.find(version => version.id === id);
  const file = $('image-reference').files[0];
  $('image-parent').hidden = !reference;
  $('image-parent').textContent = reference ? 'Editing ' + reference.label : '';
  $('image-reset').hidden = !reference && !file;
  $('image-submit').textContent = reference || file ? 'Edit image' : 'Generate image';
}
function renderLibrary() {
  thumbnailUrls.forEach(url => URL.revokeObjectURL(url));
  thumbnailUrls = [];
  $('image-controls').hidden = !versions.length;
  const entries = [...versions].reverse().map(version => {
    const card = document.createElement('article');
    card.className = 'visual-version';
    const title = document.createElement('h3');
    title.textContent = version.label;
    const ancestry = document.createElement('p');
    ancestry.className = 'muted';
    ancestry.textContent = version.parentId ? 'Based on ' + (versions.find(item => item.id === version.parentId)?.label || 'prior version')
      : version.source ? 'Original reference' : 'Original generated image';
    const image = document.createElement('img');
    const url = URL.createObjectURL(version.blob);
    thumbnailUrls.push(url);
    image.src = url;
    image.alt = version.prompt ? 'Image for prompt: ' + version.prompt.slice(0, 300) : version.label;
    const prompt = document.createElement('p');
    prompt.textContent = version.prompt;
    const actions = document.createElement('div');
    actions.className = 'actions';
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.textContent = 'Edit this version';
    edit.onclick = () => {
      $('image-reference').value = '';
      chooseReference(version.id);
      $('image-prompt').focus();
    };
    const save = document.createElement('button');
    save.type = 'button';
    save.textContent = 'Download image';
    save.onclick = () => download(version.blob, 'lake-' + version.id + '.' + version.blob.type.split('/')[1]);
    actions.append(edit, save);
    card.append(title, ancestry, image, prompt, actions);
    return card;
  });
  $('image-library').replaceChildren(...entries);
}

$('image-reference').onchange = () => chooseReference(null);
$('image-reset').onclick = () => {
  $('image-reference').value = '';
  chooseReference(null);
};
$('image-form').onsubmit = async event => {
  event.preventDefault();
  if (!owner || currentRequest) return;
  const prompt = $('image-prompt').value.trim();
  if (!prompt) return;
  const size = $('image-size').value;
  const file = $('image-reference').files[0];
  const prior = versions.find(item => item.id === parentId);
  if (versions.length + (file ? 2 : 1) > libraryLimit) {
    return imageStatus('This workspace holds 12 images. Download the versions you need, then clear it to start a new one.');
  }
  if (file && (file.size > imageLimit || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type))) {
    return imageStatus('Choose a PNG, JPEG, or WebP up to 10 MB.');
  }
  let body = JSON.stringify({ prompt, size });
  let headers = { 'Content-Type': 'application/json' };
  if (file || prior) {
    body = new FormData();
    body.append('prompt', prompt);
    body.append('size', size);
    body.append('image', file || prior.blob, file ? file.name : 'reference.' + prior.blob.type.split('/')[1]);
    headers = {};
  }
  const expectedOwner = owner;
  currentRequest = new AbortController();
  for (const field of $('image-form').elements) field.disabled = true;
  imageStatus('Working on your image…');
  try {
    const response = await fetch('/visual/image', {
      method: 'POST', body, headers, signal: currentRequest.signal
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || 'The image could not be created. Try again.');
    }
    if (response.headers.get('X-Lake-Account') !== expectedOwner || owner !== expectedOwner) throw new Error('Your Lake account changed. Reopen Visual Studio.');
    const blob = await response.blob();
    const id = response.headers.get('X-Lake-Visual-Id');
    if (!id || blob.type !== 'image/png') throw new Error('The image provider returned an invalid result.');
    const time = new Date().toISOString();
    const original = file ? { id: crypto.randomUUID(), label: file.name, source: true, blob: file, time } : prior;
    if (file) versions.push(original);
    versions.push({ id, label: 'Version ' + (versions.filter(item => !item.source).length + 1),
      parentId: original?.id || null, blob, prompt, time, size });
    $('image-reference').value = '';
    chooseReference(null);
    renderLibrary();
    imageStatus('Image ready.');
  } catch (error) { imageStatus(error.message); }
  finally {
    currentRequest = null;
    for (const field of $('image-form').elements) field.disabled = false;
  }
};
$('save-visual-workspace').onclick = async () => {
  try {
    await LakeSessionStore.visualWorkspace(owner, versions);
    imageStatus('Workspace saved on this device.');
  } catch { imageStatus('The device could not save this workspace. Download any versions you want to keep.'); }
};
$('clear-visual-workspace').onclick = async () => {
  if (currentRequest || !confirm('Clear these images and any saved workspace on this device?')) return;
  try {
    await LakeSessionStore.visualWorkspace(owner, []);
    versions = [];
    chooseReference(null);
    renderLibrary();
    imageStatus('Workspace cleared.');
  } catch { imageStatus('Could not clear the saved workspace.'); }
};
$('export-visual-lineage').onclick = () => downloadJson({
  schemaVersion: 1, versions: versions.map(({ blob, ...version }) => ({ ...version, mime: blob.type }))
}, 'lake-visual-versions.json');

async function startVisualStudio() {
  const response = await fetch('/visual/config', { cache: 'no-store' });
  if (!response.ok) throw new Error('Image access could not be checked.');
  const config = await response.json();
  if (config.image !== 'available') {
    $('image-setup').textContent = config.image === 'authorization_required'
      ? 'Sign in to The Great Lake to generate and edit images.' : 'Image generation needs provider setup.';
    return;
  }
  owner = config.owner;
  $('image-workspace').hidden = false;
  $('image-setup').textContent = 'The prompt and any selected reference go to OpenAI when you submit.';
  versions = await LakeSessionStore.visualWorkspace(owner).catch(() => []);
  renderLibrary();
  try {
    const draft = JSON.parse(sessionStorage.getItem(stageKey));
    sessionStorage.removeItem(stageKey);
    if (draft?.owner === owner && Date.now() - draft.time < 300000) $('image-prompt').value = draft.text;
  } catch {}
}
const accountEvents = typeof BroadcastChannel === 'function' && new BroadcastChannel('lake-account');
accountEvents?.addEventListener?.('message', event => {
  if (event.data !== 'signed-out') return;
  owner = null;
  currentRequest?.abort();
  location.reload();
});
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
startVisualStudio().catch(error => { $('image-setup').textContent = error.message; });
