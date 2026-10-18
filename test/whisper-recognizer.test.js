const test = require('node:test');
const assert = require('node:assert');
const WhisperRecognizer = require('../whisper-recognizer');

function tone(seconds, amp, rate = 16000) {
  const n = Math.round(seconds * rate);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * 300 * i) / rate);
  return out;
}

test('emits partials while speaking and a final after silence', async () => {
  const calls = [];
  const rec = new WhisperRecognizer(16000, {
    transcribe: async (audio, optional) => { calls.push({ len: audio.length, optional }); return { ok: true, text: optional ? 'good' : 'good girl' }; }
  });
  const partials = []; const finals = [];
  rec.on('partialresult', (m) => partials.push(m.result.partial));
  rec.on('result', (m) => finals.push(m.result.text));
  rec.acceptWaveformFloat(tone(0.5, 0), 16000);
  for (let i = 0; i < 25; i++) { rec.acceptWaveformFloat(tone(0.1, 0.3), 16000); await new Promise((r) => setImmediate(r)); }
  rec.acceptWaveformFloat(tone(1.0, 0), 16000);
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(partials.length >= 1, 'partial emitted');
  assert.deepStrictEqual(finals, ['good girl']);
  const final = calls.find((c) => !c.optional);
  assert.ok(final.len >= 16000 * 2.5 && final.len <= 16000 * 3.5, `final covers utterance (${final.len})`);
});

test('resamples 48k input to 16k', () => {
  const lens = [];
  const rec = new WhisperRecognizer(48000, { transcribe: async (a) => { lens.push(a.length); return { ok: true, text: '' }; } });
  rec.acceptWaveformFloat(tone(1.0, 0.3, 48000), 48000);
  rec.acceptWaveformFloat(tone(1.0, 0, 48000), 48000);
  assert.ok(lens.some((l) => Math.abs(l - 16000 * 1.3) < 16000 * 0.3), JSON.stringify(lens));
});

test('silence never triggers transcription', () => {
  let called = 0;
  const rec = new WhisperRecognizer(16000, { transcribe: async () => { called++; return { ok: true, text: '' }; } });
  rec.acceptWaveformFloat(tone(5, 0.001), 16000);
  assert.strictEqual(called, 0);
});
