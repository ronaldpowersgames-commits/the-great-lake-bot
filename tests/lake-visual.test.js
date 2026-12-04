const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { once } = require('node:events');
const { createVisualRouter, detectImage } = require('../routes/visual');
const { headAndShoulders } = require('../public/lake-visual-chart');

const account = '3313033d-c42b-4fd8-b76c-9ae50c940569';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jKq0AAAAASUVORK5CYII=', 'base64');

test('illustrative head and shoulders keeps source values exact and the target hypothetical', () => {
  const chart = headAndShoulders(100, 50);
  assert.equal(chart.illustrative, true);
  assert.equal(chart.head, 100);
  assert.equal(chart.neckline, 50);
  assert.equal(chart.target, 0);
  assert.ok(chart.points[1].value < chart.points[3].value);
  assert.equal(chart.points[4].value, chart.neckline);
  assert.equal(headAndShoulders(100.06, 50.02).target, -0.02);
  assert.throws(() => headAndShoulders(50, 100), /below/);
});

test('visual generation and explicit reference edits go to the correct provider endpoint, behind Lake identity', async t => {
  const providerCalls = [];
  const app = express();
  app.use(express.json());
  app.use('/visual', createVisualRouter({
    authenticate(req, _, next) {
      if (req.get('X-Fixture-Session')) req.lakeAccount = { id: account };
      next();
    },
    env: { APP_ORIGIN: 'https://lake.test', OPENAI_API_KEY: 'fixture-key', LAKE_IMAGE_MODEL: 'fixture-model' },
    async fetchImpl(url, input) {
      providerCalls.push({ url, input });
      return Response.json({ data: [{ b64_json: png.toString('base64') }] });
    }
  }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port + '/visual';
  const data = JSON.stringify({ prompt: 'Draw a lake', size: '1536x1024' });
  const json = { 'Content-Type': 'application/json', origin: 'https://lake.test' };
  assert.equal((await (await fetch(base + '/config')).json()).image, 'authorization_required');
  assert.equal((await fetch(base + '/image', { method: 'POST', headers: json, body: data })).status, 401);
  assert.equal((await fetch(base + '/image', { method: 'POST', headers: { ...json, origin: 'https://elsewhere.test' }, body: data })).status, 403);
  assert.equal(providerCalls.length, 0);
  const authorized = { ...json, 'X-Fixture-Session': 'active' };
  const generated = await fetch(base + '/image', { method: 'POST', headers: authorized, body: data });
  assert.equal(generated.status, 200);
  assert.equal(generated.headers.get('X-Lake-Account'), account);
  assert.deepEqual(Buffer.from(await generated.arrayBuffer()), png);
  assert.match(providerCalls[0].url, /generations$/);
  assert.equal(JSON.parse(providerCalls[0].input.body).model, 'fixture-model');
  const edit = new FormData();
  edit.set('prompt', 'Shift the colors to blue');
  edit.set('image', new Blob([png], { type: 'image/png' }), 'reference.png');
  const edited = await fetch(base + '/image', { method: 'POST', headers: { origin: json.origin, 'X-Fixture-Session': 'active' }, body: edit });
  assert.equal(edited.status, 200);
  assert.match(providerCalls[1].url, /edits$/);
  assert.deepEqual(Buffer.from(await providerCalls[1].input.body.get('image[]').arrayBuffer()), png);
  edit.set('image', new Blob(['plain text disguised as a file'], { type: 'image/png' }), 'invalid.png');
  assert.equal((await fetch(base + '/image', { method: 'POST', headers: { origin: json.origin, 'X-Fixture-Session': 'active' }, body: edit })).status, 400);
  assert.equal(providerCalls.length, 2);
  assert.equal(detectImage(png), 'image/png');
});
