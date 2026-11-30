const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

test('pack-server includes models and whisper binaries', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'pack-server.js'), 'utf8');
  assert.match(src, /models\/ggml-base\.en-q8_0\.bin/);
  assert.match(src, /vosk-model-small-en-us-0\.15\.tar\.gz/);
  assert.match(src, /whisper\/linux-x64\/whisper-server/);
  assert.match(src, /whisper\/win32-x64\/whisper-server\.exe/);
  assert.match(src, /copyTree/);
});
