const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const express = require('express');

test('the Ukrainian woman preset uses Ukrainian accent instructions without changing the source text', async t => {
  const providerCalls = [];
  const route = {exports:{}};
  const requireRoute = name => {
    if (name === 'openai') return class FakeOpenAI {
      audio = {speech:{async create(input) {
        providerCalls.push(input);
        return {arrayBuffer:async()=>Uint8Array.of(1,2,3,4).buffer};
      }}};
    };
    return name === '../public/audio-pronunciation' ? require('../public/audio-pronunciation') : require(name);
  };
  const file = path.join(__dirname,'../routes/audio.js');
  vm.runInNewContext(fs.readFileSync(file,'utf8'),{
    require:requireRoute,module:route,process:{env:{OPENAI_API_KEY:'fixture-key'}},Buffer,AbortController
  },{filename:file});
  const app = express();
  app.use(express.json());
  app.use('/audio',route.exports);
  const server = app.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/audio`;
  const send = (voice, text) => fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({
    voice,text,speed:1,format:'mp3',locale:'fr-FR',character:'masculine'
  })});
  const text = 'Come on in. Доброго вечора!';
  const response = await send('ukrainian-woman',text);
  assert.equal(response.status,200);
  assert.deepEqual([...new Uint8Array(await response.arrayBuffer())],[1,2,3,4]);
  const preset = providerCalls[0];
  assert.equal(preset.input,text);
  assert.equal(preset.voice,'marin');
  assert.equal(preset.model,'gpt-4o-mini-tts');
  assert.match(preset.instructions,/natural adult woman’s voice/);
  assert.match(preset.instructions,/English with a natural Ukrainian accent/);
  assert.match(preset.instructions,/Ukrainian with native Ukrainian pronunciation/);
  assert.match(preset.instructions,/Do not translate/);
  assert.doesNotMatch(preset.instructions,/French|masculine/);
  assert.equal((await send('cedar','Encore.')).status,200);
  assert.equal(providerCalls[1].voice,'cedar');
  assert.match(providerCalls[1].instructions,/masculine.+French/);
  assert.equal((await send('unknown-preset',text)).status,400);
  assert.equal(providerCalls.length,2);
});
