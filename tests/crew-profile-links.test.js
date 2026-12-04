const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeLink, normalizeLinks, mergeLinks, actionUrl } = require('../public/crew-profile-links');

test('Crew profiles preserve contact identifiers and open the intended external destination', () => {
  for (const [type, value, destination] of [
    ['phone', '+1 (416) 555-0123', 'tel:+14165550123'],
    ['sms', '416-555-0123', 'sms:4165550123'],
    ['imessage', '+14165550123', 'sms:+14165550123'],
    ['imessage', 'devin@example.com', ''],
    ['gmail', 'devin+work@EXAMPLE.COM', 'mailto:devin%2Bwork@example.com'],
    ['whatsapp', '+1 (416) 555-0123', 'https://wa.me/14165550123'],
    ['instagram', '@Devin.M', 'https://www.instagram.com/devin.m'],
    ['facebook', 'https://www.facebook.com/profile.php?id=723', 'https://www.facebook.com/profile.php?id=723'],
    ['linkedin', 'linkedin.com/in/devin-m/', 'https://linkedin.com/in/devin-m/'],
    ['slack', 'https://workplace.slack.com/team/U01DEVM', 'https://workplace.slack.com/team/U01DEVM'],
    ['slack', 'U01DEVM', ''],
    ['teams', 'devin@example.com', 'https://teams.microsoft.com/l/chat/0/0?users=devin%40example.com'],
    ['signal', 'devin.42', ''],
    ['signal', 'https://signal.me/#eu/example-link', 'https://signal.me/#eu/example-link'],
    ['telegram', '@Devin_M', 'https://t.me/devin_m'],
    ['discord', 'devin_m', ''],
    ['web', 'example.org/about', 'https://example.org/about'],
    ['other', 'A contact ID', '']
  ]) {
    const entry = normalizeLink({ type, value, label: 'Work' });
    assert.equal(entry?.label, 'Work', type);
    assert.deepEqual(normalizeLink(entry), entry, type);
    assert.equal(actionUrl(entry), destination, type);
  }
});

test('Crew profile links reject active URL schemes, disguised hosts and credential-bearing links', () => {
  for (const [type, value] of [
    ['web', 'javascript:alert(1)'], ['other', 'data:text/html,test'], ['web', 'https:example.com'],
    ['instagram', 'https://instagram.com.attacker.example/name'],
    ['slack', 'https://slack.com@attacker.example/team/U01'],
    ['other', 'https://member:password@example.com/'], ['web', 'https://example.com/?access_token=secret'],
    ['other', 'https://example.com/#id_token=secret'], ['phone', 'tel:+14165550123;anything=1'],
    ['sms', '+14165550123?body=extra'], ['gmail', 'devin@example.com\r\nBCC: extra@example.com']
  ]) {
    assert.equal(normalizeLink({ type, value }), null, type + ' ' + value);
    assert.equal(actionUrl({ type, value }), '');
  }
});

test('Crew profile merges keep multiple addresses and preserve existing labels', () => {
  const target = [
    { type: 'instagram', value: '@devin.m', label: 'Personal' },
    { type: 'slack', value: 'U01DEVM' }
  ];
  const source = [
    { type: 'instagram', value: 'https://instagram.com/devin.m/', label: 'Older personal link' },
    { type: 'instagram', value: 'https://instagram.com/devin.work', label: 'Work' },
    { type: 'slack', value: 'u01devm', label: 'Project' }
  ];
  const result = mergeLinks(target, source);
  assert.deepEqual(result.map(item => item.label), ['Personal', 'Project', 'Work']);
  assert.deepEqual(mergeLinks(result, source), result);
  assert.equal(normalizeLinks([null, { type: 'other', value: '' }]).length, 0);
});
