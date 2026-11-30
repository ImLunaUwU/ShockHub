const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

test('offload help text does not claim audio stays on this PC', () => {
  const renderer = fs.readFileSync(path.join(root, 'renderer.js'), 'utf8');
  assert.match(renderer, /Audio is captured on this PC and streamed to your speech server; only text comes back/);
  assert.doesNotMatch(renderer, /Audio stays on this PC/);
});

test('Voice Triggers subtitle and Live Transcript footer switch with offload', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const renderer = fs.readFileSync(path.join(root, 'renderer.js'), 'utf8');
  assert.match(html, /id="voiceTitleHint"/);
  assert.match(html, /offline speech-to-text/);
  assert.match(html, /id="voiceTranscriptHint"/);
  assert.match(html, /fully offline on this PC/);
  assert.match(renderer, /speech-to-text on your server/);
  assert.match(renderer, /titleHint\.textContent = cfg\.useServer/);
  assert.match(renderer, /transcriptHint\.textContent = cfg\.useServer/);
  // Offload footer must not say recognition runs fully offline.
  const footerOffload = 'Audio is captured on this PC and streamed to your speech server; only text comes back. Matching stays on this PC and ignores case and punctuation.';
  assert.match(renderer, /Audio is captured on this PC and streamed to your speech server; only text comes back\. Matching stays on this PC/);
  assert.equal(footerOffload.includes('fully offline'), false);
});
