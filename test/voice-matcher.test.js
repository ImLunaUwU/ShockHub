const test = require('node:test');
const assert = require('node:assert');
const { normalizeText, matchesPhrase, findMatches } = require('../voice-matcher');

test('normalizes case and punctuation', () => {
  assert.strictEqual(normalizeText('  Good, GIRL!!  '), 'good girl');
  assert.strictEqual(normalizeText("Don't"), 'dont');
});

test('whole-word matching', () => {
  assert.ok(matchesPhrase('you are such a good girl', 'Good girl!'));
  assert.ok(!matchesPhrase('goodgirl', 'good girl'));
  assert.ok(!matchesPhrase('the bad cat', 'bad c'));
});

test('contains matching', () => {
  assert.ok(matchesPhrase('scattering', 'cat', 'contains'));
  assert.ok(!matchesPhrase('scattering', 'cat', 'word'));
});

test('findMatches skips disabled and empty', () => {
  const triggers = [
    { id: 'a', phrase: 'good girl', enabled: true },
    { id: 'b', phrase: 'good girl', enabled: false },
    { id: 'c', phrase: '', enabled: true }
  ];
  assert.deepStrictEqual(findMatches('Good girl.', triggers).map((t) => t.id), ['a']);
});
