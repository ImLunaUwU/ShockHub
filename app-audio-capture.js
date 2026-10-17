// Per-application audio capture for voice triggers.
// Windows: WASAPI process loopback (AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK, Win10 2004+)
//          via the prebuilt helpers shipped in the `application-loopback` package
//          (ApplicationLoopback.exe <pid> -> s16le stereo 48 kHz on stdout, includes the process tree).
// Linux:   PulseAudio / PipeWire (pipewire-pulse) sink-input monitor via `parec --monitor-stream=<index>`.
// Output: mono Float32 16 kHz chunks via onChunk(streamId, Float32Array).
const { spawn, execFile } = require('child_process');
const path = require('path');
const fs = require('fs');

const TARGET_RATE = 16000;
const SYSTEM_KEY = '@system';
const RESCAN_MS = 5000;
const MAX_PIDS_PER_APP = 24;

function helperPath(name) {
  let base;
  try {
    base = path.dirname(require.resolve('application-loopback/package.json'));
  } catch {
    base = path.join(__dirname, 'node_modules', 'application-loopback');
  }
  // Executables cannot run from inside app.asar; they are unpacked next to it.
  const p = path.join(base, 'bin', 'win32-x64', name).replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
  return p;
}

function run(cmd, args, timeout = 8000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
      resolve(err ? null : String(stdout || ''));
    });
  });
}

function parseCsvLine(line) {
  const out = []; let cur = ''; let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true; else if (c === ',') { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur);
  return out;
}

/* ---------- Windows ---------- */
async function listWindows() {
  const [tasks, windows] = await Promise.all([
    run('tasklist', ['/fo', 'csv', '/nh']),
    fs.existsSync(helperPath('ProcessList.exe')) ? run(helperPath('ProcessList.exe'), []) : Promise.resolve('')
  ]);
  const titles = new Map();
  String(windows || '').split(/\r?\n/).forEach((line) => {
    const [pid, , title] = line.split(';');
    if (pid && title) titles.set(String(Number(pid)), title.trim());
  });
  const apps = new Map();
  String(tasks || '').split(/\r?\n/).forEach((line) => {
    if (!line.trim()) return;
    const [name, pid, session] = parseCsvLine(line);
    if (!name || !pid || session === 'Services') return;
    const key = name.toLowerCase();
    if (!apps.has(key)) apps.set(key, { key, name, pids: [], titles: [] });
    const a = apps.get(key);
    a.pids.push(String(Number(pid)));
    const t = titles.get(String(Number(pid)));
    if (t && !a.titles.includes(t)) a.titles.push(t);
  });
  return Array.from(apps.values());
}

/* ---------- Linux ---------- */
async function listPulse() {
  const json = await run('pactl', ['-f', 'json', 'list', 'sink-inputs']);
  let inputs = [];
  if (json) {
    try {
      inputs = JSON.parse(json).map((si) => ({ index: String(si.index), props: si.properties || {} }));
    } catch { inputs = []; }
  }
  if (!json) {
    const text = await run('pactl', ['list', 'sink-inputs']);
    String(text || '').split(/\n(?=Sink Input #)/).forEach((block) => {
      const m = block.match(/Sink Input #(\d+)/);
      if (!m) return;
      const props = {};
      block.replace(/^\s*([\w.]+) = "(.*)"$/gm, (_x, k, v) => { props[k] = v; });
      inputs.push({ index: m[1], props });
    });
  }
  const apps = new Map();
  inputs.forEach(({ index, props }) => {
    const name = props['application.process.binary'] || props['application.name'] || `stream ${index}`;
    const key = String(name).toLowerCase();
    if (!apps.has(key)) apps.set(key, { key, name, pids: [], titles: [], streams: [] });
    const a = apps.get(key);
    a.streams.push(index);
    if (props['application.process.id']) a.pids.push(String(props['application.process.id']));
    const t = props['media.name'] || props['application.name'];
    if (t && !a.titles.includes(t)) a.titles.push(t);
  });
  return Array.from(apps.values());
}

async function listApps() {
  if (process.platform === 'win32') {
    return { ok: true, platform: 'win32', supported: true, apps: await listWindows() };
  }
  if (process.platform === 'linux') {
    const apps = await listPulse();
    const info = await run('pactl', ['info']);
    let error;
    if (info == null) {
      const installed = (await run('pactl', ['--version'])) != null;
      error = installed
        ? 'Cannot reach the PulseAudio/PipeWire sound server (is pulseaudio or pipewire-pulse running?)'
        : 'pactl not found: install pulseaudio-utils (works with PipeWire via pipewire-pulse)';
    }
    return { ok: info != null, platform: 'linux', supported: info != null, apps, error };
  }
  return { ok: false, platform: process.platform, supported: false, apps: [], error: 'Per-app capture is not supported on this OS' };
}

/* ---------- Capture ---------- */
function makeWinConverter() {
  // s16le stereo 48k -> mono float 16k (average 3 frames)
  let rest = Buffer.alloc(0);
  return (chunk) => {
    const buf = rest.length ? Buffer.concat([rest, chunk]) : chunk;
    const frameBytes = 4 * 3; // 3 stereo frames
    const groups = Math.floor(buf.length / frameBytes);
    rest = buf.subarray(groups * frameBytes);
    const out = new Float32Array(groups);
    for (let g = 0; g < groups; g++) {
      let sum = 0;
      for (let f = 0; f < 3; f++) {
        const o = g * frameBytes + f * 4;
        sum += buf.readInt16LE(o) + buf.readInt16LE(o + 2);
      }
      out[g] = sum / (6 * 32768);
    }
    return out;
  };
}

function makeS16MonoConverter() {
  let rest = Buffer.alloc(0);
  return (chunk) => {
    const buf = rest.length ? Buffer.concat([rest, chunk]) : chunk;
    const n = Math.floor(buf.length / 2);
    rest = buf.subarray(n * 2);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = buf.readInt16LE(i * 2) / 32768;
    return out;
  };
}

class AppAudioCapture {
  constructor() {
    this.children = new Map(); // streamId -> child
    this.keys = [];
    this.timer = null;
    this.onChunk = () => {};
    this.onStatus = () => {};
  }

  async start(keys, onChunk, onStatus) {
    this.stop();
    this.keys = (Array.isArray(keys) ? keys : []).map((k) => String(k).toLowerCase()).filter(Boolean);
    this.onChunk = onChunk || (() => {});
    this.onStatus = onStatus || (() => {});
    if (!this.keys.length) return { ok: false, error: 'No applications selected' };
    if (process.platform === 'win32' && !fs.existsSync(helperPath('ApplicationLoopback.exe'))) {
      return { ok: false, error: 'Process loopback helper missing from this build' };
    }
    if (!['win32', 'linux'].includes(process.platform)) return { ok: false, error: 'Unsupported OS' };
    if (this.keys.includes(SYSTEM_KEY)) {
      // Linux whole-system mode: Chromium does not expose PulseAudio monitor sources, so record the
      // default sink's monitor directly.
      if (process.platform !== 'linux') return { ok: false, error: 'System capture via helper is Linux-only' };
      this.spawnStream('pa:system', { app: 'system audio', device: '@DEFAULT_MONITOR@' });
      this.onStatus({ streams: 1, apps: ['system audio'] });
      return { ok: true };
    }
    await this.rescan();
    this.timer = setInterval(() => { this.rescan().catch(() => {}); }, RESCAN_MS);
    return { ok: true };
  }

  async rescan() {
    const { apps = [] } = await listApps();
    const wanted = new Map();
    apps.filter((a) => this.keys.includes(a.key)).forEach((a) => {
      if (process.platform === 'win32') {
        a.pids.slice(0, MAX_PIDS_PER_APP).forEach((pid) => wanted.set(`win:${pid}`, { app: a.name, pid }));
      } else {
        (a.streams || []).forEach((idx) => wanted.set(`pa:${idx}`, { app: a.name, stream: idx }));
      }
    });
    for (const [id, child] of this.children) {
      if (!wanted.has(id)) { try { child.kill(); } catch {} this.children.delete(id); }
    }
    for (const [id, info] of wanted) {
      if (this.children.has(id)) continue;
      this.spawnStream(id, info);
    }
    console.debug('[voice] app capture rescan', { keys: this.keys, found: apps.map((a) => a.key), streams: [...this.children.keys()] });
    this.onStatus({ streams: this.children.size, apps: [...new Set([...wanted.values()].map((w) => w.app))] });
  }

  spawnStream(id, info) {
    let child; let convert;
    if (process.platform === 'win32') {
      child = spawn(helperPath('ApplicationLoopback.exe'), [info.pid], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
      convert = makeWinConverter();
    } else {
      child = spawn('parec', [
        info.device ? `--device=${info.device}` : `--monitor-stream=${info.stream}`, '--format=s16le', `--rate=${TARGET_RATE}`, '--channels=1',
        '--latency-msec=100', '--client-name=ShockHub', '--stream-name=ShockHub voice capture'
      ], { stdio: ['ignore', 'pipe', 'ignore'] });
      convert = makeS16MonoConverter();
    }
    child.on('error', (err) => {
      console.warn('[voice] capture helper failed', { id, error: err?.message });
      this.children.delete(id);
    });
    child.on('exit', (code) => {
      console.debug('[voice] capture stream ended', { id, code }); if (this.children.get(id) === child) this.children.delete(id); });
    child.stdout.on('data', (chunk) => {
      // The Windows helper prints a text error instead of PCM if activation fails.
      if (process.platform === 'win32' && chunk.length < 512 && /Failed to start capture/.test(chunk.toString('latin1'))) {
        console.warn('[voice] process loopback failed', { id, msg: chunk.toString('latin1').trim() });
        return;
      }
      const samples = convert(chunk);
      if (samples.length) this.onChunk(id, samples);
    });
    this.children.set(id, child);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const child of this.children.values()) {
      try { child.stdin?.end(); } catch {}
      try { child.kill(); } catch {}
    }
    this.children.clear();
  }
}

module.exports = { SYSTEM_KEY, listApps, AppAudioCapture, TARGET_RATE, makeWinConverter, makeS16MonoConverter, parseCsvLine };
