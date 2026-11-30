const { test } = require('node:test');
const assert = require('node:assert/strict');
const VoiceServerClient = require('../voice-server-client');

test('connectUrl adds the default path and token query', () => {
  const url = VoiceServerClient.connectUrl('ws://127.0.0.1:47832', 's3cret');
  const parsed = new URL(url);
  assert.equal(parsed.pathname, '/v1/stream');
  assert.equal(parsed.searchParams.get('token'), 's3cret');
});

test('connectUrl rejects a bad URL', () => {
  assert.throws(() => VoiceServerClient.connectUrl('', ''), /address/);
  assert.throws(() => VoiceServerClient.connectUrl('ftp://nope', ''), /host:port|ws:\/\/ \/ wss:\/\//);
});

test('client starts disconnected and remove() is safe twice', () => {
  const c = new VoiceServerClient({ url: 'ws://127.0.0.1:9', maxRetries: 0 });
  assert.equal(c.ready, false);
  c.remove();
  c.remove();
});

test('connectUrl accepts a bare host:port', () => {
  const url = VoiceServerClient.connectUrl('192.168.1.10:47900', '');
  const parsed = new URL(url);
  assert.equal(parsed.protocol, 'ws:');
  assert.equal(parsed.hostname, '192.168.1.10');
  assert.equal(parsed.port, '47900');
  assert.equal(parsed.pathname, '/v1/stream');
});

test('connectUrl trims pasted tokens', () => {
  const url = VoiceServerClient.connectUrl('192.168.1.102:47832', '  s3cret\r\n');
  const parsed = new URL(url);
  assert.equal(parsed.searchParams.get('token'), 's3cret');
  assert.equal(parsed.pathname, '/v1/stream');
});

test('openTimeoutMessage distinguishes handshake vs ready wait', () => {
  assert.match(VoiceServerClient.openTimeoutMessage(false), /opening a WebSocket|blocked/i);
  assert.match(VoiceServerClient.openTimeoutMessage(true), /become ready|loading/i);
  assert.doesNotMatch(VoiceServerClient.openTimeoutMessage(false), /Timed out waiting for the speech server$/);
});

test('closeReason names auth and capacity failures', () => {
  assert.match(VoiceServerClient.closeReason({ code: 4001 }), /auth/i);
  assert.match(VoiceServerClient.closeReason({ code: 4003 }), /full/i);
  assert.match(VoiceServerClient.closeReason({ code: 4002, reason: 'nope' }), /nope/);
});
