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
  assert.throws(() => VoiceServerClient.connectUrl('nope', ''), /valid URL|ws:\/\/ or wss:\/\//);
});

test('client starts disconnected and remove() is safe twice', () => {
  const c = new VoiceServerClient({ url: 'ws://127.0.0.1:9', maxRetries: 0 });
  assert.equal(c.ready, false);
  c.remove();
  c.remove();
});
