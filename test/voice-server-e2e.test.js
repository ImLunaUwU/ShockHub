const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { start } = require('../server/index');
const VoiceServerClient = require('../voice-server-client');
const { tokenAllowed } = require('../server/auth');
const matcher = require('../voice-matcher');

const ROOT = path.join(__dirname, '..');
const TOKEN = 'e2e-test-token-please';
const triggers = [
  { id: 'default-good-girl', phrase: 'good girl', enabled: true, matchMode: 'word', strictness: 'balanced', action: 'Vibrate' }
];

let running;
let port;
let wavPath;

function get(urlPath) {
  return new Promise((resolve, reject) => {
    http.get({ hostname: '127.0.0.1', port, path: urlPath, timeout: 4000 }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    }).on('error', reject);
  });
}

function hasModels() {
  const model = path.join(ROOT, 'models', 'ggml-base.en-q8_0.bin');
  const bin = process.platform === 'win32'
    ? path.join(ROOT, 'whisper', 'win32-x64', 'whisper-server.exe')
    : path.join(ROOT, 'whisper', 'linux-x64', 'whisper-server');
  return fs.existsSync(model) && fs.existsSync(bin);
}

function which(cmd) {
  const r = spawnSync('bash', ['-lc', `command -v ${cmd}`], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : '';
}

function generateSpeech() {
  wavPath = path.join(ROOT, 'out', 'e2e-good-girl.wav');
  fs.mkdirSync(path.dirname(wavPath), { recursive: true });
  const espeak = which('espeak-ng') || which('espeak');
  if (espeak) {
    const r = spawnSync(espeak, ['-v', 'en-us', '-s', '130', '-w', wavPath, 'Good girl.'], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error('espeak failed to synthesize test audio');
    return wavPath;
  }
  throw new Error('espeak-ng is not installed; needed for the live speech e2e test');
}

function readWavPcm16(file) {
  const buf = fs.readFileSync(file);
  const riff = buf.slice(0, 4).toString('ascii');
  if (riff !== 'RIFF') throw new Error('not a wav file');
  // Find the data chunk.
  let off = 12;
  while (off + 8 <= buf.length) {
    const id = buf.slice(off, off + 4).toString('ascii');
    const size = buf.readUInt32LE(off + 4);
    if (id === 'data') {
      const pcm = buf.slice(off + 8, off + 8 + size);
      const sampleRate = (() => {
        let o = 12;
        while (o + 8 <= buf.length) {
          const cid = buf.slice(o, o + 4).toString('ascii');
          const csize = buf.readUInt32LE(o + 4);
          if (cid === 'fmt ') return buf.readUInt32LE(o + 12);
          o += 8 + csize + (csize % 2);
        }
        return 16000;
      })();
      const channels = buf.readUInt16LE(22);
      const bits = buf.readUInt16LE(34);
      if (bits !== 16) throw new Error(`expected 16-bit wav, got ${bits}`);
      let samples = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2);
      if (channels === 2) {
        const mono = new Int16Array(samples.length / 2);
        for (let i = 0; i < mono.length; i++) mono[i] = samples[i * 2];
        samples = mono;
      }
      return { samples, sampleRate };
    }
    off += 8 + size + (size % 2);
  }
  throw new Error('wav data chunk not found');
}

function int16ToFloat(samples) {
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) out[i] = samples[i] / 32768;
  return out;
}

before(async () => {
  running = await start({
    port: 0,
    bind: '127.0.0.1',
    tokens: [TOKEN],
    engine: 'whisper',
    threads: 2,
    maxClients: 4,
    allowAnonymous: false,
    requireToken: false,
    loopback: true,
    model: '',
    root: ROOT
  });
  port = running.server.address().port;
});

after(async () => {
  if (running) running.stop();
});

test('health endpoint reports the engine', async () => {
  const res = await get('/health');
  assert.equal(res.status, 200);
  const body = JSON.parse(res.body);
  assert.equal(body.ok, true);
  assert.equal(body.engine, 'whisper');
  assert.equal(body.engines.whisper, true);
  assert.equal(body.service, 'shockhub-speech');
});

test('start() refuses a public bind without a token', async () => {
  const { start: startServer } = require('../server/index');
  assert.throws(
    () => startServer({
      port: 0, bind: '0.0.0.0', tokens: [], engine: 'whisper', threads: 2,
      maxClients: 2, allowAnonymous: false, requireToken: true, loopback: false, model: '', root: ROOT
    }),
    /token is required/i
  );
});

test('testConnection fails without a token and succeeds with one', async () => {
  const url = `ws://127.0.0.1:${port}`;
  const bad = await VoiceServerClient.testConnection({ url, token: '', timeoutMs: 4000 });
  assert.equal(bad.ok, false);
  const good = await VoiceServerClient.testConnection({ url, token: TOKEN, timeoutMs: 6000 });
  assert.equal(good.ok, true);
  assert.ok(good.latencyMs >= 0);
  assert.equal(good.engine, 'whisper');
});

test('streams synthesized speech and fires the good girl trigger', { timeout: 180000 }, async (t) => {
  if (!hasModels()) {
    t.skip('Whisper model or whisper-server binary is missing');
    return;
  }
  const wav = generateSpeech();
  const { samples, sampleRate } = readWavPcm16(wav);
  const audio = int16ToFloat(samples);

  const client = new VoiceServerClient({
    url: `ws://127.0.0.1:${port}`,
    token: TOKEN,
    engine: 'whisper',
    hints: ['good girl'],
    maxRetries: 0
  });
  const finals = [];
  const partials = [];
  client.on('result', (m) => { if (m?.result?.text) finals.push(m.result.text); });
  client.on('partialresult', (m) => { if (m?.result?.partial) partials.push(m.result.partial); });
  await client.start();

  const frame = 1600; // 100 ms at 16 kHz
  // Prepend and append a little silence so VAD can open and close an utterance.
  const silence = new Float32Array(sampleRate);
  const stream = new Float32Array(silence.length + audio.length + silence.length);
  stream.set(audio, silence.length);
  let offset = 0;
  while (offset < stream.length) {
    const chunk = stream.subarray(offset, offset + frame);
    client.acceptWaveformFloat(chunk, sampleRate);
    offset += frame;
    await new Promise((r) => setTimeout(r, 100));
  }
  // Give Whisper a moment to finalize after silence.
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline && finals.length === 0) {
    await new Promise((r) => setTimeout(r, 200));
  }
  client.remove();

  const heard = [...partials, ...finals].join(' ');
  assert.ok(finals.length || partials.length, `server produced no transcript (audio ${samples.length} samples at ${sampleRate} Hz)`);
  const matches = matcher.findMatches(heard, triggers, { strictness: 'loose' });
  const exactish = matcher.findMatches(finals.join(' ') || heard, triggers, { strictness: 'balanced' });
  assert.ok(
    matches.length || exactish.length,
    `expected "good girl" to match, transcripts were: finals=${JSON.stringify(finals)} partials=${JSON.stringify(partials)}`
  );
});

test('token helper still rejects a near-miss', () => {
  assert.equal(tokenAllowed('e2e-test-token-pleas', [TOKEN]), false);
});
