const { test } = require('node:test');
const assert = require('node:assert/strict');
const { create, mixFrame } = require('../stream-mixer');

test('mixFrame sums and clamps overlapping samples', () => {
  const a = new Float32Array([0.5, 0.8, -0.4]);
  const b = new Float32Array([0.5, 0.8, -0.4]); // same audio on two streams
  const mixed = mixFrame([a, b], 3);
  assert.equal(mixed.length, 3);
  assert.equal(mixed[0], 1);
  assert.equal(mixed[1], 1);
  assert.ok(Math.abs(mixed[2] + 0.8) < 1e-6);
});

test('mixFrame treats a missing or short stream as silence', () => {
  const a = new Float32Array([0.2, 0.3, 0.4]);
  const mixed = mixFrame([a, new Float32Array(0), new Float32Array([0.1])], 3);
  assert.equal(mixed.length, 3);
  assert.ok(Math.abs(mixed[0] - 0.3) < 1e-6);
  assert.ok(Math.abs(mixed[1] - 0.3) < 1e-6);
  assert.ok(Math.abs(mixed[2] - 0.4) < 1e-6);
});

test('mixer combines six streams into one session frame', () => {
  const frames = [];
  const mixer = create({ rate: 16000, frameMs: 100, onMixed: (s) => frames.push(s) });
  assert.equal(mixer.frameSize, 1600);
  const ids = ['win:12', 'win:123', 'win:1234', 'win:12345', 'win:123456', 'Medal.exe'];
  // 50 ms of audio per stream, same signal on the first two (Medal + VRChat overlap).
  const chunk = new Float32Array(800);
  for (let i = 0; i < chunk.length; i++) chunk[i] = 0.1;
  const quiet = new Float32Array(800);
  ids.forEach((id, i) => mixer.accept(id, i < 2 ? chunk : quiet));
  assert.equal(mixer.flush(), true);
  assert.equal(frames.length, 1);
  assert.equal(frames[0].length, 800);
  // Two active copies of 0.1 plus silence should mix to 0.2, not six recognizer inputs.
  for (let i = 0; i < 800; i++) assert.ok(Math.abs(frames[0][i] - 0.2) < 1e-6);
  mixer.stop();
});

test('mixer flushes full frames on a cadence and keeps leftovers', () => {
  const frames = [];
  const mixer = create({ rate: 16000, frameMs: 100, onMixed: (s) => frames.push(Float32Array.from(s)) });
  const first = new Float32Array(2000);
  first.fill(0.05);
  mixer.accept('win:12345', first);
  mixer.flush();
  assert.equal(frames.length, 1);
  assert.equal(frames[0].length, 1600);
  assert.equal(mixer.pending(), 400);
  mixer.flush();
  assert.equal(frames.length, 2);
  assert.equal(frames[1].length, 400);
  assert.equal(mixer.pending(), 0);
  mixer.stop();
});

test('mixer stop drops pending audio and ignores later input', () => {
  const frames = [];
  const mixer = create({ onMixed: (s) => frames.push(s) });
  mixer.accept('a', new Float32Array(16));
  mixer.stop();
  mixer.accept('a', new Float32Array(16));
  assert.equal(mixer.flush(), false);
  assert.equal(frames.length, 0);
});
