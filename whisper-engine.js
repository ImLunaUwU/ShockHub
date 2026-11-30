// Whisper speech-to-text via a bundled whisper.cpp server process (CPU, offline).
// Audio comes in as mono Float32 16 kHz chunks; text comes back per request.
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const net = require('net');

function tryElectronApp() {
  try {
    const { app } = require('electron');
    return app?.getPath ? app : null;
  } catch {
    return null;
  }
}

const MODEL_FILE = 'ggml-base.en-q8_0.bin';
const SAMPLE_RATE = 16000;

let child = null;
let port = null;
let starting = null;
let busy = false;
let lastError = null;

function platformDir() {
  return `${process.platform}-${process.arch}`;
}

function firstExisting(candidates) {
  return candidates.find((p) => { try { return fs.statSync(p).isFile() || fs.statSync(p).isDirectory(); } catch { return false; } }) || null;
}

function resolvePaths() {
  const exeName = process.platform === 'win32' ? 'whisper-server.exe' : 'whisper-server';
  const roots = [process.env.SHOCKHUB_ROOT, process.env.SHOCKHUB_WHISPER_DIR && path.join(process.env.SHOCKHUB_WHISPER_DIR, '..'), process.resourcesPath, __dirname].filter(Boolean);
  const exe = firstExisting(roots.map((r) => path.join(r, 'whisper', platformDir(), exeName)));
  const modelCandidates = [
    process.env.SHOCKHUB_MODEL,
    process.env.SHOCKHUB_MODEL_DIR && path.join(process.env.SHOCKHUB_MODEL_DIR, MODEL_FILE),
    ...roots.map((r) => path.join(r, 'models', MODEL_FILE))
  ].filter(Boolean);
  const app = tryElectronApp();
  if (app) {
    try { modelCandidates.push(path.join(app.getPath('userData'), 'models', MODEL_FILE)); } catch {}
  }
  const model = firstExisting(modelCandidates);
  return { exe, model };
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
  });
}

async function waitReady(p, timeoutMs = 30000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (!child) throw new Error(lastError || 'Whisper server exited during startup');
    try {
      const res = await fetch(`http://127.0.0.1:${p}/`, { signal: AbortSignal.timeout(1000) });
      if (res.status < 500) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Whisper server did not start in time');
}

function threadCount() {
  if (process.env.SHOCKHUB_THREADS) {
    const n = Number(process.env.SHOCKHUB_THREADS);
    if (Number.isFinite(n) && n >= 1) return Math.min(16, Math.floor(n));
  }
  const cores = require('os').cpus()?.length || 4;
  return Math.max(2, Math.min(8, cores - 2));
}

async function ensureServer() {
  if (child && port) return port;
  if (starting) return starting;
  starting = (async () => {
    const { exe, model } = resolvePaths();
    if (!exe) throw new Error(`Whisper is not available for ${platformDir()} in this build`);
    if (!model) throw new Error('Whisper model missing from this build');
    const p = await freePort();
    const dir = path.dirname(exe);
    const env = { ...process.env };
    if (process.platform === 'linux') env.LD_LIBRARY_PATH = [dir, env.LD_LIBRARY_PATH].filter(Boolean).join(':');
    if (process.platform === 'win32') env.PATH = [dir, env.PATH].filter(Boolean).join(';');
    lastError = null;
    console.info('[whisper] starting server', { exe, model, port: p, threads: threadCount() });
    child = spawn(exe, ['-m', model, '--host', '127.0.0.1', '--port', String(p), '-t', String(threadCount()), '-l', 'en'], {
      cwd: dir, env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe']
    });
    let stderrTail = '';
    child.stderr.on('data', (d) => { stderrTail = (stderrTail + d.toString()).slice(-2000); });
    child.on('error', (err) => { lastError = err.message; child = null; port = null; });
    child.on('exit', (code) => {
      if (code) lastError = `Whisper server exited (code ${code}): ${stderrTail.trim().split('\n').slice(-2).join(' ')}`;
      console.warn('[whisper] server exited', { code });
      child = null; port = null;
    });
    await waitReady(p);
    port = p;
    return p;
  })().finally(() => { starting = null; });
  return starting;
}

function toWav(samples) {
  const n = samples.length;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SAMPLE_RATE, 24); buf.writeUInt32LE(SAMPLE_RATE * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  return buf;
}

// Strip whisper's non-speech annotations like [BLANK_AUDIO], (music), *laughs*.
function cleanText(text) {
  return String(text || '')
    .replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function transcribe(samples, { optional = false, prompt = '' } = {}) {
  if (!(samples instanceof Float32Array) || samples.length < SAMPLE_RATE * 0.3) return { ok: true, text: '' };
  if (busy && optional) return { ok: true, skipped: true, text: '' };
  while (busy) await new Promise((r) => setTimeout(r, 20));
  busy = true;
  try {
    const p = await ensureServer();
    const form = new FormData();
    form.append('file', new Blob([toWav(samples)], { type: 'audio/wav' }), 'audio.wav');
    form.append('response_format', 'json');
    form.append('temperature', '0');
    // Priming with the trigger phrases nudges the decoder toward those words.
    if (prompt) form.append('prompt', String(prompt).slice(0, 400));
    const res = await fetch(`http://127.0.0.1:${p}/inference`, { method: 'POST', body: form, signal: AbortSignal.timeout(20000) });
    const data = await res.json();
    if (data?.error) throw new Error(data.error);
    return { ok: true, text: cleanText(data?.text) };
  } catch (error) {
    return { ok: false, error: error?.message || String(error) };
  } finally {
    busy = false;
  }
}

async function warmup() {
  try {
    await ensureServer();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error?.message || String(error) };
  }
}

function stop() {
  try { child?.kill(); } catch {}
  child = null; port = null;
}

function available() {
  const { exe, model } = resolvePaths();
  return { ok: Boolean(exe && model), exe: Boolean(exe), model: Boolean(model), platform: platformDir() };
}

module.exports = { transcribe, warmup, stop, available, cleanText, toWav, MODEL_FILE };
