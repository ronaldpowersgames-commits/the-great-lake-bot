const test = require('node:test');
const assert = require('node:assert/strict');
const memory = require('../public/memory-anchors');
const relationships = require('../public/crew-relationships');
const { isCrewPicture, mergeCrew } = require('../public/organization');
const { encrypt, decrypt } = require('../public/full-backup');

function fixture(data = {}) {
  const values = new Map(Object.entries(data));
  const storage = {
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) { values.set(key, value); }
  };
  return { storage, open: () => memory.create(storage, name => 'test:' + name) };
}

const note = { key: 'meetings', value: 'I prepare an agenda.', evidence: 'I prepare an agenda.', classification: 'user reported' };
const person = { name: 'Sam Park', nickname: 'Skipper', relationship: 'Teammate', observations: [{ evidence: 'Sam joined our project.' }] };
const localPhoto = 'data:image/jpeg;base64,/9j/2Q==';

test('Crew groups preserve names, overlap, and resolve with whole-word matching', () => {
  const records = [
    { id:'me', name:'Captain', groups:['Harbor Team'], isSelf:true },
    { id:'a', name:'Arden', groups:['Harbor Team','Neighbors'] },
    { id:'b', name:'Casey', groups:['Ｈａｒｂｏｒ team','Pickleball'] },
    { id:'c', name:'Sasha', groups:['Neighbors','A'] }
  ];
  assert.deepEqual(relationships.normalizeGroups(['  Harbor Team  ', 'harbor   team', 'Neighbors']),
    ['Harbor Team','Neighbors']);
  assert.deepEqual(relationships.listGroups(records), ['A','Harbor Team','Neighbors','Pickleball']);
  assert.deepEqual(relationships.groupMembers(records, 'harbor team').map(member => member.id), ['me','a','b']);
  assert.deepEqual(memory.relevantCrew(records, 'What does the Harbor Team need from Sasha?').map(member => member.id),
    ['c','a','b']);
  assert.deepEqual(memory.relevantCrew(records, 'Would a Harbor teamwork workshop help?'), []);
});

test('Crew relationships can be read, edited, and removed from either card', () => {
  const a = {id:'tipony',name:'Tipony'};
  const b = {id:'devin',name:'Devin'};
  const c = {id:'tor',name:'Tor',relationships:[{memberId:'devin',label:'Brother'}]};
  const aSide = [
    { memberId:'devin', label:'Brother', reverseLabel:'Sibling' },
    { memberId:'devin', label:'Teammate', reverseLabel:'Teammate' }
  ];
  const initial = relationships.applyChanges([a,b,c], a.id, aSide);
  assert.deepEqual(relationships.forMember(initial[0],initial), aSide);
  assert.deepEqual(relationships.forMember(initial[1],initial), [
    { memberId:'tipony',label:'Sibling',reverseLabel:'Brother' },
    { memberId:'tipony',label:'Teammate',reverseLabel:'Teammate' },
    { memberId:'tor',label:'Related',reverseLabel:'Brother' }
  ]);
  assert.equal(relationships.applyChanges(initial, a.id, aSide), initial);
  const edited = relationships.applyChanges(initial, b.id, [
    { memberId:'tipony',label:'Sister',reverseLabel:'Brother' },
    { memberId:'tor',label:'Related',reverseLabel:'Brother' }
  ]);
  assert.deepEqual(relationships.forMember(edited[0], edited), [{memberId:'devin',label:'Brother',reverseLabel:'Sister'}]);
  assert.equal(edited[2], initial[2]);
  const removed = relationships.applyChanges(edited, a.id, []);
  assert.deepEqual(relationships.forMember(removed[0], removed), []);
  assert.deepEqual(relationships.forMember(removed[1], removed), [{memberId:'tor',label:'Related',reverseLabel:'Brother'}]);
});

test('Crew saves and backup reconciliation redirect identity links and remove deleted people', () => {
  const target = { id:'desktop', name:'Sam Park', groups:['Friends'],
    profileLinks:[{type:'linkedin',value:'sampark',label:'Work'}] };
  const duplicate = { id:'phone', name:'Sam Park', groups:['friends','Team'],
    profileLinks:[{type:'linkedin',value:'https://www.linkedin.com/in/sampark',label:''},{type:'email',value:'sam@example.test'}],
    relationships:[{memberId:'other',label:'Teammate',reverseLabel:'Teammate'}] };
  const other = { id:'other', name:'Casey', relationships:[
    {memberId:'phone',label:'Teammate',reverseLabel:'Teammate'},
    {memberId:'phone',label:'Friend',reverseLabel:'Friend'}
  ] };
  const envelope = records => ({version:1,records,savedAt:'',deleted:[]});
  const current = envelope([target,duplicate,other]);
  const saved = memory.crewUpdate(current, [mergeCrew(target,duplicate),other]);
  for (const merged of [
    saved,
    memory.merge('crew',current,{
      ...envelope([{...target,revisions:[duplicate]}]),
      reconciliations:[{keep:target.id,remove:duplicate.id}]
    })
  ]) {
    const [mergedSam, mergedOther] = merged.records;
    assert.deepEqual(mergedSam.groups, ['Friends','Team']);
    assert.deepEqual(mergedSam.profileLinks, [
      {type:'linkedin',value:'sampark',label:'Work'}, {type:'email',value:'sam@example.test',label:''}
    ]);
    assert.deepEqual(relationships.forMember(mergedSam, merged.records), [
      {memberId:'other',label:'Teammate',reverseLabel:'Teammate'},
      {memberId:'other',label:'Friend',reverseLabel:'Friend'}
    ]);
    assert.equal(JSON.stringify(mergedOther.relationships).includes('\"phone\"'), false);
    assert(merged.deleted.includes('phone'));
  }
  const deleted = memory.crewUpdate(saved, [saved.records[0]]);
  assert.deepEqual(relationships.forMember(deleted.records[0], deleted.records), []);
  assert.deepEqual(deleted.records[0].relationships, []);
  const reopened = memory.merge('crew', deleted, current);
  assert.equal(reopened.records.length, 1);
  assert(reopened.deleted.includes('other'));
});

test('unified Crew restore consolidates evidenced IDs while keeping local edits and other same-name people', () => {
  const importedPhoto = 'data:image/jpeg;base64,/9j/4AAQ';
  const target = { id:'desktop', name:'Alex Lee', context:'A newer desktop note.', isSelf:true, picture:localPhoto };
  const duplicate = { id:'phone', name:'Alex Lee', context:'A phone note.', isSelf:true, observations:[{ evidence:'From the phone.' }],
    picture:importedPhoto, emoji:'🌊' };
  const unrelated = { id:'unrelated', name:'Alex Lee', relationship:'A different person.' };
  const envelope = records => ({ version:1, records, savedAt:'', deleted:[] });
  const backup = { ...envelope([{...target, context:'Old desktop note.', revisions:[duplicate]}]),
    reconciliations:[{keep:'desktop',remove:'phone'},{keep:'desktop',remove:'unrelated'}] };
  const merged = memory.merge('crew',envelope([target,duplicate,unrelated]),backup);
  assert.deepEqual(merged.records.map(record=>record.id),['desktop','unrelated']);
  assert.equal(merged.records[0].context,'A newer desktop note.\n\nA phone note.');
  assert.deepEqual(merged.records[0].observations,duplicate.observations);
  assert.equal(merged.records[0].picture,localPhoto);
  assert.equal(merged.records[0].emoji,'');
  assert(merged.records[0].revisions.some(record=>record.id==='phone' && record.picture===importedPhoto));
  assert.deepEqual(memory.merge('crew',{...envelope(merged.records),deleted:merged.deleted},backup),merged);

  const local = { id:target.id, name:target.name };
  const adopted = memory.merge('crew',envelope([local,duplicate]),backup);
  assert.equal(adopted.records[0].picture,importedPhoto);
  assert.equal(adopted.records[0].emoji,duplicate.emoji);
  const selected = memory.merge('crew',envelope([{...local,emoji:'🧭'},duplicate]),backup);
  assert.equal(selected.records[0].emoji,'🧭');
  assert.equal(selected.records[0].picture,undefined);
  assert.equal(mergeCrew(local,{...duplicate,emoji:''}).picture,importedPhoto);
  assert.equal(mergeCrew({...local,emoji:'🧭'},duplicate).picture,undefined);
  assert.equal(isCrewPicture(localPhoto),true);
  assert.equal(isCrewPicture('data:image/png;base64,/9j/2Q=='),false);
  assert.equal(isCrewPicture('data:image/jpeg;base64,/9j/2Q='),false);
  assert.equal(isCrewPicture('data:image/jpeg;base64,/9j/=Q=='),false);
  assert.equal(isCrewPicture('data:image/jpeg;base64,'+'AAAA'.repeat(25600)),false);

  const placeholder = { id:'stub', name:'Alex Lee', isSelf:true };
  const restored = memory.merge('crew',envelope([placeholder]),backup);
  assert.deepEqual(restored.records.map(record=>record.id),['desktop']);
  assert(restored.deleted.includes('stub'));
});
const source = { sessionId: 'tide_123', recordedAt: '2026-11-12T16:00:00.000Z' };

test('both legacy memories migrate without overwriting their original data and survive independent reopens', () => {
  const legacyCrew = JSON.stringify([person]);
  const legacyCaptain = JSON.stringify([note]);
  const { storage, open } = fixture({ 'test:crew': legacyCrew, 'test:learnedProfile': legacyCaptain });
  const original = open();
  const crew = original.read('crew');
  assert.equal(crew.status, 'legacy');
  assert.equal(original.read('captain').status, 'legacy');
  original.update('crew', current => memory.crewUpdate(current, crew.records));
  original.update('captain', current => memory.captainUpdate(current, [note], source, true));
  const reopened = open();
  assert.equal(reopened.read('captain').records[0].source.sessionId, source.sessionId);
  assert.equal(reopened.read('captain').records[0].classification, 'user reported');
  for (const query of ['How is Sam Park?', 'Ask Skipper']) {
    assert.equal(memory.relevantCrew(reopened.read('crew').records, query)[0].relationship, 'Teammate');
  }
  assert.equal(storage.getItem('test:crew'), legacyCrew);
  assert.equal(storage.getItem('test:learnedProfile'), legacyCaptain);
});

test('independent stores preserve the other anchor on retrieval failure and refuse destructive writes', () => {
  for (const broken of ['crew', 'captain']) {
    const healthy = broken === 'crew' ? 'captain' : 'crew';
    const { storage, open } = fixture({ 'test:crew': JSON.stringify([person]), 'test:learnedProfile': JSON.stringify([note]) });
    storage.setItem('test:' + broken + 'MemoryV1', '{broken');
    assert.equal(open().read(broken).status, 'unavailable');
    assert.equal(open().read(healthy).records.length, 1);
    assert.throws(() => open().update(broken, () => ({ records: [], deleted: [] })), /unavailable/);
    assert.equal(storage.getItem('test:' + broken + 'MemoryV1'), '{broken');
  }
});

test('conflicting evidence is retained separately until reviewed and deletion survives stale imports', () => {
  const { open } = fixture();
  const original = open();
  original.update('captain', current => memory.captainUpdate(current, [note], source));
  const backup = original.read('captain');
  const later = { ...note, value: 'I plan only when the group needs it.', evidence: 'I plan only when the group needs it.' };
  original.update('captain', current => memory.captainUpdate(current, [later], { sessionId: 'later' }));
  let record = open().read('captain').records[0];
  assert.equal(record.value, note.value);
  assert.equal(record.pending.value, later.value);
  assert.equal(record.pending.source.sessionId, 'later');
  original.update('captain', current => memory.captainUpdate(current, [later], { sessionId: 'later' }, true));
  record = open().read('captain').records[0];
  assert.equal(record.value, later.value);
  assert.equal(record.revisions[0].value, note.value);
  original.update('captain', () => ({ records: [], deleted: [note.key] }));
  original.update('captain', current => memory.merge('captain', current, backup));
  original.update('captain', current => memory.captainUpdate(current, [note], source));
  assert.deepEqual(open().read('captain').records, []);
});

test('encrypted memory export and restore retain provenance, identities and separate same-name people', async () => {
  const original = fixture().open();
  original.update('captain', current => memory.captainUpdate(current, [note], source));
  original.update('crew', current => memory.crewUpdate(current, [
    { ...person, id:'t1', picture: localPhoto, groups:['Project crew'],
      profileLinks:[{type:'linkedin',value:'sampark',label:'Work'}],
      relationships:[{memberId:'t2',label:'Neighbor',reverseLabel:'Neighbor'}] },
    { ...person, id:'t2', relationship:'Neighbor' }
  ]));
  const anchors = Object.fromEntries(['captain', 'crew'].map(kind => [kind, original.read(kind)]));
  const backup = await encrypt({ format_version: 'lake-memory/1', anchors }, 'local-test-password');
  const restored = await decrypt(backup, 'local-test-password');
  const fresh = fixture().open();
  for (const kind of ['captain', 'crew']) {
    fresh.update(kind, current => memory.merge(kind, current, restored.anchors[kind]));
    fresh.update(kind, current => memory.merge(kind, current, restored.anchors[kind]));
    assert.deepEqual(fresh.read(kind).records, anchors[kind].records);
  }
  const [first, second] = fresh.read('crew').records;
  fresh.update('crew', current => memory.crewUpdate(current, [{ ...first, relationship: 'Former teammate' }]));
  fresh.update('crew', current => memory.merge('crew', current, restored.anchors.crew));
  assert.equal(fresh.read('crew').records.length, 1);
  assert.equal(fresh.read('crew').records[0].revisions[0].relationship, 'Teammate');
  assert.ok(fresh.read('crew').deleted.includes(second.id));
});
