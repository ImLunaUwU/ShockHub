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

function rawDecode(buf) {
  // The pre-fix view: this is what crashed the panel when PCM started on an odd byte.
  const data = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const idLen = data[1];
  const pcm = data.subarray(2 + idLen);
  return new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2);
}

test('decodeAudio accepts odd-length stream ids without throwing', () => {
  const pcm = new Int16Array([0, 1, -2, 32767, -32768]);
  for (const id of ['a', 'Medal.exe', 'win:12345', 'win:54321']) {
    assert.equal((2 + Buffer.byteLength(id, 'utf8')) % 2, 1, id);
    const buf = protocol.encodeAudio(id, pcm);
    assert.equal(buf.byteOffset + 2 + id.length, buf.byteOffset + 2 + Buffer.byteLength(id, 'utf8'));
    assert.throws(() => rawDecode(buf), /multiple of 2|offset/i);
    const decoded = protocol.decodeAudio(buf);
    assert.ok(decoded, id);
    assert.equal(decoded.streamId, id);
    assert.deepEqual(Array.from(decoded.samples), Array.from(pcm));
  }
});

test('decodeAudio copies when the frame sits at an odd byteOffset', () => {
  const pcm = new Int16Array([9, -8, 7, -6]);
  const frame = protocol.encodeAudio('vrchat', pcm); // even id, PCM at even offset in a fresh buffer
  assert.doesNotThrow(() => rawDecode(frame));
  const wrap = new Uint8Array(frame.length + 3);
  wrap.set(frame, 1); // odd offset in the parent buffer
  const sliced = wrap.subarray(1, 1 + frame.length);
  assert.equal(sliced.byteOffset % 2, 1);
  assert.throws(() => rawDecode(sliced), /multiple of 2|offset/i);
  const decoded = protocol.decodeAudio(sliced);
  assert.equal(decoded.streamId, 'vrchat');
  assert.deepEqual(Array.from(decoded.samples), Array.from(pcm));

  const fromNode = Buffer.alloc(frame.length + 5);
  Buffer.from(frame).copy(fromNode, 1);
  const oddBuf = fromNode.subarray(1, 1 + frame.length);
  assert.equal(oddBuf.byteOffset % 2, 1);
  const again = protocol.decodeAudio(oddBuf);
  assert.deepEqual(Array.from(again.samples), Array.from(pcm));
});

test('decodeAudio keeps the even prefix when the PCM length is odd', () => {
  const pcm = new Int16Array([1, 2, 3]);
  const frame = protocol.encodeAudio('win:12345', pcm);
  const odd = new Uint8Array(frame.length + 1);
  odd.set(frame);
  odd[odd.length - 1] = 0x7f;
  const decoded = protocol.decodeAudio(odd);
  assert.ok(decoded);
  assert.equal(decoded.streamId, 'win:12345');
  assert.deepEqual(Array.from(decoded.samples), Array.from(pcm));
  assert.equal(protocol.decodeAudio(protocol.encodeAudio('x', new Int16Array(0))).samples.length, 0);
});

test('decodeAudio rejects invalid frames', () => {
  assert.equal(protocol.decodeAudio(new Uint8Array([1])), null);
  assert.equal(protocol.decodeAudio(new Uint8Array([2, 1, 65, 0, 0])), null);
  assert.equal(protocol.decodeAudio(new Uint8Array([1, 10, 65])), null);
  assert.equal(protocol.decodeAudio(null), null);
  assert.equal(protocol.decodeAudio(new Uint8Array(0)), null);
});

test('encode and decode six concurrent app streams with mixed id lengths', () => {
  const ids = ['win:12', 'win:123', 'win:1234', 'win:12345', 'win:123456', 'Medal.exe'];
  const lengths = ids.map((id) => 2 + Buffer.byteLength(id, 'utf8'));
  assert.ok(lengths.some((n) => n % 2 === 1));
  assert.ok(lengths.some((n) => n % 2 === 0));
  ids.forEach((id, i) => {
    const pcm = new Int16Array([i, -i, 1000 + i, -32768, 32767]);
    const decoded = protocol.decodeAudio(protocol.encodeAudio(id, pcm));
    assert.equal(decoded.streamId, id);
    assert.deepEqual(Array.from(decoded.samples), Array.from(pcm));
  });
});
