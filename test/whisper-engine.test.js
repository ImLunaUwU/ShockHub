const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');
const load = Module._load;
Module._load = function (req, ...rest) { return req === 'electron' ? { app: { getPath: () => '/tmp' } } : load.call(this, req, ...rest); };
const { cleanText, toWav } = require('../whisper-engine');
Module._load = load;

test('strips non-speech annotations', () => {
  assert.strictEqual(cleanText(' [BLANK_AUDIO] '), '');
  assert.strictEqual(cleanText(' Good girl! (laughs) *music*\n'), 'Good girl!');
});

test('wav header', () => {
  const wav = toWav(new Float32Array([0, 1, -1]));
  assert.strictEqual(wav.toString('ascii', 0, 4), 'RIFF');
  assert.strictEqual(wav.readUInt32LE(24), 16000);
  assert.strictEqual(wav.readInt16LE(46), 32767);
  assert.strictEqual(wav.length, 44 + 6);
});
