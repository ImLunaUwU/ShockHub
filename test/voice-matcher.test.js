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

test('fuzzy strictness levels', () => {
  const { matchesPhrase } = require('../voice-matcher');
  assert.ok(matchesPhrase('such a good gurl', 'good girl', 'word', 'strict'));
  assert.ok(!matchesPhrase('could girl', 'good girl', 'word', 'strict'));
  assert.ok(matchesPhrase('could girl', 'good girl', 'word', 'balanced'));
  assert.ok(!matchesPhrase('good guy', 'good girl', 'word', 'balanced'));
  assert.ok(!matchesPhrase('google', 'good girl', 'word', 'loose'));
  assert.ok(!matchesPhrase('could girl', 'good girl', 'word', 'exact'));
  assert.ok(!matchesPhrase('cat', 'bat', 'word', 'loose'), 'short phrases stay exact');
});

test('per-phrase strictness overrides global', () => {
  const { findMatches } = require('../voice-matcher');
  const triggers = [
    { id: 'a', phrase: 'good girl', strictness: 'exact' },
    { id: 'b', phrase: 'good girl' },
    { id: 'c', phrase: 'good girl', strictness: 'loose' }
  ];
  assert.deepStrictEqual(findMatches('could girl', triggers, { strictness: 'balanced' }).map((t) => t.id), ['b', 'c']);
  assert.deepStrictEqual(findMatches('could girl', triggers, { strictness: 'strict' }).map((t) => t.id), ['c']);
});
