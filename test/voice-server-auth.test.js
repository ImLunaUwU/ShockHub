const { test } = require('node:test');
const assert = require('node:assert/strict');
const { tokenAllowed, tokenFromRequest } = require('../server/auth');
const { parseArgs } = require('../server/config');

test('tokenAllowed: no tokens means anyone can connect', () => {
  assert.equal(tokenAllowed('', []), true);
  assert.equal(tokenAllowed('whatever', []), true);
});

test('tokenAllowed: required token must match exactly', () => {
  assert.equal(tokenAllowed('secret', ['secret']), true);
  assert.equal(tokenAllowed('secret', ['other', 'secret']), true);
  assert.equal(tokenAllowed('Secret', ['secret']), false);
  assert.equal(tokenAllowed('', ['secret']), false);
  assert.equal(tokenAllowed('sec', ['secret']), false);
});

test('tokenFromRequest reads bearer, query, then hello token', () => {
  assert.equal(tokenFromRequest({ headers: { authorization: 'Bearer abc' }, url: '/' }), 'abc');
  assert.equal(tokenFromRequest({ headers: { host: 'x' }, url: '/v1/stream?token=fromquery' }), 'fromquery');
  assert.equal(tokenFromRequest({ headers: { host: 'x' }, url: '/v1/stream' }, 'fromhello'), 'fromhello');
});

test('parseArgs requires a token off localhost unless allow-anonymous', () => {
  const local = parseArgs(['--bind', '127.0.0.1']);
  assert.equal(local.requireToken, false);
  const remote = parseArgs(['--bind', '0.0.0.0']);
  assert.equal(remote.requireToken, true);
  const allowed = parseArgs(['--bind', '0.0.0.0', '--allow-anonymous']);
  assert.equal(allowed.requireToken, false);
  const env = parseArgs(['--bind', '0.0.0.0'], { SHOCKHUB_TOKEN: 'aaaa' });
  assert.equal(env.requireToken, true);
  assert.deepEqual(env.tokens, ['aaaa']);
});

test('parseArgs reads flags and defaults the engine', () => {
  const cfg = parseArgs(['--port', '5001', '--engine', 'VOSK', '--max-clients', '3']);
  assert.equal(cfg.port, 5001);
  assert.equal(cfg.engine, 'vosk');
  assert.equal(cfg.maxClients, 3);
});
