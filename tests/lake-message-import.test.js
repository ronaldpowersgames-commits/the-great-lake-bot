const assert = require('node:assert/strict');
const test = require('node:test');
const { parseFile, mergeFiles } = require('../public/lake-message-import');

const noon = 1764590400000;
const mojibake = value => Buffer.from(value, 'utf8').toString('latin1');
const parse = (data, fileName) => parseFile(JSON.stringify(data), fileName);
const message = (sender, content, timestamp = noon, details = {}) =>
  ({ sender_name: sender, timestamp_ms: timestamp, content, ...details });
const thread = (title, path, messages, participants = ['Jules', 'Casey']) =>
  ({ title, thread_path: path, participants: participants.map(name => ({ name })), messages });

test('reads a Messenger export in time order with names, provenance, media labels and reactions', () => {
  const fileName = 'your_facebook_activity/messages/inbox/trip_123/message_2.json';
  const { conversations, skippedRecords } = parse(thread(mojibake('Café plans 😄'), 'inbox/trip_123', [
    message('Casey', '', noon + 10, {
      photos: [{ uri: 'private/path/photo.jpg' }], share: { link: 'https://example.test/private' },
      reactions: [{ actor: mojibake('René'), reaction: '👍' }]
    }),
    message(mojibake('René'), mojibake('À bientôt 😄'), noon),
    { unrecognized_field: 'ignore' }
  ], [mojibake('René'), 'Casey']), fileName);
  assert.equal(skippedRecords, 1);
  assert.equal(conversations.length, 1);
  const [chat] = conversations;
  assert.equal(chat.source, 'facebook');
  assert.equal(chat.title, 'Café plans 😄');
  assert.deepEqual(chat.participants, ['René', 'Casey']);
  assert.deepEqual(chat.records.map(record => [record.sender, record.text, record.fileName, record.index]), [
    ['René', 'À bientôt 😄', fileName, 2], ['Casey', '[Photo]\n[Shared content]\n[Reactions] René 👍', fileName, 1]
  ]);
  assert.equal(chat.records[0].timestamp, new Date(noon).toISOString());
  assert.equal(new Set(chat.records.map(record => record.id)).size, 2);
  assert.ok(chat.records.every(record => !record.text.includes('private/path') && !record.text.includes('https://')));
});

test('joins overlapping numbered parts without losing repeated messages or separate chats', () => {
  const base = 'your_instagram_activity/messages/inbox/';
  const one = parse(thread('A chat', 'inbox/one', [message('Casey', 'yes'), message('Casey', 'yes')]), base + 'one/message_1.json');
  const two = parse(thread('A chat', 'inbox/one', [message('Casey', 'yes'), message('Jules', 'Friday?', noon - 1)]), base + 'one/message_2.json');
  const separate = parse(thread('A chat', 'inbox/two', [message('Casey', 'different chat')]), base + 'two/message_1.json');
  const { conversations } = mergeFiles([two, separate, one]);
  assert.equal(conversations.length, 2);
  assert.equal(conversations[0].source, 'instagram');
  assert.deepEqual(conversations[0].records.map(record => record.text), ['Friday?', 'yes', 'yes']);
  assert.equal(conversations[0].records[1].fileName, base + 'one/message_1.json');
  assert.equal(new Set(conversations[0].records.map(record => record.id)).size, 3);
  assert.equal(conversations[1].records[0].text, 'different chat');
  assert.notEqual(conversations[0].id, conversations[1].id);
});

test('keeps richer reaction metadata when overlapping parts have the same message', () => {
  const old = parse(thread('Project', 'inbox/plans', [message('Jules', 'Meet tomorrow')]), 'message_1.json');
  const newer = parse(thread('Project', 'inbox/plans', [message('Jules', 'Meet tomorrow', noon, {
    reactions: [{ actor: 'Casey', reaction: '🎉' }]
  })]), 'message_2.json');
  for (const files of [[old, newer], [newer, old]]) {
    const [chat] = mergeFiles(files).conversations;
    assert.deepEqual(chat.records.map(record => record.text), ['Meet tomorrow\n[Reactions] Casey 🎉']);
  }
});

test('uses distinct records for attachment-only messages with different references', () => {
  const media = uri => message('Jules', '', noon, { photos: [{ uri }] });
  const one = parse(thread('Chat', 'inbox/images', [media('photos/picture-1.jpg')]), 'message_1.json');
  const two = parse(thread('Chat', 'inbox/images', [media('photos/picture-2.jpg')]), 'message_2.json');
  const [chat] = mergeFiles([one, two]).conversations;
  assert.deepEqual(chat.records.map(record => record.text), ['[Photo]', '[Photo]']);
  assert.notEqual(chat.records[0].id, chat.records[1].id);
});

test('reads Messenger Secure Storage aliases and hides unsent or deleted data', () => {
  const [chat] = parse({ threadName: 'Family chat', participants: ['Jules', 'Casey'], messages: [
    { senderName: 'Jules', timestamp: noon, text: 'Καλημέρα 😃', type: 'text' },
    { senderName: 'Casey', timestamp: noon + 1, media: [{ uri: './media/image.png' }], type: 'media' },
    { senderName: 'Jules', timestamp: noon + 2, text: 'Do not expose this', type: 'text', isUnsent: true },
    message('Casey', 'Do not expose this either', noon + 3, { is_deleted: true })
  ] }, 'secure_export_inbox123.json').conversations;
  assert.equal(chat.title, 'Family chat');
  assert.equal(chat.source, 'facebook');
  assert.deepEqual(chat.records.map(record => record.text), [
    'Καλημέρα 😃', '[Media item]', '[Message unsent]', '[Message deleted]'
  ]);
  assert.equal(chat.records[0].timestamp, new Date(noon).toISOString());
});

test('reads conversation wrappers and generic named transcript rows without executing text', () => {
  const payload = { data: { conversations: [
    { name: 'Planning', transcript: [
      { author: { name: 'Jules' }, created_at: '2026-01-02T12:14:00Z', body: '<img src=x onerror=alert(1)>' },
      { role: 'assistant', text: 'Literal symbols © and Ã.' }
    ] },
    { name: 'Sales', messages: [{ sender: 'Casey', text: 'Deal review', timestamp: noon / 1000 }] }
  ] } };
  const { conversations } = parseFile('\uFEFF' + JSON.stringify(payload), 'transcripts.json');
  assert.deepEqual(conversations.map(chat => chat.title), ['Planning', 'Sales']);
  assert.deepEqual(conversations.map(chat => chat.source), ['json', 'json']);
  assert.equal(conversations[0].records[0].text, '<img src=x onerror=alert(1)>');
  assert.equal(conversations[0].records[1].text, 'Literal symbols © and Ã.');
  assert.equal(conversations[0].records[1].timestamp, null);
  assert.equal(conversations[1].records[0].timestamp, new Date(noon).toISOString());
});

test('rejects malformed JSON, unrelated account exports, and Lake backup objects', () => {
  assert.throws(() => parseFile('{"messages":[}', 'broken.json'), /invalid JSON/i);
  assert.throws(() => parse({ likes: [{ name: 'Jules' }], messages: [{ uri: 'photos/image.jpg' }] }), /No supported message export/);
  assert.throws(() => parse({ format_version: 'lake-full-backup/1', data: { conversations: [thread('Unexpected', '7', [
    message('Jules', 'Only a dummy')
  ])] } }), /Import a Lake package/);
});
