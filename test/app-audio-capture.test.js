const test = require('node:test');
const assert = require('node:assert');
const { makeWinConverter, makeS16MonoConverter, parseCsvLine } = require('../app-audio-capture');

test('windows converter: stereo 48k s16 -> mono 16k float, handles split chunks', () => {
  const conv = makeWinConverter();
  const buf = Buffer.alloc(4 * 6);
  for (let f = 0; f < 6; f++) { buf.writeInt16LE(16384, f * 4); buf.writeInt16LE(16384, f * 4 + 2); }
  const a = conv(buf.subarray(0, 7));
  const b = conv(buf.subarray(7));
  assert.strictEqual(a.length + b.length, 2);
  assert.ok(Math.abs(b[b.length - 1] - 0.5) < 1e-6);
});

test('s16 mono converter', () => {
  const conv = makeS16MonoConverter();
  const buf = Buffer.alloc(4); buf.writeInt16LE(-32768, 0); buf.writeInt16LE(0, 2);
  assert.deepStrictEqual(Array.from(conv(buf)), [-1, 0]);
});

test('tasklist csv parsing', () => {
  assert.deepStrictEqual(parseCsvLine('"VRChat.exe","1234","Console","1","500,000 K"'), ['VRChat.exe', '1234', 'Console', '1', '500,000 K']);
});
