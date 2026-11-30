const { test } = require('node:test');
const assert = require('node:assert/strict');
const { create, normalize } = require('../voice-dedupe');

test('normalize folds case and punctuation', () => {
  assert.equal(normalize('Thank you.'), 'thank you');
  assert.equal(normalize('  Oh, you\'re fine.  '), 'oh you re fine');
});

test('identical finals in a short window are dropped', () => {
  const d = create({ transcriptWindowMs: 2000 });
  const t0 = 1_000_000;
  assert.equal(d.shouldEmitFinal('Thank you.', t0), true);
  assert.equal(d.shouldEmitFinal('thank you', t0 + 50), false);
  assert.equal(d.shouldEmitFinal('Thank you.', t0 + 1999), false);
  // A different utterance in between still keeps the first in the window.
  assert.equal(d.shouldEmitFinal("Oh, you're fine.", t0 + 80), true);
  assert.equal(d.shouldEmitFinal("Oh, you're fine.", t0 + 100), false);
  // After the window, the same sentence can be a new utterance.
  assert.equal(d.shouldEmitFinal('Thank you.', t0 + 2000), true);
});

test('a final is still emitted after a matching live partial', () => {
  const d = create();
  d.rememberPartial('It\'s true.');
  assert.equal(d.isRepeatPartial('it\'s true'), true);
  assert.equal(d.isRepeatPartial('It\'s true, really'), false);
  assert.equal(d.shouldEmitFinal('It\'s true.'), true);
});

test('repeat partials of the same text are ignored, growing ones are not', () => {
  const d = create();
  assert.equal(d.isRepeatPartial(''), true);
  assert.equal(d.isRepeatPartial('oh'), false);
  d.rememberPartial('oh');
  assert.equal(d.isRepeatPartial('oh'), true);
  assert.equal(d.isRepeatPartial('oh you'), false);
  d.rememberPartial('oh you');
  assert.equal(d.isRepeatPartial('oh you re fine'), false);
});

test('the same trigger cannot fire twice in the window', () => {
  const d = create({ fireWindowMs: 2000 });
  const t0 = 5_000_000;
  assert.equal(d.shouldFire('default-good-girl', t0), true);
  assert.equal(d.shouldFire('default-good-girl', t0 + 10), false);
  assert.equal(d.shouldFire('other', t0 + 10), true);
  assert.equal(d.shouldFire('default-good-girl', t0 + 2000), true);
});
