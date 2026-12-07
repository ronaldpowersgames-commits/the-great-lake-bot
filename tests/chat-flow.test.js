const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

function browserContext() {
  const elements = new Map();
  const context = vm.createContext({
    console, FormData, File, Blob, Date, atob, TextDecoder, crypto:require('node:crypto').webcrypto,
    LakeMirror: require('../public/mirror-mode'),
    LakeGuidedModes: require('../public/guided-modes'),
    LakeTranscriptReview: require('../public/transcript-review'),
    LakeMeetingMemory: require('../public/meeting-memory'),
    LakeMemoryAnchors: require('../public/memory-anchors'),
    LakeCrewRelationships: require('../public/crew-relationships'),
    LakeOrganization: require('../public/organization'),
    LakeAdaptiveSuggestions: require('../public/adaptive-suggestions'),
    window: {addEventListener() {}},
    document: { addEventListener() {}, getElementById(id) {
      if (!elements.has(id)) elements.set(id, { value: '', style: {}, textContent: '', remove() {}, setAttribute() {} });
      return elements.get(id);
    } },
    closeInlineSpeech() {}, showNewTideMoodReminder() {},
    scheduleInputResize() {},
    saveCrew() {}, saveSuggestedCrew() {}, renderCrew() {}, hideRipple() {}, showRipple() {},
    renderFilePreviews() {}, renderTranscriptStatus() {}, renderAdaptiveSuggestions() {}, retireAdaptiveSuggestions() {}, suggestionPreferencePayload() { return {chosen:{},dismissed:{},recent_chosen_kinds:[]}; }, saveSession() {}, updateCurrents() {}, showToast() {},
    storageKey(key) { return 'lake_test_' + key; },
    showBackendModel(model) { context.document.getElementById('backendModelInfo').textContent = `\ud83e\udd16 Model: ${model}`; },
    appendUserWave(text) { context.visibleMessages.push(text); },
    appendLakeWave(text) { context.replies.push(text); },
    visibleMessages: [], replies: [],
    fetch: async (url, options) => {
      if (url.startsWith('data:')) return { blob: async () => new Blob(['transcript'], { type: 'text/plain' }) };
      context.sent = options.body;
      return { ok: true, json: async () => ({ reflection: 'Found Sam.', model: 'gpt-4o-test' }) };
    }
  });
  vm.runInContext('let crewMembers = []; let suggestedCrew = []; let selectedFiles = []; let chatHistory = []; let allSessions = []; let tideFolders = []; let currentSessionId = null; let currentUser = {name:"Ron"}; let currentMood = "calm"; let sessionLoadPromise = Promise.resolve(); let pendingFileLoads = 0;', context);
  vm.runInContext(script.slice(script.indexOf('const IGNORE_WORDS'), script.indexOf('// STORAGE HELPERS')), context);
  vm.runInContext(script.slice(script.indexOf('const LAKE_MOOD_CODES'), script.indexOf('function renderAdaptiveSuggestions(')), context);
  vm.runInContext(script.slice(script.indexOf('function triggerDailyPrinciple('), script.indexOf('// RENDER WAVES')), context);
  vm.runInContext('fileToBase64 = async file => "data:text/plain;base64,dGVzdA=="; renderTranscriptStatus=()=>{};', context);
  return context;
}

test('alias matches remain reviewable, and similar full names are not merged', () => {
  const context = browserContext();
  vm.runInContext('crewMembers = [{name:"Ronald Powers",nickname:"User, Ronnie, Ron"},{name:"Sam Jones"}];', context);
  assert.equal(vm.runInContext('findCrewAliasMatch({name:"User"}).length', context), 1);
  assert.equal(vm.runInContext('findCrewAliasMatch({name:"Sam Smith"}).length', context), 0);
  vm.runInContext('processNamesFromResponse(`PLAYER_TAGS_JSON {"players":[{"name":"User","organization":"Penguin King","role":"Supplier Account Manager","relationship":"Professional contact","communication_style":"Playful and direct","confidence":"high","evidence":"User led the meeting","needs_confirmation":true}]} END_PLAYER_TAGS_JSON`);', context);
  assert.equal(vm.runInContext('suggestedCrew[0].confidence', context), 'needs confirmation');
  assert.equal(vm.runInContext('suggestedCrew[0].organization', context), 'Penguin King');
  assert.equal(vm.runInContext('suggestedCrew[0].role', context), 'Supplier Account Manager');
  assert.equal(vm.runInContext('suggestedCrew[0].relationship', context), 'Professional contact');
  assert.equal(vm.runInContext('suggestedCrew[0].communicationStyle', context), 'Playful and direct');
  assert.equal(vm.runInContext('crewMembers.length', context), 2);
  assert.equal(vm.runInContext('normalizePersonKey("Jos\u00e9")', context), 'jose');
});

test('Tag Players shows a short message and resends the latest interaction attachment', async () => {
  const context = browserContext();
  vm.runInContext('crewMembers = [{name:"Ronald Powers",nickname:"User, Ron"}]; chatHistory = [{role:"user",content:"Read this",attachments:[{name:"chat.txt",type:"text/plain",data:"data:text/plain;base64,dGVzdA=="}]}];', context);
  await vm.runInContext('sendWave({visibleText:"Tag players",requestText:"Hidden identity instructions",reuseAttachments:true})', context);
  assert.equal(context.visibleMessages[0], 'Tag players');
  assert.equal(context.sent.get('message'), 'Hidden identity instructions');
  assert.equal(context.sent.getAll('file').length, 1);
  assert.match(context.sent.get('crew'), /User, Ron/);
  assert.equal(context.document.getElementById('backendModelInfo').textContent, '\ud83e\udd16 Model: gpt-4o-test');
  assert.equal(vm.runInContext('waveInFlight', context), false);
});

test('machine player data is removed from visible replies', () => {
  const context = browserContext();
  assert.equal(vm.runInContext('stripPlayerTagsJson(`Sam needs confirmation.\nPLAYER_TAGS_JSON {"players":[]} END_PLAYER_TAGS_JSON`)', context), 'Sam needs confirmation.');
});

test('/tag and the Tag Players button use the same reconciliation request', async () => {
  const button = browserContext();
  await vm.runInContext('tagPlayers("Sally")', button);
  const command = browserContext();
  command.document.getElementById('lakeInput').value = '/tag Sally';
  await vm.runInContext('sendWave()', command);
  assert.equal(command.sent.get('action'), 'tag-players');
  assert.equal(command.sent.get('message'), button.sent.get('message'));
  assert.match(command.sent.get('message'), /Sally/);
});

test('exact Crew alias associations are deduplicated while a conflicting role requires review', () => {
  const context = browserContext();
  vm.runInContext(`crewMembers=[{name:'Sally Lee',codename:'Bags',role:'Advisor'}];
    const evidence='Bags spoke about the upcoming meeting.';
    const source={id:'meeting',history:[{role:'user',content:evidence}]};
    const tag=player=>'PLAYER_TAGS_JSON '+JSON.stringify({players:[player]})+' END_PLAYER_TAGS_JSON';
    const player={name:'Bags',confidence:'high',needs_confirmation:false,evidence};
    processNamesFromResponse(tag(player),source);
    processNamesFromResponse(tag(player),source);
    processNamesFromResponse(tag({...player,role:'Director'}),source);`, context);
  assert.equal(vm.runInContext('crewMembers[0].observations.length', context), 1);
  assert.equal(vm.runInContext('crewMembers[0].role', context), 'Advisor');
  assert.match(vm.runInContext('suggestedCrew[0].reviewMessage', context), /conflict/);
  assert.equal(vm.runInContext('suggestedCrew[0].context', context), undefined);
});

test('Crew tagging fills missing organization and role from exact user clauses and prefills a new player', () => {
  const context = browserContext();
  vm.runInContext(`crewMembers=[{name:'Sally Lee',codename:'Bags'}];
    const evidence='Bags works at Northstar.';
    const role='Bags is a lead advisor.';
    const source={id:'meeting',history:[{role:'user',content:evidence+' '+role+' Jamie works at Southport.'}]};
    const selfEvidence='I work at Eastport.';
    source.history[0].content+=' '+selfEvidence;
    crewMembers.push({name:'Ronald Powers',nickname:'Ronnie',isSelf:true});
    const players=[
      {name:'Bags',organization:'Northstar',role:'Lead advisor',confidence:'high',needs_confirmation:false,evidence,field_evidence:{role}},
      {name:'Jamie',organization:'Southport',confidence:'high',needs_confirmation:true,evidence:'Jamie works at Southport.',suggested_codename:'The Harbor Lead'},
      {name:'Ronnie',organization:'Eastport',confidence:'high',needs_confirmation:false,evidence:selfEvidence,field_evidence:{organization:selfEvidence}}
    ];
    processNamesFromResponse('PLAYER_TAGS_JSON '+JSON.stringify({players})+' END_PLAYER_TAGS_JSON',source);`, context);
  assert.equal(vm.runInContext('crewMembers[0].organization', context), 'Northstar');
  assert.equal(vm.runInContext('crewMembers[0].role', context), 'Lead advisor');
  assert.equal(vm.runInContext('crewMembers[0].observations.at(-1).fieldEvidence.role', context), 'Bags is a lead advisor.');
  assert.equal(vm.runInContext('suggestedCrew[0].organization', context), 'Southport');
  assert.equal(vm.runInContext('suggestedCrew[0].suggestedCodename', context), 'The Harbor Lead');
  assert.equal(vm.runInContext('suggestedCrew[0].codename', context), '');
  assert.equal(vm.runInContext('crewMembers[1].organization', context), 'Eastport');
});

test('visible player details prefill review and a confirmed self identity tags automatically',()=>{
  const context=browserContext();
  vm.runInContext('crewMembers=[{name:"Ronald Powers",nickname:"Ronnie Powers, Ronnie",isSelf:true}];',context);
  vm.runInContext(`processNamesFromResponse(\`### Player 1: Daniela Chung
**Name:** Daniela Chung
**Organisation:** Penguin King
**Role:** Supplier Account Manager
**Relationship:** Professional supplier contact
**Observed communication style:** Playful and direct

PLAYER_TAGS_JSON {"players":[{"name":"Daniela Chung","confidence":"high","needs_confirmation":true,"evidence":"Daniela Chung appears in the supplied screenshot"},{"name":"Ronnie Powers","confidence":"high","needs_confirmation":false,"evidence":"Ronnie Powers appears in the supplied screenshot"}]} END_PLAYER_TAGS_JSON\`);`,context);
  assert.equal(vm.runInContext('suggestedCrew.length',context),1);
  assert.equal(vm.runInContext('suggestedCrew[0].organization',context),'Penguin King');
  assert.equal(vm.runInContext('suggestedCrew[0].role',context),'Supplier Account Manager');
  assert.equal(vm.runInContext('suggestedCrew[0].relationship',context),'Professional supplier contact');
  assert.equal(vm.runInContext('suggestedCrew[0].communicationStyle',context),'Playful and direct');
  assert.equal(vm.runInContext('crewMembers[0].observations.length',context),1);
});

test('adaptive prompt metadata is hidden from chat and stored as tappable next moves', async () => {
  const context=browserContext();
  context.fetch=async (url,options)=>{
    context.sent=options.body;
    return {ok:true,json:async()=>({reflection:'Useful answer.\nLAKE_PROMPTS_JSON\n{"suggestions":[{"label":"Design the next observation","prompt":"Help me design the next observation that distinguishes novelty from repeat engagement.","kind":"test","why":"The current signal has several explanations."}]}\nEND_LAKE_PROMPTS_JSON',model:'gpt-4o-test'})};
  };
  await vm.runInContext('sendWave({requestText:"What should I examine next?"})',context);
  assert.equal(context.replies[0],'Useful answer.');
  assert.equal(vm.runInContext('chatHistory.at(-1).promptSuggestions[0].kind',context),'test');
  assert.doesNotMatch(vm.runInContext('chatHistory.at(-1).content',context),/LAKE_PROMPTS_JSON/);
  assert.equal(context.sent.get('firstResponse'),'true');
  assert.equal(context.sent.get('responseLanguage'),'en-US');
  assert.deepEqual(JSON.parse(context.sent.get('suggestionProfile')),{chosen:{},dismissed:{},recent_chosen_kinds:[]});
});

test('the interface fills an even fallback set when a regular reply has no suggestions',async()=>{
  const context=browserContext();
  context.fetch=async (url,options)=>{context.sent=options.body;return {ok:true,json:async()=>({reflection:'A useful first answer.',model:'gpt-4o-test'})};};
  await vm.runInContext('sendWave({requestText:"Help me understand this situation"})',context);
  assert.equal(vm.runInContext('chatHistory.at(-1).promptSuggestions.length',context),8);
});

test('late Crew suggestions retain the originating conversation and file evidence', () => {
  const context = browserContext();
  vm.runInContext('currentSessionId = "elsewhere"; processNamesFromResponse(`PLAYER_TAGS_JSON {"players":[{"name":"Jo","confidence":"high","evidence":"Named in source"}]} END_PLAYER_TAGS_JSON`, {id:"original",history:[{attachments:[{name:"original.txt"}]}]});',context);
  assert.equal(vm.runInContext('suggestedCrew[0].observation.sessionId',context),'original');
  assert.equal(vm.runInContext('suggestedCrew[0].observation.sources[0]',context),'original.txt');
});

test('Enter sends and Shift+Enter makes a newline without sending during IME or repeats', () => {
  const context = browserContext();
  vm.runInContext(script.slice(script.indexOf('function handleKey('), script.indexOf('function autoResize(')), context);
  vm.runInContext('let sendCount = 0; sendWave = () => sendCount++;', context);
  let prevented = 0;
  context.handleKey({ key: 'Enter', shiftKey: true, preventDefault() { prevented++; } });
  assert.equal(prevented, 0);
  for (const flags of [{ isComposing: true }, { keyCode: 229 }]) {
    context.handleKey({ key: 'Enter', ...flags, preventDefault() { prevented++; } });
  }
  assert.equal(prevented, 0);
  context.handleKey({ key: 'Enter', preventDefault() { prevented++; } });
  assert.equal(prevented, 1);
  context.handleKey({key:'Enter',repeat:true,preventDefault(){prevented++;}});
  assert.equal(prevented,2);
  assert.equal(vm.runInContext('sendCount', context), 1);
});

test('aspirational Post Imagery keeps its learnings behind Tools instead of core chat',()=>{
  const context=vm.createContext({console,Date,Math});
  vm.runInContext(script.slice(script.indexOf('function cleanLakeShareText'),script.indexOf('function wrapCanvasText')),context);
  vm.runInContext(script.slice(script.indexOf('let postCards=[]'),script.indexOf('function configureShareDialog')),context);
  context.sample=`## Card 1 — Reality Check
One question can return an afternoon to you.
**Fact:** What actually happened?
**Story:** What meaning did I add?
**Choice:** What can I do next?

## Card 2 — Small Things
A tiny action can change the temperature of a day.
**Moment:** Someone drops their keys.
**Difference:** You stop and help.
**Reminder:** Meaning need not be remembered.

## Card 3 — Better Friction
Not every resistance is a warning.
**Signal:** Name the precise obstacle.
**Test:** Try the smallest reversible move.
**Learning:** Update from what happens.`;
  assert.equal(vm.runInContext('parseGeneratedPostCards(sample).length',context),3);
  assert.equal(vm.runInContext('parseGeneratedPostCards(sample)[0].items[1].label',context),'Story');
  assert.match(html,/id="postCardsTab"[^>]+aria-label="Open Post Cards"[^>]*><span>📮<\/span><\/button>/);
  assert.doesNotMatch(html,/id="postCardsTab"[^>]*>[^<]*POST CARDS/);
  assert.match(html,/🧰 Tools ▾/);
  assert.match(html,/Post Imagery · prototype/);
  assert.doesNotMatch(html,/postCardsTab'\)\.hidden=false/);
  assert.match(html,/onclick="openWaveShareImage\(\)">Share as image/);
  const waveImageShare=html.slice(html.indexOf('async function openWaveShareImage()'),html.indexOf('function messageSource('));
  assert.match(waveImageShare,/drawWaveShareImage\(originalShareMessage\)/);
  assert.doesNotMatch(waveImageShare,/postFromWave|postCardEditor/);
});

test('emoji aliases expand only a configured leading emoji to an existing slash shortcut',()=>{
  const start=script.indexOf('function expandComposerEmojiShortcut(');
  const end=script.indexOf('function insertComposerPrompt(', start);
  const context=vm.createContext({
    LAKE_MOOD_CODES:{deep:'analytical'},
    storageKey:key=>key,
    localStorage:{getItem:()=> '⚡ = /deep\n🔒 = /brief\n🎉 = /missing\n👍🏽 = /pdf\n# 🌊 = /deep'},
    composerCommands:()=>new Map([['brief',{}],['pdf',{}]])
  });
  const expand=vm.runInContext(script.slice(start,end)+'\nexpandComposerEmojiShortcut',context);
  assert.equal(expand('⚡️ Help me think',{}),'/deep Help me think');
  assert.equal(expand('🔒',{}),'/brief');
  assert.equal(expand('👍🏽',{}),'/pdf');
  assert.equal(expand('Thanks ⚡',{}),'Thanks ⚡');
  assert.equal(expand('🎉 Keep this',{}),'🎉 Keep this');
  assert.equal(expand('🌊',{}),'🌊');
});

test('rename is a real reserved command with Hotkey and persistent title execution',()=>{
  assert.match(html,/commands\.set\('rename'/);
  assert.match(html,/actionType==='rename-command'/);
  assert.match(html,/options\.action='rename-tide'/);
  assert.match(html,/async function applyTideName/);
  assert.match(html,/session\.nameSource='manual'/);
  const chatRoute=fs.readFileSync(path.join(root,'routes/chat.js'),'utf8');
  assert.match(chatRoute,/TIDE RENAME COMMAND/);
  assert.match(chatRoute,/The application—not the model—performs and confirms the rename/);
});

test('homepage alternates Ride a Wave and pro tips with a bounded explore cadence',()=>{
  assert.match(html,/const featured=appearances%2===0/);
  assert.match(html,/const exploring=proNumber%4===0/);
  assert.match(html,/tip\.classList\.add\('shore-wave-arrival'\)/);
  assert.match(html,/tip\.classList\.add\('shore-wave-recede'\)/);
});

function handoffFixture(scope) {
  return {
    scope, coverage: { source_session_ids: ['current'], limitations: ['Original attachments not included'] },
    user_context: [], people: [],
    conversation: { summary: 'Current discussion', decisions: [], open_questions: ['What next?'], unfinished_work: [] },
    total_context: { summary: '', patterns: [], preferences: [] }, contribution_to_total: [],
    resume: { active_topic: 'Current discussion', last_user_intent: 'Make a backup', next_step: 'Confirm the current goal', avoid: [] }
  };
}

test('snapshot source scopes retain whole histories but omit account metadata and original attachment blobs', () => {
  const { build } = require('../public/snapshot-context');
  const current = { id: 'current', history: [{ role: 'user', content: 'CURRENT', attachments: [{name:'chat.png',data:'SECRET_BASE64'}] }] };
  const sessions = [{ id: 'old', history: [{role:'user',content:'EARLIER ' + 'x'.repeat(300000) + ' END_OF_OLD'}] }, current];
  const args = { current, sessions, crew: [{name:'Sam',observations:[{reviewed:true,note:'Reviewed fact'},{reviewed:false,note:'UNREVIEWED'}]}], user:{name:'Ron',email:'PRIVATE_EMAIL',password:'PRIVATE_PASSWORD'} };
  const chat = build({ ...args, scope:'chat' });
  assert.equal(chat.manifest.sessionCount, 1);
  assert.doesNotMatch(chat.parts.map(part => part.text).join(''), /EARLIER|Reviewed fact|SECRET_BASE64|PRIVATE_EMAIL/);
  const total = build({ ...args, scope:'both' });
  assert.equal(total.manifest.sessionCount, 2);
  assert.equal(total.manifest.messageCount, 2);
  const text = total.parts.map(part => part.text).join('');
  assert.match(text, /END_OF_OLD/);
  assert.match(text, /Reviewed fact/);
  assert.doesNotMatch(text, /UNREVIEWED|SECRET_BASE64|PRIVATE_EMAIL|PRIVATE_PASSWORD/);
  assert.ok(total.parts.every(part => part.text.length < 320000));
});

test('AI handoffs request strict structured output, ignore unrelated history and reject malformed artifacts', async () => {
  const { handler, requests } = routeContext(() => JSON.stringify(handoffFixture('chat')));
  let result;
  await handler({body:{message:'Export an AI handoff',action:'snapshot-chat',history:JSON.stringify([{role:'user',content:'UNRELATED_HISTORY'}])},files:[]}, {
    json(value) { result = value; }, status() { return this; }
  });
  assert.equal(result.handoff.scope, 'chat');
  const request = requests.at(-1);
  assert.equal(request.response_format.json_schema.strict, true);
  assert.doesNotMatch(JSON.stringify(request.messages), /UNRELATED_HISTORY/);
  assert.match(request.messages[0].content, /output JSON only, no follow-up/);
  const invalid = routeContext(() => '{"scope":"chat"}');
  let status;
  await invalid.handler({body:{message:'Export',action:'snapshot-chat'},files:[]}, {
    json(value) { result = value; }, status(value) { status = value; return this; }
  });
  assert.equal(status, 502);
  assert.match(result.error, /validated/);
});

test('all moods prioritize brevity and natural reactions without changing the model', async () => {
  for (const mood of ['calm','analytical','stormy']) {
    const { handler, requests } = routeContext();
    await handler({body:{message:'Quick answer, no follow-up, I have to go',mood},files:[]}, {json() {},status() {return this;} });
    const request = requests.at(-1);
    assert.match(request.messages[0].content, /no follow-up/);
    assert.match(request.messages[0].content, /emoji-only response/);
    assert.equal(request.model, requests[0].model);
  }
});

test('modes have distinct conversational behaviors and Stormy keeps the edge off personal attacks', () => {
  const { context } = routeContext();
  const calm = context.getMoodContext('calm');
  const analytical = context.getMoodContext('analytical');
  const stormy = context.getMoodContext('stormy');
  assert.match(calm, /room for the user to find their own words/);
  assert.match(context.getMoodContext('shallow'), /CURRENT LAKE MOOD: SHALLOW/);
  assert.match(context.getMoodContext('shallow'), /short splashes/);
  assert.match(analytical, /what evidence would distinguish them/);
  assert.match(stormy, /dry wit/);
  assert.match(stormy, /confident, mischievous openers/);
  assert.match(stormy, /never the person's worth/);
  assert.match(stormy, /Dial down the wit for grief, distress/);
  assert.match(stormy, /15–20% fewer words/);
  assert.equal(context.getMoodContext('unknown'), calm);
});

test('response language settings override slang-based inference',()=>{
  const {context}=routeContext();
  assert.match(context.getLanguageContext(),/US spelling and usage/);
  assert.match(context.getLanguageContext('en-US'),/US spelling and usage/);
  assert.match(context.getLanguageContext('en-US'),/overrides language or spelling inferred from the user's slang/);
  assert.match(context.getLanguageContext('en-GB'),/UK spelling and usage/);
  assert.match(context.getLanguageContext('es'),/Respond in Spanish/);
  assert.match(context.getLanguageContext('auto'),/one slang word/);
});

test('full backups preserve original files and complete history without exporting login secrets', () => {
  const { build } = require('../public/full-backup');
  const content = 'x'.repeat(350000) + 'END_OF_HISTORY';
  const backup = build({ user: {name:'Ron',email:'ron@example.test',password:'SECRET',token:'SECRET'},
    sessions:[{id:'old',history:[{role:'user',content,attachments:[{name:'chat.png',data:'ORIGINAL_BASE64'}]}]}],
    current:{id:'current',history:[{role:'assistant',content:'Current reply'}]},
    crew:[{name:'Jo',nickname:'Jojo'}], suggestedCrew:[],settings:{mood:'stormy'} });
  assert.equal(backup.coverage.message_count, 2);
  assert.equal(backup.coverage.truncated, false);
  assert.equal(backup.data.conversations[0].history[0].content, content);
  assert.equal(backup.data.conversations[0].history[0].attachments[0].data, 'ORIGINAL_BASE64');
  assert.match(backup.transfer_prompt, /another|reconstruct continuity/);
  assert.doesNotMatch(JSON.stringify(backup), /SECRET/);
});

test('a late reply remains attached to its original conversation after navigation', async () => {
  const context = browserContext();
  let release;
  context.fetch = async (_url, options) => {
    context.sent = options.body;
    await new Promise(resolve => { release = resolve; });
    return {ok:true,json:async () => ({reflection:'Original chat reply'})};
  };
  context.notices = [];
  context.showReplyNotice = (origin, reply) => context.notices.push({id:origin.id,reply});
  context.document.getElementById('lakeInput').value = 'Original question';
  const pending = vm.runInContext('sendWave()', context);
  while (!release) await new Promise(resolve => setImmediate(resolve));
  const originalId = vm.runInContext('currentSessionId', context);
  vm.runInContext('currentSessionId = null; chatHistory = []; currentMood = "analytical";', context);
  release();
  await pending;
  assert.equal(vm.runInContext('chatHistory.length', context), 0);
  assert.equal(context.replies.length, 0);
  assert.equal(context.notices[0].id, originalId);
  assert.equal(context.notices[0].reply.content, 'Original chat reply');
  assert.equal(context.sent.get('mood'), 'calm');
});

function routeContext(reply = () => 'Test reflection') {
  const requests = [];
  let handler;
  let uploads;
  let postCards;
  const router = { post(path, upload, callback) {
    if (path === '/post-cards') postCards = upload;
    else { handler = callback; uploads = upload; }
  } };
  const context = vm.createContext({
    console: { log() {}, warn() {}, error() {} }, Buffer,
    __dirname: path.join(root, 'routes'), module: { exports: {} },
    process: { env: { OPENAI_API_KEY: 'test-only', OPENAI_MODEL: 'gpt-4o' } },
    require(name) {
      if (name === 'express') return { Router: () => router };
      if (name === 'openai') return { OpenAI: class {
        constructor() { this.chat = { completions: { create: async args => {
          requests.push(args);
          const result = reply(args);
          return { choices: [typeof result === 'string' ? {message: {content:result}} : result], model: 'gpt-4o-test' };
        } } }; }
      } };
      if (name === 'multer') return require('multer');
      if (name === 'pdf-parse') return async () => ({ text: 'PDF participant: Sam' });
      if (name === 'mammoth') return { extractRawText: async () => ({value:'Word participant: Jo'}) };
      return require(name);
    }
  });
  vm.runInContext(fs.readFileSync(path.join(root, 'routes/chat.js'), 'utf8'), context);
  return { requests, handler, uploads, context, postCards };
}

test('long ordinary replies request an answer-first nutshell and preserve the full text', async () => {
  const reflection = '## In a nutshell\nThe key blocker is ownership.\n\n## Source coverage\nOnly parts 1 and 2 were present.\n\n## Findings\nThe work was accepted without an owner.';
  const {handler,requests} = routeContext(() => reflection);
  let result;
  for (const body of [
    {message:'Analyze this exchange in depth',mood:'analytical'},
    {message:'Find the decision across these meetings',action:'meeting-currents'},
    {message:'Analyze the whole transcript',action:'whole-transcript-analysis'}
  ]) {
    await handler({body,files:[]},{json(value){result=value;},status(){return this;}});
    const system = requests.at(-1).messages[0].content;
    assert.match(system,/LONG REPLY ORDER[\s\S]+## In a nutshell[\s\S]+one to three short sentences[\s\S]+actual answer[\s\S]+what changed or why it matters/);
    assert.match(system,/## Source coverage[\s\S]+complete evidence, details, and reasoning/);
    assert.match(system,/Skip the nutshell marker for brief replies[\s\S]+raw data, code, or a copy-ready draft/);
    assert.equal(result.reflection,reflection);
  }
  assert.equal(requests.length,3,'The nutshell uses the same model request as the full answer');

  for (const body of [
    {message:'Analyze this in one short line',mood:'drip'},
    {message:'Return only valid JSON with the findings'},
    {message:'Give me the answer with no summary'},
    {message:'Start 3Q',action:'3q-start'},
    {message:'Summarize the selected Tide',action:'tsummarize'},
    {message:'Export this conversation',action:'snapshot-chat'}
  ]) {
    await handler({body,files:[]},{json(){},status(){return this;}});
    assert.doesNotMatch(requests.at(-1).messages[0].content,/LONG REPLY ORDER/);
  }
});

test('only the first reply section opens by default', () => {
  const formatter = script.slice(script.indexOf('function formatReflection('),script.indexOf('// RIPPLE'));
  const formatReflection = vm.runInNewContext(formatter+'\nformatReflection', {
    escapeHTML: value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
  });
  const details = html => [...html.matchAll(/<details\b([^>]*)>\s*<summary>([^<]+)<\/summary>/g)]
    .map(([, attributes, heading]) => [heading, /(?:^|\s)open(?=\s|=|$)/.test(attributes)]);
  const nutshell = '## In a nutshell\n**Ownership is unclear.**\n\nThe team made two commitments without assigning them.';
  const coverage = '## Source coverage\nOnly parts 1 and 2 were present.';
  const findings = '## Findings\nThe work was accepted without an owner.';
  const reply = [nutshell, coverage, findings].join('\n\n');
  const rendered = formatReflection(reply);
  const defaultDetails = [['In a nutshell', true], ['Source coverage', false], ['Findings', false]];
  assert.deepEqual(details(rendered), defaultDetails);
  assert.match(rendered,/<summary>In a nutshell<\/summary><div[^>]*><strong>Ownership is unclear\.<\/strong><div class="reflection-gap"><\/div>The team made two commitments without assigning them\.<\/div>/);
  assert.match(rendered,/<summary>Source coverage<\/summary><div[^>]*>Only parts 1 and 2 were present\.<\/div>/);
  assert.match(rendered,/<summary>Findings<\/summary><div[^>]*>The work was accepted without an owner\.<\/div>/);
  assert.deepEqual(details(formatReflection(reply, true)), defaultDetails.map(([heading]) => [heading, true]));

  const legacyOpening = formatReflection('Here’s the short version.\n\n'+reply);
  assert.match(legacyOpening,/^Here’s the short version\./);
  assert.deepEqual(details(legacyOpening),defaultDetails);
  assert.deepEqual(details(formatReflection(nutshell)),[['In a nutshell',true]]);
  assert.deepEqual(details(formatReflection(nutshell+'\n\n'+coverage)),defaultDetails.slice(0,2));
  assert.deepEqual(details(formatReflection('## Quick read\nKeep the two estimates separate.\n\n## Details\nThey cover different months.')),
    [['Quick read', true], ['Details', false]]);

  const singleHeading = formatReflection('## Quick read\nKeep the two estimates separate.');
  assert.deepEqual(details(singleHeading),[]);
  assert.match(singleHeading,/<h3[^>]*>Quick read<\/h3>[\s\S]*Keep the two estimates separate\./);
  const fenced = '````md\n## In a nutshell\nA literal heading.\n## Example details\nKeep both headings in the code sample.\n````';
  assert.deepEqual(details(formatReflection(fenced)),[]);
  const withFencedExample = formatReflection(nutshell+'\n\n'+coverage+'\n\n'+fenced+'\n\n'+findings);
  assert.deepEqual(details(withFencedExample),defaultDetails);
  assert.match(withFencedExample,/Example details[\s\S]*Keep both headings in the code sample\./);

  const withEmptyWaves = formatReflection(reply+'\n\n## 🌊 Next Waves\n---');
  assert.deepEqual(details(withEmptyWaves),defaultDetails);
  assert.doesNotMatch(withEmptyWaves,/Next Waves/);
});

test('long chat replies continue after the last complete line without duplicating the document', async () => {
  const first = '# Field guide\n\nBegin with the agreed scope.\nHalf-written sentence';
  const rest = '# Field guide\n\nBegin with the agreed scope.\n\n## Next section\n\nFinish the work.';
  const { handler, requests } = routeContext(args => args.max_completion_tokens === 6000
    ? { message: { content: first }, finish_reason: 'length' }
    : { message: { content: rest }, finish_reason: 'stop' });
  let result;
  await handler({ body: { message: 'Write the complete field guide as a PDF', showSuggestions: 'true' }, files: [] },
    { json(value) { result = value; }, status() { return this; } });
  assert.equal(requests.length, 2);
  assert.match(requests[0].messages[0].content, /write the complete requested content directly in the visible reply/);
  assert.equal(requests[1].messages.at(-2).content, '# Field guide\n\nBegin with the agreed scope.');
  assert.equal(result.reflection, rest);
  assert.equal(result.replyIncomplete, undefined);
});

test('continuing a truncated code block preserves the existing fence and indentation', async () => {
  const first = '```js\nfunction launch() {\n  runPa';
  const rest = '  runPart();\n}\n```';
  const { handler, requests } = routeContext(args => args.max_completion_tokens === 6000
    ? { message: { content: first }, finish_reason: 'length' }
    : { message: { content: rest }, finish_reason: 'stop' });
  let result;
  await handler({ body: { message: 'Write the launch script' }, files: [] },
    { json(value) { result = value; }, status() { return this; } });
  assert.equal(requests[1].messages.at(-2).content, '```js\nfunction launch() {');
  assert.equal(result.reflection, '```js\nfunction launch() {\n  runPart();\n}\n```');
});

test('continuation can join a long unfinished line without inserting white space', async () => {
  const first = 'The guide should include ' + 'a separate section with enough detail for review, '.repeat(8) + 'and an appen';
  const { handler, requests } = routeContext(args => args.max_completion_tokens === 6000
    ? { message: { content: first }, finish_reason: 'length' }
    : { message: { content: first.slice(-100) + 'dix.' }, finish_reason: 'stop' });
  let result;
  await handler({ body: { message: 'Write the complete guide' }, files: [] },
    { json(value) { result = value; }, status() { return this; } });
  assert.equal(requests[1].messages.at(-2).content, first);
  assert.ok(requests[1].messages.at(-1).content.includes(JSON.stringify(first.slice(-100))));
  assert.equal(result.reflection, first + 'dix.');
});

test('reply recovery keeps partial text if the continuation is cut short again or fails', async () => {
  for (const retryFails of [true, false]) {
    const first = 'The first section is complete.\nA partial second section';
    const rest = '\n\n## Second section\nMore usable text that stopped';
    const { handler, requests } = routeContext(args => {
      if (args.max_completion_tokens === 6000) return { message: { content: first }, finish_reason: 'length' };
      if (retryFails) throw new Error('Request timed out');
      return { message: { content: rest }, finish_reason: 'length' };
    });
    let result;
    await handler({ body: { message: 'Write the full guide', showSuggestions: 'true' }, files: [] },
      { json(value) { result = value; }, status() { return this; } });
    assert.equal(requests.length, 2);
    assert.equal(result.reflection, retryFails ? first : 'The first section is complete.' + rest);
    assert.equal(result.replyIncomplete, true);
  }
});

test('a truncated response without visible text retries the same prompt at a higher limit', async () => {
  const { handler, requests } = routeContext(args => args.max_completion_tokens === 6000
    ? { message: { content: null }, finish_reason: 'length' } : 'Complete reply');
  let result;
  await handler({ body: { message: 'Write the full report' }, files: [] },
    { json(value) { result = value; }, status() { return this; } });
  assert.equal(requests.length, 2);
  assert.equal(requests[1].messages, requests[0].messages);
  assert.ok(requests[1].max_completion_tokens > requests[0].max_completion_tokens);
  assert.equal(result.reflection, 'Complete reply');
});

test('structured chat actions reject truncated output without a freeform retry', async () => {
  const { handler, requests } = routeContext(() => ({ message: { content: 'Unfinished action' }, finish_reason: 'length' }));
  let status;
  await handler({ body: { message: 'Summarize the meeting', action: 'tsummarize' }, files: [] },
    { json() {}, status(code) { status = code; return this; } });
  assert.equal(status, 502);
  assert.equal(requests.length, 1);
});

test('Career Coach starts from WORK, persists per Tide, and ends without consuming a draft', async () => {
  const context=browserContext();
  const input=context.document.getElementById('lakeInput');
  input.value='A draft for later';
  vm.runInContext(`chatHistory=[
    {role:'user',content:'Discuss a source',attachments:[{name:'prior.txt',type:'text/plain',data:'data:text/plain;base64,dGVzdA=='}]},
    {role:'user',content:'Mirror',mirror:{mode:'lab',control:'start',runId:'one'}},
    {role:'assistant',content:'A simulated reply',mirror:{mode:'lab',control:'start',runId:'one'}}
  ]; selectedFiles=[new File(['held draft file'],'draft.txt',{type:'text/plain'})];`,context);
  await context.startGuidedMode('career-coach');
  assert.equal(context.sent.get('action'),'career-coach-start');
  assert.equal(context.sent.get('mirror'),null);
  assert.equal(context.sent.get('showSuggestions'),'false');
  assert.equal(context.sent.getAll('file').length,0);
  assert.equal(input.value,'A draft for later');
  assert.equal(vm.runInContext('selectedFiles.length',context),1);
  assert.equal(context.document.getElementById('guidedModeControls').hidden,false);
  assert.equal(JSON.parse(context.sent.get('history')).some(message=>message.content==='A simulated reply'),false);

  vm.runInContext('selectedFiles=[]; chatHistory=JSON.parse(JSON.stringify(chatHistory));',context);
  input.value='I want more time to solve problems.';
  await context.sendWave();
  assert.equal(context.sent.get('action'),'career-coach-turn');
  assert.equal(context.sent.get('message'),'I want more time to solve problems.');

  input.value='Keep this draft too';
  await context.endGuidedMode();
  assert.equal(context.sent.get('action'),'career-coach-end');
  assert.equal(input.value,'Keep this draft too');
  assert.equal(context.document.getElementById('guidedModeControls').hidden,true);
  await context.sendWave();
  assert.equal(context.sent.get('action'),null);
  assert.equal(context.sent.get('mirror'),null);
  assert.equal(context.sent.get('showSuggestions'),'true');

  input.value='Start Career Coach';
  await context.sendWave();
  assert.equal(context.sent.get('action'),'career-coach-start');
  input.value='Debate me: Remote work';
  await context.sendWave();
  assert.equal(context.sent.get('action'),'debate-start');
  assert.equal(context.document.getElementById('guidedModeControls').hidden,true);
  assert.equal(context.document.getElementById('debateControls').hidden,false);
  vm.runInContext('chatHistory=[];',context);
  assert.equal(vm.runInContext('LakeGuidedModes.active(chatHistory)',context),null);
});

test('the Career Coach directive is scoped to coaching requests and suppresses Next Waves', async () => {
  const {handler,requests}=routeContext();
  const history=Array.from({length:28},(_,index)=>({role:'user',content:'Work example '+index}));
  const start={message:'Help me explore my next career',action:'career-coach-start',showSuggestions:'true'};
  async function send(body) {
    await handler({body:{...body,history},files:[]},{json(){},status(){return this;}});
    return requests.at(-1).messages;
  }

  const startMessages=await send(start);
  assert.equal(requests.length,1);
  assert.equal(startMessages.length,26);
  assert.equal(startMessages[1].content,'Work example 4');
  assert.match(startMessages[0].content,/CAREER COACH\. This directive sets the agenda/);
  assert.match(startMessages[0].content,/Ask one natural question at a time/);
  assert.match(startMessages[0].content,/A life event can make priorities feel urgent/);
  assert.match(startMessages[0].content,/small, reversible experiment/);
  assert.match(startMessages[0].content,/Do not emit a suggestion block/);

  const turnMessages=await send({message:'I liked training new hires',action:'career-coach-turn'});
  assert.match(turnMessages[0].content,/Continue from the latest answer/);

  const endMessages=await send({message:'End coaching',action:'career-coach-end'});
  assert.match(endMessages[0].content,/CAREER COACH WRAP-UP/);
  assert.doesNotMatch(endMessages[0].content,/Ask one natural question at a time while exploring/);

  const regularMessages=await send({message:'Help edit this résumé'});
  assert.equal(regularMessages.length,14);
  assert.doesNotMatch(regularMessages[0].content,/CAREER COACH/);
});

test('guided slash shortcuts retain their topic and let the user switch or end modes', async () => {
  const context=browserContext();
  const input=context.document.getElementById('lakeInput');
  async function send(text) {
    input.value=text;
    await context.sendWave();
    return context.sent;
  }
  for(const name of ['work','coach','lostfound'])assert.equal(context.reservedComposerCommand(name),true);
  assert.equal((await send('/work')).get('action'),'career-coach-start');
  let body=await send('/coach Help me finish my short story');
  assert.equal(body.get('action'),'coach-start');
  assert.equal(body.get('message'),'Help me finish my short story');
  assert.equal((await send('The ending feels rushed')).get('action'),'coach-turn');

  await context.startGuidedMode('coach',{type:'Writer',prompt:'Help me practice dialogue.',label:'Practice a Skill'});
  body=await send('Here is my draft');
  assert.equal(body.get('action'),'coach-turn');
  assert.equal(body.get('coachingType'),'Writer');
  body=await send('/lostfound my bike key');
  assert.equal(body.get('action'),'lost-found-start');
  assert.equal(body.get('message'),'my bike key');
  assert.equal(body.get('coachingType'),null);
  assert.equal((await send('I checked the hallway')).get('action'),'lost-found-turn');
  assert.equal((await send('End search')).get('action'),'lost-found-end');
  assert.equal((await send('Help me finish my story')).get('action'),null);
});

test('3Q launches from slash and Next Waves, uses the relevant Crew card, and ends on delivery', async () => {
  const context=browserContext();
  const input=context.document.getElementById('lakeInput');
  context.fetch=async (_url,options)=>{
    context.sent=options.body;
    const action=context.sent.get('action');
    const data=action==='3q-turn' ? {reflection:'1. What gives you good chills?\n2. What brings you peace?\n3. What are you curious about lately?',guidedCompleted:'3q'} : {reflection:'Who are you talking to? Are they in your Crew?'};
    return {ok:true,json:async()=>data};
  };
  vm.runInContext(`crewMembers=[
    {id:'one',name:'Sally Lee',nickname:'Sal',relationship:'Friend',context:'Likes live music'},
    {id:'two',name:'Jo Chin',context:'Unrelated Crew notes'}
  ];`,context);
  assert.equal(context.reservedComposerCommand('3q'),true);
  input.value='/3Q';
  await context.sendWave();
  assert.equal(context.sent.get('action'),'3q-start');
  assert.equal(context.document.getElementById('guidedModeControls').hidden,false);
  input.value='Sal from my Crew, at a concert.';
  await context.sendWave();
  assert.equal(context.sent.get('action'),'3q-turn');
  assert.deepEqual(JSON.parse(context.sent.get('crew')).map(member=>[member.name,member.context]),[['Sally Lee','Likes live music']]);
  assert.equal(context.document.getElementById('guidedModeControls').hidden,true);
  input.value='New topic';
  await context.sendWave();
  assert.equal(context.sent.get('action'),null);

  context.localStorage={getItem(key){return key.endsWith('learnProfile')?'false':null;},setItem(){}};
  context.lakeMemory=()=>({read:()=>null});
  vm.runInContext(`chatHistory=[{role:'assistant',content:'Catching up with Sal',promptSuggestions:[{kind:'3q',label:'3Q',prompt:'/3q Catching up with Sal'}]}];`,context);
  input.value='/w1';
  await context.sendWave();
  assert.equal(context.sent.get('action'),'3q-start');
  assert.equal(context.sent.get('message'),'Catching up with Sal');
  input.value='An unrelated local draft';
  await context.sendWave({requestText:'/3q Catching up with Sal',suggestionKind:'3q',reuseAttachments:false});
  assert.equal(context.sent.get('action'),'3q-start');
  assert.equal(input.value,'An unrelated local draft');
});

test('3Q asks for missing Crew context once and formats exactly three finished questions', async () => {
  const set={setup:'',body:'What gives you good chills?',heart:'What brings you peace?',mind:'What are you curious about lately?'};
  const {handler,requests}=routeContext(args=>JSON.stringify(args.messages.at(-1).content==='Context needed'
    ? {setup:'Who are you talking to, and are they in your Crew?',body:'',heart:'',mind:''} : set));
  const crew=JSON.stringify([{id:'one',name:'Sally Lee',nickname:'Sal',relationship:'Friend',context:'Likes live music'}]);
  async function send(action,message){
    let status=200;
    let reply;
    await handler({body:{action,message,crew,showSuggestions:'true',learnFromMessage:'true'},files:[]},
      {status(value){status=value;return this;},json(value){reply=value;}});
    assert.equal(status,200);
    return reply;
  }
  const start=await send('3q-start','Context needed');
  assert.equal(start.reflection,'Who are you talking to, and are they in your Crew?');
  assert.equal(start.guidedCompleted,undefined);
  assert.match(requests[0].messages[0].content,/If two Crew cards could fit, ask which person/);
  assert.match(requests[0].messages[0].content,/Likes live music/);
  assert.match(requests[0].messages[0].content,/sensual anticipation or arousal/);
  assert.equal(requests[0].response_format.json_schema.name,'lake_three_questions');
  const finished=await send('3q-turn','Sal at a concert');
  assert.equal(finished.reflection,`1. ${set.body}\n2. ${set.heart}\n3. ${set.mind}`);
  assert.equal(finished.guidedCompleted,'3q');
  assert.equal((await send('3q-start','I am catching up with Sal')).guidedCompleted,'3q');
  assert.equal((await send('3q-end','End 3Q')).guidedCompleted,'3q');
  assert.equal(requests.length,3);
});

test('general Coach and Lost & Found send distinct, evidence-based model instructions', async () => {
  const {handler,requests}=routeContext();
  async function send(action,coachingType='') {
    await handler({body:{message:'I need some help',action,coachingType,showSuggestions:'true'},files:[]},
      {json(){},status(){return this;}});
    return requests.at(-1).messages[0].content;
  }
  const coach=await send('coach-start','Writer');
  assert.match(coach,/GENERAL COACH/);
  assert.match(coach,/opened this from Type: Writer/);
  assert.match(coach,/ask one meaningful question at a time/);
  assert.doesNotMatch(await send('coach-turn','Injected unrecognized type'),/Injected unrecognized type/);
  const lost=await send('lost-found-turn');
  assert.match(lost,/LOST & FOUND/);
  assert.match(lost,/last reliable sighting/);
  assert.match(lost,/Never use hypnosis, guided memory recovery or leading questions/);
  assert.match(lost,/pharmacist or prescriber promptly/);
  assert.match(lost,/Never recommend a dose change/);
  assert.doesNotMatch(lost,/opened this from Type:/);
  assert.match(await send('lost-found-end'),/LOST & FOUND WRAP-UP/);
  assert.equal(requests.length,4);
});

test('a guided follow-up continues a requested document without adding Next Waves', async () => {
  const first = '# Practice plan\n\nStart with one exercise.\nUnfinished line';
  const rest = '\n\n## Review\nTry the exercise and record what you learned.';
  const {handler,requests}=routeContext(args => args.max_completion_tokens === 6000
    ? {message:{content:first},finish_reason:'length'}
    : {message:{content:rest},finish_reason:'stop'});
  let result;
  await handler({body:{message:'Write my full coaching plan as a PDF',action:'coach-turn',showSuggestions:'true'},files:[]},
    {json(value){result=value;},status(){return this;}});
  assert.equal(requests.length,2);
  assert.match(requests[1].messages[0].content,/GENERAL COACH/);
  assert.match(requests[1].messages[0].content,/DOCUMENT REQUESTS/);
  assert.match(requests[1].messages[0].content,/Do not emit a suggestion block/);
  assert.equal(result.reflection,'# Practice plan\n\nStart with one exercise.'+rest);
  assert.equal(result.replyIncomplete,undefined);
});

test('ordinary replies validate Captain evidence and route explicit introductions to Crew review', async () => {
  const message = 'I prefer written agendas. My teammate Jamie Vale owns the calendar.';
  const candidates = [
    { key: 'agenda', value: 'Prefers written agendas', evidence: 'I prefer written agendas.' },
    { key: 'person_jamie', person: 'Jamie Vale', value: 'Teammate', evidence: 'My teammate Jamie Vale owns the calendar.' },
    { key: 'person_someone', person: 'Alex', value: 'Teammate', evidence: 'My teammate Jamie Vale owns the calendar.' }
  ];
  const { handler, requests } = routeContext(() => 'A reply.\nLAKE_PROFILE_JSON ' + JSON.stringify(candidates) + ' END_LAKE_PROFILE_JSON');
  let result;
  await handler({ body: { message, learnFromMessage: 'true',
    memoryCoverage: JSON.stringify({ captain: 'unavailable', crew: 'stored', crewStored: 2, crewIncluded: 0 }) }, files: [] },
  { json(value) { result = value; }, status() { return this; } });
  assert.equal(result.profileUpdates.length, 2);
  assert.equal(result.profileUpdates[0].classification, 'user reported');
  assert.equal(result.profileUpdates[1].person, 'Jamie Vale');
  assert.doesNotMatch(result.reflection, /LAKE_PROFILE_JSON/);
  assert.match(requests[0].messages[0].content, /"captain":"unavailable","crew":"stored"/);
});

test('an explicit end to the Tide suppresses suggestions without making a follow-up model request', async () => {
  const { handler, requests } = routeContext(() => 'The draft is ready.\nLAKE_STOP_NEXT_WAVES');
  let result;
  await handler({ body: { message: "Finish the draft, then let's stop here", showSuggestions: 'true' }, files: [] },
    { json(value) { result = value; }, status() { return this; } });
  assert.equal(requests.length, 1);
  for(const objective of ['GAIN MOMENTUM','MAINTAIN MOMENTUM','STOP NEGATIVE MOMENTUM']){
    assert.ok(requests[0].messages[0].content.includes(objective));
  }
  assert.equal(result.reflection, 'The draft is ready.');
  assert.equal(result.stopNextWaves, true);
});

test('a model stop marker cannot suppress Next Waves on a normal completed request', async () => {
  const { handler, requests } = routeContext(() => 'The draft is ready.\nLAKE_STOP_NEXT_WAVES');
  let result;
  await handler({ body: { message: 'Finish the draft', showSuggestions: 'true' }, files: [] },
    { json(value) { result = value; }, status() { return this; } });
  assert.equal(requests.length, 2);
  assert.equal(result.stopNextWaves, undefined);
  assert.doesNotMatch(result.reflection, /LAKE_STOP_NEXT_WAVES/);
});

test('Post Cards use a separate structured request and reject duplicated or malformed card copy', async () => {
  const card = { title: 'Leave room to notice', message: 'A pause can change what you hear.',
    insight: 'Wait one breath after someone finishes. They may have more to say.',
    closing: 'Try it in one conversation today.', theme: 'Listening' };
  const run = async (cards, body) => {
    const { requests, postCards } = routeContext(() => JSON.stringify({ cards }));
    let status = 200;
    let result;
    await postCards({ body }, {
      status(code) { status = code; return this; },
      json(value) { result = value; }
    });
    return { requests, status, result };
  };
  const source = 'Sometimes I talk before my colleague has finished.';
  const valid = await run([card], { source, count: 1 });
  assert.equal(valid.status, 200);
  assert.equal(valid.result.cards[0].title, card.title);
  assert.equal(valid.requests[0].messages.length, 2);
  assert.equal(valid.requests[0].messages[1].content, source);
  assert.equal(valid.requests[0].response_format.json_schema.strict, true);
  assert.equal((await run([{ ...card, closing: card.message }], { source })).status, 502);
  assert.equal((await run([{ ...card, title: '**Markdown**' }], { source })).status, 502);
  assert.equal((await run([card, card, card], { count: 3 })).status, 502);
  assert.equal((await run([], { source: '', count: 1 })).requests.length, 0);
});

test('missing Next Waves get a contextual retry without replacing the answer', async () => {
  const {handler,requests}=routeContext(args=>args.response_format?.type==='json_object'
    ? JSON.stringify({suggestions:['Saturn','Jupiter','Uranus','Neptune','Mars','Earth'].map(planet=>({
      label:`Compare ${planet}`,prompt:`Compare ${planet}'s atmosphere with the gas giant in your answer.`,kind:'branch'
    }))})
    : 'Gas giants have deep atmospheres.');
  let result;
  await handler({body:{message:'How do gas giants work?',showSuggestions:'true'},files:[]},{json(value){result=value;},status(){return this;}});
  assert.equal(requests.length,2);
  assert.match(requests[1].messages[1].content,/Gas giants have deep atmospheres/);
  const parsed=require('../public/adaptive-suggestions').extract(result.reflection);
  assert.equal(parsed.text,'Gas giants have deep atmospheres.');
  assert.equal(parsed.suggestions.length,6);
});

test('a social Next Waves reply includes one runnable 3Q, honors recent dismissal, and stays off when disabled', async () => {
  const choices=Array.from({length:6},(_,index)=>({label:`Option ${index}`,prompt:`Take approach ${index}`,kind:'branch'}));
  const run=async (body,offer3Q=false)=>{
    const modelChoices=offer3Q?[{label:'Three questions',prompt:'/3q about this chat',kind:'3q'},...choices]:choices;
    const {handler}=routeContext(()=>`Keep it simple.\nLAKE_PROMPTS_JSON\n${JSON.stringify({suggestions:modelChoices})}\nEND_LAKE_PROMPTS_JSON`);
    let result;
    await handler({body:{showSuggestions:'true',...body},files:[]},{json(value){result=value;},status(){return this;}});
    return require('../public/adaptive-suggestions').extract(result.reflection);
  };
  const message='What should I text her before our first date?';
  const social=await run({message});
  assert.equal(social.suggestions.length,6);
  assert.deepEqual(social.suggestions.filter(item=>item.kind==='3q').map(item=>item.prompt),['/3q']);
  const recent=await run({message,recentWaveIntents:'["/3q"]'},true);
  assert.ok(recent.suggestions.every(item=>item.kind!=='3q'));
  const unrelated=await run({message:'How do I sort a list of dates in SQL?'});
  assert.ok(unrelated.suggestions.every(item=>item.kind!=='3q'));
  assert.deepEqual((await run({message,showSuggestions:'false'},true)).suggestions,[]);
});

test('dismissing the 3Q chip sends a recent-offer marker without restoring the chip', async () => {
  const context=browserContext();
  context.saveSession=async()=>{};
  context.saveSuggestionSignal=()=>{};
  vm.runInContext(script.slice(script.indexOf('function dismissAdaptiveSuggestion('),script.indexOf('function dismissAdaptiveSuggestions(')),context);
  vm.runInContext(`chatHistory=[{role:'assistant',content:'Try a casual question.',promptSuggestions:[{label:'3Q · Body, Heart & Mind',prompt:'/3q',kind:'3q'}]}]`,context);
  context.dismissAdaptiveSuggestion(0);
  assert.equal(vm.runInContext('chatHistory[0].promptSuggestions.length',context),0);
  await context.sendWave({requestText:'What should I ask my friend while we catch up?'});
  assert.deepEqual(JSON.parse(context.sent.get('recentWaveIntents')),['/3q']);
});

test('homepage pro-tip opens a short Socratic conversation without reattaching sources', async () => {
  const context = browserContext();
  vm.runInContext('chatHistory = [{role:"user",content:"Old source",attachments:[{name:"old.txt",type:"text/plain",data:"data:text/plain;base64,dGVzdA=="}]}];', context);
  await vm.runInContext('triggerDailyPrinciple()', context);
  assert.match(context.visibleMessages[0], /^Lake, give me pro-tip/);
  assert.equal(context.sent.get('action'), 'pro-tip');
  assert.equal(context.sent.getAll('file').length, 0);
  const { requests, handler } = routeContext();
  await handler({ body: {message:context.sent.get('message'),action:'pro-tip'}, files:[] }, {
    json() {}, status() { return this; }
  });
  assert.match(requests.at(-1).messages[0].content, /followed by exactly ONE inviting, incisive open question/);
});

test('Ice Breaker preserves typed context and reviewed Crew memory for guided questions', async () => {
  const context = browserContext();
  context.document.getElementById('lakeInput').value = 'Meeting Jo at the team lunch';
  vm.runInContext('crewMembers = [{name:"Jo Smith",nickname:"Jo",context:"New teammate",observations:[{reviewed:true,date:"2026-10-08",evidence:"Jo mentioned cycling",note:"Enjoys cycling",sources:["chat.txt"]}]}];', context);
  await vm.runInContext('startIceBreaker()', context);
  assert.equal(context.sent.get('action'), 'ice-breaker');
  assert.match(context.visibleMessages[0], /Meeting Jo at the team lunch/);
  assert.match(context.sent.get('crew'), /Enjoys cycling/);
  const { requests, handler } = routeContext();
  await handler({ body: {message:context.sent.get('message'),action:'ice-breaker',crew:context.sent.get('crew')}, files:[] }, {
    json() {}, status() { return this; }
  });
  const prompt = requests.at(-1).messages[0].content;
  assert.match(prompt, /ICE-BREAKER MODE START/);
  assert.match(prompt, /Offer a usable provisional opener early and continue discovery with ONE natural follow-up question/);
  assert.match(prompt, /Vary the conversational rhythm according to the user's answers/);
  assert.match(prompt, /Do not ask again for information already available/);
  assert.match(prompt, /Enjoys cycling/);
  await handler({ body: {message:'It is our first lunch together',crew:context.sent.get('crew')}, files:[] }, {
    json() {}, status() { return this; }
  });
  assert.match(requests.at(-1).messages[0].content, /ICE-BREAKER CONVERSATIONS/);
  assert.match(requests.at(-1).messages[0].content, /HELP NOW, DEEPEN NATURALLY/);
  assert.match(requests.at(-1).messages[0].content, /do not switch into a question-only interview/);
  assert.match(requests.at(-1).messages[0].content, /stop probing and deliver/);
});

test('Crew group requests send saved relationship context without disclosing contact details', async () => {
  const context = browserContext();
  context.document.getElementById('lakeInput').value = 'Tell me about the Weekend Crew';
  vm.runInContext(`crewMembers = [
    {id:'one', name:'Tipony', groups:['Weekend Crew'], relationships:[{memberId:'two',label:'Brother',reverseLabel:'Sibling'}],
      profileLinks:[{type:'gmail',value:'private@example.test'}]},
    {id:'two', name:'Devin'}
  ];`, context);
  await vm.runInContext('sendWave()', context);
  const posted = context.sent.get('crew');
  assert.deepEqual(JSON.parse(posted).map(person => person.name), ['Tipony']);
  assert.match(posted, /"groups":\["Weekend Crew"\]/);
  assert.match(posted, /"relationships":\[\{"name":"Devin","label":"Brother"\}\]/);
  assert.doesNotMatch(posted, /private@example.test|profileLinks/);
  const { requests, handler } = routeContext();
  await handler({ body: { message:'Tell me about the Weekend Crew', crew:posted }, files:[] }, {
    json() {}, status() { return this; }
  });
  const prompt = requests.at(-1).messages[0].content;
  assert.match(prompt, /"groups":\["Weekend Crew"\]/);
  assert.match(prompt, /"name":"Devin","codename":"","label":"Brother"/);
  assert.doesNotMatch(prompt, /private@example.test/);
});

test('chat reads every attachment and includes the user Crew aliases', async () => {
  const {requests, handler} = routeContext();
  let result;
  const res = { json(value) { result = value; }, status() { return this; } };
  await handler({ body: {message:'Tag players',crew:JSON.stringify([{name:'Ronald Powers',nickname:'User, Ron'}])}, files:[
    {originalname:'chat.png',mimetype:'image/png',buffer:Buffer.from('image'),size:5},
    {originalname:'email.txt',mimetype:'text/plain',buffer:Buffer.from('Sam said hello'),size:14},
    {originalname:'notes.pdf',mimetype:'application/pdf',buffer:Buffer.from('pdf'),size:3}
  ] }, res);
  const content = requests.at(-1).messages.at(-1).content;
  assert.equal(content.filter(part => part.type === 'image_url').length, 1);
  assert.match(JSON.stringify(content), /Sam said hello/);
  assert.ok(content.some(part => part.type === 'file' && part.file.filename === 'notes.pdf'));
  assert.match(requests.at(-1).messages[0].content, /User, Ron/);
  assert.equal(result.model, 'gpt-4o-test');
});

test('six screenshot uploads reach the model; excess uploads return a readable error', async () => {
  const express = require('express');
  const { requests, handler, uploads } = routeContext();
  const app = express();
  app.post('/chat', uploads, handler);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}/chat`;
    const form = new FormData();
    form.append('message', 'Confirm first and last messages');
    for (let index = 0; index < 6; index++) form.append('file', new Blob(['image'], { type: 'image/png' }), `${index}.png`);
    const response = await fetch(url, { method: 'POST', body: form });
    assert.equal(response.status, 200);
    assert.equal(requests.at(-1).messages.at(-1).content.filter(part => part.type === 'image_url').length, 6);
    assert.match(requests.at(-1).messages[0].content, /first visible message/);
    const excess = new FormData();
    for (let index = 0; index < 21; index++) excess.append('file', new Blob(['image'], { type: 'image/png' }), `${index}.png`);
    const rejected = await fetch(url, { method: 'POST', body: excess });
    assert.equal(rejected.status, 400);
    assert.match((await rejected.json()).details, /20 files/);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('long transcripts process the end beyond the previous five-chunk limit', async () => {
  const { requests, context } = routeContext();
  context.original = 'Sam: hello\n'.repeat(5000) + 'Jo: final source message';
  const result = await vm.runInContext('summarizeLargeDocument(original, {originalname:"chat.txt",size:original.length,mimetype:"text/plain"}, "Read it all")', context);
  assert.ok(requests.length > 5);
  assert.ok(requests.some(request => JSON.stringify(request.messages).includes('Jo: final source message')));
  assert.match(result, /RAW END EXCERPT/);
  assert.match(result, /Jo: final source message/);
  assert.doesNotMatch(result, /left out/);
});

test('document summaries retry output limits and reuse completed chunks for follow-up questions', async () => {
  const {requests,context} = routeContext(args => ({message:{content:args.max_completion_tokens < 1800 ? 'INCOMPLETE' : 'Complete source summary'},finish_reason:args.max_completion_tokens < 1800 ? 'length' : 'stop'}));
  context.original = 'Sam: source text\n'.repeat(2500) + 'Jo: final message';
  const first = await vm.runInContext('summarizeLargeDocument(original,{originalname:"transcript.txt",size:original.length},"Read the transcript")',context);
  assert.doesNotMatch(first,/INCOMPLETE/);
  assert.match(first,/Complete source summary/);
  const count = requests.length;
  await vm.runInContext('summarizeLargeDocument(original,{originalname:"transcript.txt",size:original.length},"What size chunks can you read?")',context);
  assert.equal(requests.length,count);
});

test('repeated truncated summaries never reach the final analysis', async () => {
  const {requests,context} = routeContext(() => ({message:{content:'INCOMPLETE'},finish_reason:'length'}));
  await assert.rejects(vm.runInContext('createSummary([{role:"user",content:"Source"}],900)',context),/after retrying/);
  assert.equal(requests.length,3);
});

test('ordinary transcript analysis passes exact text or rejects oversized batches without summarizing', async () => {
  const {requests,handler} = routeContext();
  const original = 'Sam: exact middle wording\r\n'.repeat(700) + 'Jo: last message';
  let result; let status;
  const res = {json(value){result=value;},status(value){status=value;return this;}};
  await handler({body:{message:'Read the exact transcript'},files:[{originalname:'part.txt',mimetype:'text/plain',buffer:Buffer.from(original),size:Buffer.byteLength(original)}]},res);
  assert.equal(requests.length,1);
  assert.ok(requests[0].messages.at(-1).content.some(part => part.text?.includes(original)));
  requests.length = 0;
  await handler({body:{message:'Read all'},files:[{originalname:'large.txt',mimetype:'text/plain',buffer:Buffer.from('x'.repeat(60000)),size:60000}]},res);
  assert.equal(status,413);
  assert.match(result.details,/Nothing was summarized/);
  assert.equal(requests.length,0);
});

test('splitter preserves every character including CRLF, blank lines, BOM and emoji', () => {
  const {split} = require('../public/transcript-splitter');
  assert.deepEqual(split('x'.repeat(60000)).map(part => part.text.length),[29000,29000,2000]);
  for (const original of ['\ufeffSam: hello\r\n\r\nJo: emoji 😀\r\n'.repeat(2000),'x'.repeat(999) + '😀' + 'y'.repeat(4000),'']) {
    const parts = split(original,1000);
    assert.equal(parts.map(part => part.text).join(''),original);
    assert.ok(parts.every(part => part.text.length <= 1000));
    for (let index=1;index<parts.length;index++) assert.equal(parts[index].start,parts[index-1].end);
  }
  assert.throws(() => split('text',500),/1,000/);
});

test('unchecked source files remain in stored history but are not uploaded with follow-ups', async () => {
  const context = browserContext();
  vm.runInContext('chatHistory = [{role:"user",content:"Part one",attachments:[{name:"one.txt",type:"text/plain",data:"data:text/plain;base64,dGVzdA==",excluded:true}]},{role:"user",content:"Part two",attachments:[{name:"two.txt",type:"text/plain",data:"data:text/plain;base64,dGVzdA=="}]}];',context);
  await vm.runInContext('sendWave({requestText:"Read the active part"})',context);
  assert.equal(context.sent.getAll('file').length,1);
  assert.equal(context.sent.getAll('file')[0].name,'two.txt');
  assert.equal(vm.runInContext('chatHistory[0].attachments.length',context),1);
});

test('transcript ZIP import retains verbatim bytes and rejects unsafe or oversized archives', async () => {
  const JSZip = require('jszip');
  const {unpack} = require('../public/transcript-archive');
  const zip = new JSZip();
  const raw = '\ufeffSam: exact text 😀\r\n';
  zip.file('part-002.txt','Second');zip.file('part-001.txt',raw);
  zip.file('transcript-manifest.json','{}');
  const parts = await unpack(JSZip,await zip.generateAsync({type:'uint8array'}));
  assert.deepEqual(parts.map(part => part.name),['part-001.txt','part-002.txt']);
  assert.deepEqual(Buffer.from(parts[0].data),Buffer.from(raw));
  zip.file('script.js','Do not execute');
  await assert.rejects(unpack(JSZip,await zip.generateAsync({type:'uint8array'})),/only TXT/);
  const big = new JSZip();big.file('too-large.txt','x'.repeat(30001));
  await assert.rejects(unpack(JSZip,await big.generateAsync({type:'uint8array'})),/30,000/);
});

test('transcript discussions include guidance for exact splitting and ZIP import without repetitive tutorials', async () => {
  const {handler,requests} = routeContext();
  await handler({body:{message:'How should I upload this transcript?'},files:[]},{json(){},status(){return this;}});
  assert.match(requests.at(-1).messages[0].content,/Settings > Transcript Splitter/);
  assert.match(requests.at(-1).messages[0].content,/do not repeat a tutorial in every reply/);
});

test('interaction analysis invites contextual clarification while respecting evidence, pacing and folder limits', async () => {
  for (const mood of ['calm','analytical','stormy']) {
    const {handler,requests} = routeContext();
    await handler({body:{message:'Help me understand this meeting',mood},files:[]},{json(){},status(){return this;}});
    const prompt=requests.at(-1).messages[0].content;
    assert.match(prompt,/offer a useful initial reading/);
    assert.match(prompt,/ask ONE short, specific context question/);
    assert.match(prompt,/source evidence, user-provided background and the user's perceptions distinct/);
    assert.match(prompt,/Identity clarification takes priority/);
    assert.match(prompt,/do not append a context question mechanically/);
    assert.match(prompt,/folder grouping is not proof/);
    assert.match(prompt,/Never claim to have read all folder contents/);
  }
});

test('prompt Types include twelve choices and a usage guide, with grounded specialist and subtext guidance', async () => {
  const types=require('../public/prompt-types');
  assert.equal(types.length,12);
  const work=types.find(type=>type.name==='WORK');
  assert.equal(work.prompts.length,6);
  assert.equal(work.more.length,6);
  for(const type of types){
    assert.equal(type.coaching.length,6);
    assert.deepEqual(type.coaching.map(prompt=>prompt[3]),[...Array(5).fill('coach-start'),'lost-found-start']);
  }
  assert.deepEqual(work.prompts[0].slice(1),['Career Coach','Start Career Coach','career-coach-start']);
  assert.deepEqual(types.slice(0,7).map(type=>type.name),['Writer','Music','Drawing','Hypnotist','Social','SWIM','Still Waters']);
  assert.ok(types.find(type=>type.name==='Writer')?.prompts.length);
  assert.ok(types.find(type=>type.name==='Music')?.prompts.length);
  for(const type of types.filter(type=>!['Drawing','Writer','Music','SWIM','WORK'].includes(type.name))) {
    assert.equal((type.prompts?.length || 6)+type.more.length,12);
    assert.equal(type.more.at(-1)[1],'Use This Type');
    assert.match(type.more.at(-1)[2],/neither resets this chat/);
  }
  assert.ok(types.find(type=>type.name==='Learn').prompts.some(prompt=>prompt[1]==='Quiz Maker'));
  assert.ok(types.find(type=>type.name==='Learn').prompts.some(prompt=>prompt[1]==='Flashcard Maker'));
  const {handler,requests}=routeContext();
  await handler({body:{message:'Help me interpret this exchange'},files:[]},{json(){},status(){return this;}});
  const prompt=requests.at(-1).messages[0].content;
  assert.match(prompt,/credible alternatives/);
  assert.match(prompt,/Do not invent numerical probabilities/);
  assert.match(prompt,/informed participation/);
  assert.match(prompt,/Separate questions from answers/);
  assert.match(prompt,/do not diagnose a child/);
});

test('self Crew identity reaches analysis, snapshots and first-person meeting retrieval', async () => {
  const {handler,requests}=routeContext();
  await handler({body:{message:'What did I say?',userName:'User',userCrew:JSON.stringify([{name:'Ronald Powers',aliases:'Ron, Ronnie',role:'CRM Lead'}])},files:[]},{json(){},status(){return this;}});
  const prompt=requests.at(-1).messages[0].content;
  assert.match(prompt,/Ronald Powers/);assert.match(prompt,/Ron, Ronnie/);assert.match(prompt,/explicitly marked by the user as themselves/);assert.match(prompt,/clarify conflicting or ambiguous transcript authorship/);
  const crew=[{name:'Ronald Powers',nickname:'Ron, Ronnie',isSelf:true}];
  const snapshot=require('../public/snapshot-context').build({scope:'chat',sessions:[],current:{id:'one',history:[]},crew,user:{name:'User'}});
  assert.match(snapshot.parts[0].text,/"selfCrew"/);assert.match(snapshot.parts[0].text,/Ronald Powers/);
  const result=require('../public/meeting-memory').retrieve([],'What did I commit to?',crew);
  assert.match(JSON.stringify(result),/Ronald Powers/);
  const merged=require('../public/organization').mergeCrew({name:'Ronald Powers'},{name:'Ron',isSelf:true});assert.equal(merged.isSelf,true);
});

test('score cards separate whole-call and participant ratings with coverage limits and consistent arithmetic', async () => {
  for(const mood of ['calm','analytical','stormy']) {
    const {handler,requests}=routeContext();
    await handler({body:{message:'Give me Lake Score Cards for this call',mood},files:[]},{json(){},status(){return this;}});
    const prompt=requests.at(-1).messages[0].content;
    assert.match(prompt,/separate Overall Lake Score/);
    assert.match(prompt,/not an average of participant scores/);
    assert.match(prompt,/rounded to one decimal/);
    assert.match(prompt,/provisional and limited to that material/);
    assert.match(prompt,/Never assume the user attended/);
    assert.match(prompt,/not validated psychological measures/);
    assert.match(prompt,/Higher Volatility Management means better regulation/);
  }
  const schema=require('../core/model/lake_score_model.json').lake_model_schema;
  assert.equal(schema.scoring_methods.lake_score_formula,'(clarity + depth + authenticity + volatility + symbolic_cohesion) / 5');
  assert.ok(schema.scoring_methods.whole_interaction);
  const button=html.match(/data-dock-prompt="([^"]*Overall Lake Score[^"]*)"/);
  assert.ok(button,'Score Cards quick action requests the whole-interaction score');
  assert.match(button[1],/separate cards for participants/);
});

test('follow-up directions are specific, compact and subordinate to the user pace', async () => {
  for(const mood of ['calm','analytical','stormy']) {
    const {handler,requests}=routeContext();
    await handler({body:{message:'Read this exchange',mood,firstResponse:'true',suggestionProfile:JSON.stringify({chosen:{test:3},dismissed:{quiz:2},recent_chosen_kinds:['test']})},files:[]},{json(){},status(){return this;}});
    const prompt=requests.at(-1).messages[0].content;
    assert.match(prompt,/Offer up to eight varied/);
    assert.match(prompt,/optionally include a mood field/);
    assert.match(prompt,/visible answer should stay clean/);
    assert.match(prompt,/explicitly asks for no follow-up/);
    assert.match(prompt,/Never withhold the requested answer/);
    assert.match(prompt,/READABLE ANSWER SHAPE/);
    assert.match(prompt,/begin with a genuinely quick read/);
    assert.match(prompt,/bold supported people's names/);
    assert.match(prompt,/Preserve the useful suggested next move at the end/);
    assert.match(prompt,/regular part of engaged exploratory conversations/);
    assert.match(prompt,/Name the actual person, unresolved thread or decision/);
    assert.match(prompt,/Only offer paths the available material and tools can support/);
    assert.match(prompt,/never repeat the same menu unchanged/);
    assert.match(prompt,/If the user picks an angle, do that work directly/);
    assert.match(prompt,/LAKE_PROMPTS_JSON/);
    assert.match(prompt,/drill_down\|branch\|reinforce\|quiz\|test\|counterpoint\|action/);
    assert.match(prompt,/What scored well\/poorly and the flow pattern explanation/);
    assert.match(prompt,/This score explanation is required/);
    assert.match(prompt,/Suggestion labels use at most one emoji/);
    assert.match(prompt,/one restrained Lake metaphor/);
    assert.match(prompt,/supersede earlier suggestion counts and onboarding requirements/);
    assert.match(prompt,/LOCAL SUGGESTION INTERACTION SIGNALS/);
    assert.match(prompt,/"test":3/);
    assert.match(prompt,/"quiz":2/);
    assert.match(prompt,/A tap is evidence of situational interest, not proof of a stable preference/);
  }
});

test('transcript inventory detects missing parts and counts only exact successful source receipts', () => {
  const review=require('../public/transcript-review');let id=0;
  const one={name:'call-part-001-of-003.txt',data:'data:text/plain;base64,b25l'};
  const copy={...one};const three={name:'call-part-003-of-003.txt',data:'data:text/plain;base64,dGhyZWU=',excluded:true};
  const history=[{role:'user',attachments:[one,copy,three]},{role:'assistant',content:'I read everything'}];
  const sources=review.inventory(history,[],()=>String(++id));assert.equal(sources.length,2);assert.equal(one.sourceId,copy.sourceId);
  let state=review.status(sources,history);assert.equal(state.sent,0);assert.deepEqual(state.missing[0].parts,[2]);
  history.push({role:'assistant',sourceReceipts:[one.sourceId]});state=review.status(sources,history);assert.equal(state.sent,1);assert.equal(state.next.name,three.name);
  const changed={name:one.name,data:'data:text/plain;base64,Y2hhbmdlZA=='};
  const changedSources=review.inventory(history,[changed],()=>String(++id));assert.notEqual(changed.sourceId,one.sourceId);assert.equal(review.status(changedSources,history).sent,1);
});

test('analysis distinguishes attached inventory from current original files and prior sends', async () => {
  const {handler,requests}=routeContext();
  await handler({body:{message:'Read part one',transcriptInventory:JSON.stringify({files:[{id:'one',name:'call-part-001-of-003.txt'},{id:'two',name:'call-part-002-of-003.txt'}],previouslySent:['two'],currentFiles:['one','two']})},files:[{originalname:'call-part-001-of-003.txt',mimetype:'text/plain',buffer:Buffer.from('Exact text.'),size:11}]},{json(){},status(){return this;}});
  const prompt=requests.at(-1).messages[0].content;
  assert.match(prompt,/"filename":"call-part-001-of-003.txt","included_now":true/);
  assert.match(prompt,/"filename":"call-part-002-of-003.txt","included_now":false,"previously_sent":true/);
  assert.match(prompt,/Do not ask the user to upload a listed attached part again/);
  assert.match(prompt,/Never claim full-context analysis simply because every part was previously sent/);
});

test('stitched meeting guidance improves room reads without invented continuity or personality claims', async () => {
  for(const mood of ['calm','analytical','stormy']) {
    const {handler,requests}=routeContext();
    await handler({body:{message:'Read the room across these transcript parts',mood,userName:'Sally'},files:[]},{json(){},status(){return this;}});
    const prompt=requests.at(-1).messages[0].content;
    assert.match(prompt,/Stitch only original source parts actually available in this request/);
    assert.match(prompt,/flag gaps and timestamp resets/);
    assert.match(prompt,/exact first and last visible messages/);
    assert.match(prompt,/Distinguish airtime, formal authority and demonstrated influence/);
    assert.match(prompt,/Silence alone is not withdrawal or disengagement/);
    assert.match(prompt,/Do not infer IQ/);
    assert.match(prompt,/never assume every user is Ronnie/);
    assert.match(prompt,/full[\s\S]*speaker breakdown/);
    assert.match(prompt,/spectrum work co-pilot for Sally/);
    assert.match(prompt,/Quick questions, explicit brevity, source limitations and the existing scoring rules take priority/);
  }
});

test('whole-transcript records require every exact source and persist independent of selected part', () => {
  const review=require('../public/transcript-review');const sources=[1,2,3].map(number=>({name:`call-part-00${number}-of-003.txt`,sourceId:String(number),excluded:number!==2}));
  const history=[{role:'assistant',transcriptMemory:{sourceId:'1',notes:'Erin raised an issue.'}},{role:'assistant',transcriptMemory:{sourceId:'2',notes:'The issue was debated.'}}];
  assert.equal(review.memory(sources,history).complete,false);
  history.push({role:'assistant',transcriptMemory:{sourceId:'3',notes:'The team agreed a next step.'}});
  assert.equal(review.memory(sources,history).complete,true);assert.equal(review.memory(sources,history).parts.length,3);
  sources[0].sourceId='changed';assert.equal(review.memory(sources,history).complete,false);
});

test('whole-transcript reading is presented as the primary transcript action', () => {
  assert.match(html, /\.transcript-primary-action\s*\{/);
  assert.match(html, /linear-gradient\(135deg, #2563eb, #0891b2\)/);
  assert.match(script, /transcript-primary-action/);
  assert.match(script, /START HERE/);
  assert.match(script, /Recommended: read every numbered part safely/);
});

test('part-record extraction reads exact original text, validates output and whole analysis receives every record', async () => {
  const {handler,requests}=routeContext(()=>JSON.stringify({notes:'Erin asks for an owner; Robby commits to follow up.'}));let result;let status;
  const res={json(value){result=value;},status(value){status=value;return this;}};
  const file={originalname:'call-part-001-of-003.txt',mimetype:'text/plain',buffer:Buffer.from('[00:01] Erin: Who owns this?\n[00:02] Robby: I will follow up.'),size:58};
  await handler({body:{message:'Read',action:'transcript-memory'},files:[file]},res);
  assert.match(requests.at(-1).messages[1].content,/Who owns this/);assert.equal(result.transcriptMemory.filename,file.originalname);
  assert.equal(requests.at(-1).response_format.type,'json_schema');
  const bad=routeContext(()=>JSON.stringify({notes:'x'.repeat(1801)}));await bad.handler({body:{action:'transcript-memory'},files:[file]},res);assert.equal(status,502);
  await handler({body:{message:'Compare Erin across the meeting',transcriptWorkingMemory:JSON.stringify({complete:true,total:3,parts:[{filename:'one.txt',notes:'Erin raised an issue.'},{filename:'two.txt',notes:'Erin challenged the timing.'},{filename:'three.txt',notes:'Erin secured an owner.'}]})},files:[]},res);
  const prompt=requests.at(-1).messages[0].content;assert.match(prompt,/Erin raised an issue/);assert.match(prompt,/Erin secured an owner/);assert.match(prompt,/analyze across ALL these part records together/);assert.match(prompt,/compressed, lossy/);
});

test('meeting dates come from titles, preserve uncertainty and accept reviewed corrections', () => {
  const {dateOf} = require('../public/meeting-memory');
  assert.equal(dateOf('2026-08-31_Weekly-part-001-of-003.txt').date,'2026-08-31');
  assert.equal(dateOf('October 12, 2026 call.txt').date,'2026-10-12');
  assert.equal(dateOf('Team_Oct_12_2026_call.txt').date,'2026-10-12');
  assert.equal(dateOf('12 October 2026 call.txt').date,'2026-10-12');
  assert.equal(dateOf('Marching 12 2026.txt').date,null);
  assert.equal(dateOf('03-04-2026 meeting.txt').status,'ambiguous');
  assert.equal(dateOf('2026-02-30 meeting.txt').date,null);
  assert.equal(dateOf('meeting.txt').status,'unknown');
  assert.equal(dateOf('03-04-2026 meeting.txt','2026-04-03').status,'user-reviewed');
});

test('speaker labels update only unique existing full names and skip prose and fuzzy aliases', () => {
  const context=browserContext();
  context.saveCrew=()=>{};
  const text='[00:01:02] Roby: I will send the revised plan.\r\nAutonomy: A useful value.\r\n[00:01:03] Robbie: I will review it.\r\n';
  context.sourceData='data:text/plain;base64,'+Buffer.from(text).toString('base64');
  vm.runInContext('crewMembers=[{name:"Robert Smith",nickname:"Robby"}];suggestTranscriptSpeakers([{name:"2026-08-31-call.txt",data:sourceData}],"call-one");suggestTranscriptSpeakers([{name:"2026-09-07-call.txt",data:sourceData}],"call-two");',context);
  assert.equal(vm.runInContext('crewMembers.length',context),1);
  assert.equal(vm.runInContext('suggestedCrew.length',context),0);
  assert.equal(vm.runInContext('crewMembers[0].observations[0].meetingDates[0].date',context),'2026-08-31');
  assert.equal(vm.runInContext('crewMembers[0].observations[1].meetingDates[0].date',context),'2026-09-07');
  vm.runInContext('crewMembers.push({name:"Robbie Jones",nickname:"Robbie"});suggestTranscriptSpeakers([{name:"2026-09-07-call.txt",data:sourceData}],"ambiguous");',context);
  assert.equal(vm.runInContext('crewMembers[0].observations.length',context),2);
});

test('meeting retrieval expands reviewed aliases, cites exact ranges and does not inflate repeated uploads', () => {
  const {retrieve}=require('../public/meeting-memory');
  const docs=[{id:'one',sessionId:'old',filename:'2026-08-31-call.txt',text:'[00:01] Robby: I will send the revised plan.\r\n'},
    {id:'two',sessionId:'new',filename:'2026-09-07-call.txt',text:'[00:02] Robert: The revised plan is ready.\r\n'}];
  const result=retrieve([...docs,{...docs[0],id:'duplicate',sessionId:'copy'}],'Robert Smith commitments',[{name:'Robert Smith',nickname:'Robby, Robert'}]);
  assert.equal(result.coverage.indexed_meetings,2);
  assert.equal(result.coverage.duplicate_sources,1);
  assert.equal(result.coverage.complete_archive_in_context,false);
  assert.equal(result.coverage.represented_meetings,2);
  for(const passage of result.passages)assert.equal(passage.text,docs.find(doc=>doc.id===passage.source_id).text.slice(passage.start,passage.end));
});

test('reviewed meeting dates are carried into the model request without using upload timestamps', async () => {
  const {handler,requests}=routeContext();
  await handler({body:{message:'Read this call',sourceMetadata:JSON.stringify([{filename:'03-04-2026-call.txt',meetingDate:'2026-04-03'}])},files:[{originalname:'03-04-2026-call.txt',mimetype:'text/plain',buffer:Buffer.from('[01:02:15] Robby: Yes.'),size:23}]},{json(){},status(){return this;}});
  assert.match(JSON.stringify(requests.at(-1).messages.at(-1).content),/2026-04-03/);
  assert.match(requests.at(-1).messages[0].content,/not upload dates/);
  assert.match(requests.at(-1).messages[0].content,/do not automatically merge|Do not automatically merge/);
});

test('transcript titles replace automatic message names but preserve manual and legacy custom names', () => {
  const {titleFor}=require('../public/organization');
  const history=[{role:'user',content:'Read this transcript',attachments:[{name:'2026-08-31_Weekly_UA_Sync-part-001-of-003.txt'}]}];
  assert.equal(titleFor({name:'Read this transcript'},history).name,'2026-08-31_Weekly_UA_Sync');
  assert.equal(titleFor({name:'My custom name',nameSource:'manual'},history).name,'My custom name');
  assert.equal(titleFor({name:'Existing named chat'},history).name,'Existing named chat');
});

test('folder parenting rejects cycles and repairs orphaned legacy folders', () => {
  const {canParent,cleanFolders,folderPath}=require('../public/organization');
  const folders=[{id:'series',name:'Weekly UA',parentId:null},{id:'call',name:'August 31',parentId:'series'}];
  assert.equal(canParent('series','call',folders),false);
  assert.equal(canParent('call','call',folders),false);
  assert.equal(folderPath('call',folders),'Weekly UA / August 31');
  assert.equal(cleanFolders([{id:'bad',name:'Orphan',parentId:'missing'}])[0].parentId,null);
});

test('explicit Crew merging preserves aliases, roles, notes, dated observations and target visibility', () => {
  const {mergeCrew}=require('../public/organization');
  const target={name:'Robert Smith',nickname:'Robby',role:'CRM Lead',context:'Target notes',hidden:true,observations:[{sessionId:'one',evidence:'First call'}]};
  const source={name:'Roby',nickname:'Robert',role:'CRM Analyst',context:'Source notes',observations:[{sessionId:'two',evidence:'Second call',meetingDates:[{date:'2026-08-31'}]}]};
  const result=mergeCrew(target,source);
  assert.equal(result.name,'Robert Smith');assert.equal(result.hidden,true);assert.equal(result.role,'CRM Lead');
  assert.match(result.nickname,/Roby/);assert.match(result.context,/Source notes/);assert.match(result.context,/CRM Analyst/);
  assert.equal(result.observations.length,2);assert.equal(result.observations[1].meetingDates[0].date,'2026-08-31');
  assert.equal(source.name,'Roby');assert.equal(target.observations.length,1);
});

test('scanned PDFs reach vision instead of pretending text extraction succeeded', async () => {
  const { requests, handler, context } = routeContext();
  vm.runInContext('extractFileText = async () => "";', context);
  let result;
  await handler({body:{message:'Read this chat'},files:[{originalname:'scanned.pdf',mimetype:'application/pdf',buffer:Buffer.from('pdf'),size:3}]}, {json(value){result=value;},status(){return this;}});
  assert.ok(requests.at(-1).messages.at(-1).content.some(part => part.type === 'file' && part.file.filename === 'scanned.pdf'));
  assert.ok(result.reflection);
});

test('follow-ups reuse all earlier source batches without storing duplicate image copies', async () => {
  const context = browserContext();
  vm.runInContext('chatHistory = [{role:"user",content:"Part 1",attachments:[{name:"first.png",type:"image/png",data:"data:image/png;base64,dGVzdA=="}]},{role:"user",content:"Part 2",attachments:[{name:"last.png",type:"image/png",data:"data:image/png;base64,dGVzdA=="}]}];', context);
  await vm.runInContext('sendWave({requestText:"Who am I and what is the last message?"})', context);
  assert.equal(context.sent.getAll('file').length, 2);
  assert.equal(vm.runInContext('chatHistory.filter(m => m.attachments?.length).length', context), 2);
});

test('email encoding is decoded while sender and reply metadata are preserved', async () => {
  const { context } = routeContext();
  context.emailFile = {originalname:'thread.eml',mimetype:'message/rfc822',buffer:Buffer.from('From: Sam <sam@example.com>\r\nTo: Ron <ron@example.com>\r\nSubject: Follow-up\r\nIn-Reply-To: <previous@example.com>\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\nI=E2=80=99ll reply tomorrow.')};
  const text = await vm.runInContext('extractFileText(emailFile)', context);
  assert.match(text, /sam@example.com/);
  assert.match(text, /In-Reply-To: <previous@example.com>/);
  assert.match(text, /I\u2019ll reply tomorrow/);
});

test('Mirror requests disable personal learning and give evidence-grounded simulation instructions', async () => {
  const {handler,requests}=routeContext();
  await handler({body:{message:'Let us begin',mood:'calm',mirror:JSON.stringify({mode:'pure',control:'talk',context:'Professional',evidence:'What problem does this solve?'}),learnFromMessage:'true'},files:[]},{json(){},status(){return this;}});
  const prompt=requests.at(-1).messages[0].content;
  assert.match(prompt,/MIRROR EXERCISE/);
  assert.match(prompt,/What problem does this solve/);
  assert.match(prompt,/cannot establish facts about the real user/);
  assert.doesNotMatch(prompt,/After the visible answer and any Next Waves, optionally append LAKE_PROFILE_JSON/);
});

test('Mirror state persists from user markers and ordinary chat excludes simulated history', async () => {
  const mirror=require('../public/mirror-mode');
  const state={mode:'lab',control:'talk',context:'Social',runId:'one'};
  assert.deepEqual(mirror.state([{role:'user',mirror:state},{role:'assistant',content:'roleplay'}]),state);
  assert.equal(mirror.command('Break the Mirror.'),'break');
  assert.equal(mirror.parse('{bad'),null);
  assert.equal(mirror.parse({mode:'unknown',control:'talk'}),null);
  const {handler,requests}=routeContext();
  await handler({body:{message:'Normal conversation',history:JSON.stringify([{role:'assistant',content:'invented behavior',mirror:state},{role:'user',content:'actual question'}])},files:[]},{json(){},status(){return this;}});
  assert.equal(requests.at(-1).messages.some(message=>message.content==='invented behavior'),false);
});
