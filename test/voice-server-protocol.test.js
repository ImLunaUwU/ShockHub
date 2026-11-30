const { test } = require('node:test');
const assert = require('node:assert/strict');
const protocol = require('../voice-server-protocol');

test('normalizes host:port, ws URLs and default path', () => {
  const a = protocol.normalizeServerUrl('ws://127.0.0.1:47832');
  assert.equal(a.ok, true);
  assert.equal(a.parsed.pathname, protocol.STREAM_PATH);
  const hostPort = protocol.normalizeServerUrl('192.168.1.10:47900');
  assert.equal(hostPort.ok, true);
  assert.equal(hostPort.parsed.hostname, '192.168.1.10');
  assert.equal(hostPort.parsed.port, '47900');
  assert.equal(hostPort.parsed.protocol, 'ws:');
  const bare = protocol.normalizeServerUrl('127.0.0.1');
  assert.equal(bare.ok, true);
  assert.equal(bare.parsed.port, '47832');
  const b = protocol.normalizeServerUrl('http://10.0.0.5:9000');
  assert.equal(b.ok, true);
  assert.equal(b.parsed.protocol, 'ws:');
  const c = protocol.normalizeServerUrl('https://voice.example/custom');
  assert.equal(c.ok, true);
  assert.equal(c.parsed.protocol, 'wss:');
  assert.equal(c.parsed.pathname, '/custom');
});

test('rejects empty or non-websocket URLs', () => {
  assert.equal(protocol.normalizeServerUrl('').ok, false);
  assert.equal(protocol.normalizeServerUrl('ftp://nope').ok, false);
});

test('encodes and decodes audio frames with a stream id', () => {
  const pcm = new Int16Array([0, 1, -2, 32767, -32768]);
  const buf = protocol.encodeAudio('vrchat', pcm);
  const decoded = protocol.decodeAudio(buf);
  assert.equal(decoded.streamId, 'vrchat');
  assert.deepEqual(Array.from(decoded.samples), Array.from(pcm));
});

test('float/int16 conversion round trips roughly', () => {
  const input = new Float32Array([0, 0.5, -0.5, 1, -1]);
  const back = protocol.int16ToFloat(protocol.floatToInt16(input));
  for (let i = 0; i < input.length; i++) {
    assert.ok(Math.abs(input[i] - back[i]) < 0.0001);
  }
});

test('loopback bind detection', () => {
  assert.equal(protocol.isLoopbackBind('127.0.0.1'), true);
  assert.equal(protocol.isLoopbackBind('localhost'), true);
  assert.equal(protocol.isLoopbackBind('0.0.0.0'), false);
  assert.equal(protocol.isLoopbackBind('10.0.0.2'), false);
});

test('splitTokens handles commas and spaces', () => {
  assert.deepEqual(protocol.splitTokens('a, b  c'), ['a', 'b', 'c']);
  assert.deepEqual(protocol.splitTokens(''), []);
});
