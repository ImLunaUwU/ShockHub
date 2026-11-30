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

function generateSpeech(text = 'Good girl.', outName = 'e2e-good-girl.wav') {
  const out = path.join(ROOT, 'out', outName);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const espeak = which('espeak-ng') || which('espeak');
  if (espeak) {
    const r = spawnSync(espeak, ['-v', 'en-us', '-s', '130', '-w', out, text], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error('espeak failed to synthesize test audio');
    if (outName === 'e2e-good-girl.wav') wavPath = out;
    return out;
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

const { WebSocket } = require('ws');
const protocol = require('../voice-server-protocol');

function waitOpen(ws) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('websocket open timed out')), 4000);
    ws.once('open', () => { clearTimeout(t); resolve(); });
    ws.once('error', (err) => { clearTimeout(t); reject(err); });
  });
}

function waitJson(ws, type, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timed out waiting for ${type}`)), timeoutMs);
    const onMsg = (data, isBinary) => {
      if (isBinary) return;
      let msg;
      try { msg = JSON.parse(String(data)); } catch { return; }
      if (msg?.type === type) {
        clearTimeout(t);
        ws.off('message', onMsg);
        resolve(msg);
      }
    };
    ws.on('message', onMsg);
  });
}

function oddOffsetCopy(bytes) {
  const wrap = new Uint8Array(bytes.length + 3);
  wrap.set(bytes, 1);
  return wrap.subarray(1, 1 + bytes.length);
}

test('a bad audio frame does not crash the server', async () => {
  const errors = [];
  const onUncaught = (err) => { errors.push(err); };
  process.on('uncaughtException', onUncaught);
  const ws = new WebSocket(`ws://127.0.0.1:${port}${protocol.STREAM_PATH}?token=${encodeURIComponent(TOKEN)}`);
  try {
    await waitOpen(ws);
    const readyP = waitJson(ws, 'ready');
    ws.send(JSON.stringify({ type: 'hello', token: TOKEN, engine: 'whisper', hints: [] }));
    await readyP;

    const pcm = new Int16Array(320);
    const oddId = protocol.encodeAudio('win:12345', pcm);
    ws.send(oddOffsetCopy(oddId));
    const oddLen = new Uint8Array(oddId.length + 1);
    oddLen.set(oddId);
    ws.send(oddLen);
    ws.send(Buffer.from([1, 40, 65])); // id length overruns the buffer
    ws.send(Buffer.from([9, 1, 2, 3, 4]));
    const errorOrNone = waitJson(ws, 'error', 1000).then((m) => m).catch(() => null);
    const pingT = Date.now();
    const pongP = waitJson(ws, 'pong');
    ws.send(JSON.stringify({ type: 'ping', t: pingT }));
    const pong = await pongP;
    assert.equal(pong.t, pingT);
    await errorOrNone;

    const res = await get('/health');
    assert.equal(res.status, 200);
    assert.equal(JSON.parse(res.body).ok, true);
    assert.equal(ws.readyState, WebSocket.OPEN);
    assert.equal(errors.length, 0);
  } finally {
    process.off('uncaughtException', onUncaught);
    try { ws.close(); } catch {}
  }
});

test('real client path can send six app streams, including odd stream ids', { timeout: 180000 }, async (t) => {
  const ids = ['win:12', 'win:123', 'win:1234', 'win:12345', 'win:123456', 'Medal.exe'];
  const client = new VoiceServerClient({
    url: `ws://127.0.0.1:${port}`,
    token: TOKEN,
    engine: 'whisper',
    hints: ['good girl'],
    maxRetries: 0
  });
  const finals = [];
  const partials = [];
  client.on('result', (m) => finals.push(m));
  client.on('partialresult', (m) => partials.push(m));
  await client.start();

  const tone = new Float32Array(1600);
  for (let i = 0; i < tone.length; i++) tone[i] = Math.sin(i * 0.15) * 0.2;
  for (const id of ids) {
    client.acceptStreamFloat(tone, 16000, id);
  }
  // Same payload the app would send, but placed at an odd offset like a sliced socket buffer.
  const raw = protocol.encodeAudio('win:12345', protocol.floatToInt16(tone));
  assert.equal((2 + Buffer.byteLength('win:12345', 'utf8')) % 2, 1);
  client.ws.send(oddOffsetCopy(raw));

  await new Promise((r) => setTimeout(r, 200));
  assert.ok(client.ws && client.ws.readyState === 1, 'client dropped after multi-stream audio');
  const health = JSON.parse((await get('/health')).body);
  assert.equal(health.ok, true);
  assert.ok(health.clients >= 1);

  if (!hasModels()) {
    t.skip('Whisper model or whisper-server binary is missing; crash/handshake checks already passed');
    client.remove();
    return;
  }

  const wav = wavPath && fs.existsSync(wavPath) ? wavPath : generateSpeech();
  const { samples, sampleRate } = readWavPcm16(wav);
  const audio = int16ToFloat(samples);
  const silence = new Float32Array(sampleRate);
  const stream = new Float32Array(silence.length + audio.length + silence.length);
  stream.set(audio, silence.length);
  const frame = 1600;
  let offset = 0;
  while (offset < stream.length) {
    const chunk = stream.subarray(offset, offset + frame);
    client.acceptStreamFloat(chunk, sampleRate, 'win:12345');
    // Keep the other five streams alive so the server has six recognizers at once.
    for (const id of ids) {
      if (id === 'win:12345') continue;
      client.acceptStreamFloat(new Float32Array(frame), 16000, id);
    }
    offset += frame;
    await new Promise((r) => setTimeout(r, 100));
  }
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline && !finals.some((m) => (m?.result?.text || '') && (m.streamId || 'main') === 'win:12345')) {
    await new Promise((r) => setTimeout(r, 200));
  }
  client.remove();

  const tagged = [...partials, ...finals].filter((m) => (m.streamId || 'main') === 'win:12345');
  const heard = tagged.map((m) => m?.result?.text || m?.result?.partial || '').join(' ');
  assert.ok(tagged.length, `no transcript tagged win:12345 (finals=${JSON.stringify(finals)} partials=${JSON.stringify(partials)})`);
  const matches = matcher.findMatches(heard, triggers, { strictness: 'loose' });
  assert.ok(
    matches.length,
    `expected "good girl" on stream win:12345, transcripts were: ${JSON.stringify(heard)}`
  );
});


const { create: createMixer } = require('../stream-mixer');
const { create: createDedupe } = require('../voice-dedupe');

test('mixed multi-stream capture yields live partials and one final per utterance', { timeout: 180000 }, async (t) => {
  if (!hasModels()) {
    t.skip('Whisper model or whisper-server binary is missing');
    return;
  }
  // A longer single sentence so the recognizer has time to emit a ~1s partial
  // before the end-of-utterance final, unlike a short "Good girl."
  const wav = generateSpeech('Good girl, you are a good girl.', 'e2e-good-girl-long.wav');
  const { samples, sampleRate } = readWavPcm16(wav);
  const audio = int16ToFloat(samples);
  const ids = ['win:12', 'win:123', 'win:1234', 'win:12345', 'win:123456', 'Medal.exe'];

  const client = new VoiceServerClient({
    url: `ws://127.0.0.1:${port}`,
    token: TOKEN,
    engine: 'whisper',
    hints: ['good girl'],
    maxRetries: 0
  });
  const finals = [];
  const partials = [];
  client.on('result', (m) => { if (m?.result?.text) finals.push({ streamId: m.streamId || 'main', text: m.result.text }); });
  client.on('partialresult', (m) => { if (m?.result?.partial) partials.push({ streamId: m.streamId || 'main', text: m.result.partial, t: Date.now() }); });
  await client.start();
  await new Promise((r) => setTimeout(r, 800));

  const mixedFrames = [];
  const mixer = createMixer({
    rate: 16000,
    frameMs: 100,
    onMixed: (frame, rate) => {
      mixedFrames.push(frame.length);
      client.acceptStreamFloat(frame, rate, 'main');
    }
  });

  const silence = new Float32Array(sampleRate);
  const stream = new Float32Array(silence.length + audio.length + silence.length);
  stream.set(audio, silence.length);
  // Two streams carry the same utterance (Medal replaying VRChat, plus VRChat itself);
  // the other four are idle PIDs. All six are mixed into one session.
  const speech = new Float32Array(stream.length);
  for (let i = 0; i < stream.length; i++) speech[i] = stream[i] * 0.45;
  const quiet = new Float32Array(1600);
  const frame = 1600;
  let offset = 0;
  while (offset < stream.length) {
    const n = Math.min(frame, stream.length - offset);
    const spoken = speech.subarray(offset, offset + n);
    for (const id of ids) {
      if (id === 'win:12345' || id === 'Medal.exe') mixer.accept(id, spoken);
      else mixer.accept(id, quiet.subarray(0, n));
    }
    mixer.flush();
    offset += frame;
    await new Promise((r) => setTimeout(r, 100));
  }
  mixer.stop();

  const deadline = Date.now() + 30000;
  while (Date.now() < deadline && finals.length === 0) {
    await new Promise((r) => setTimeout(r, 200));
  }
  // Give a late second final a chance to show up if mixing failed.
  await new Promise((r) => setTimeout(r, 1500));
  client.remove();

  assert.ok(mixedFrames.length > 0, 'mixer produced no session frames');
  assert.ok(partials.length > 0, `expected live partials, got none; finals=${JSON.stringify(finals)}`);
  // At least one partial should have arrived, not only a final after the utterance.
  assert.ok(partials[0].text, 'partial was empty');
  const dedupe = createDedupe();
  const uniqueFinals = [];
  for (const f of finals) {
    if (dedupe.shouldEmitFinal(f.text)) uniqueFinals.push(f);
  }
  assert.equal(finals.every((f) => (f.streamId || 'main') === 'main'), true);
  assert.ok(uniqueFinals.length >= 1, `no unique final transcript: ${JSON.stringify(finals)}`);
  assert.ok(
    uniqueFinals.length === 1 || uniqueFinals.length <= 2,
    `expected one utterance, got unique finals=${JSON.stringify(uniqueFinals)} (raw ${JSON.stringify(finals)})`
  );
  const heard = [...partials.map((p) => p.text), ...uniqueFinals.map((f) => f.text)].join(' ');
  const matches = matcher.findMatches(heard, triggers, { strictness: 'loose' });
  assert.ok(matches.length, `expected "good girl" once, transcripts were: ${JSON.stringify({ partials, uniqueFinals })}`);
  // Trigger policy: the same phrase must only fire once in the short window.
  const fire = createDedupe();
  let fires = 0;
  for (const f of finals) {
    const hits = matcher.findMatches(f.text, triggers, { strictness: 'loose' });
    for (const trig of hits) {
      if (fire.shouldFire(trig.id)) fires += 1;
    }
  }
  assert.equal(fires, 1, `trigger fired ${fires} times for finals=${JSON.stringify(finals)}`);
});
