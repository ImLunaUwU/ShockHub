const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

test('pterodactyl egg is valid export-shaped JSON', () => {
  const raw = fs.readFileSync(path.join(__dirname, '..', 'server', 'pterodactyl-egg.json'), 'utf8');
  const egg = JSON.parse(raw);
  assert.equal(egg.meta.version, 'PTDL_v2');
  assert.equal(typeof egg.name, 'string');
  assert.ok(egg.author.includes('@'));
  assert.ok(egg.startup.includes('{{SERVER_PORT}}'));
  assert.ok(egg.startup.includes('{{SHOCKHUB_TOKEN}}'));
  assert.ok(egg.startup.includes('--bind 0.0.0.0'));
  assert.ok(egg.docker_images['Node.js 22']);
  assert.equal(egg.scripts.installation.container, 'node:20-bookworm');
  const script = egg.scripts.installation.script;
  assert.match(script, /ggml-base\.en-q8_0\.bin/);
  assert.match(script, /vosk-model-small-en-us-0\.15/);
  assert.match(script, /whisper\/linux-x64\/whisper-server/);
  assert.doesNotMatch(script, /fetch-model/);
  const names = egg.variables.map((v) => v.env_variable);
  for (const need of ['SHOCKHUB_TOKEN', 'SHOCKHUB_ENGINE', 'SHOCKHUB_THREADS', 'SHOCKHUB_MAX_CLIENTS', 'DOWNLOAD_URL']) {
    assert.ok(names.includes(need), `missing variable ${need}`);
  }
  for (const v of egg.variables) {
    assert.equal(typeof v.name, 'string');
    assert.equal(typeof v.rules, 'string');
    assert.equal(typeof v.env_variable, 'string');
    assert.equal(typeof v.user_viewable, 'boolean');
    assert.equal(typeof v.user_editable, 'boolean');
  }
  const token = egg.variables.find((v) => v.env_variable === 'SHOCKHUB_TOKEN');
  assert.match(token.rules, /required/);
  const cfg = JSON.parse(egg.config.startup);
  assert.equal(typeof cfg.done, 'string');
});
