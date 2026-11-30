// Downloads speech assets into ./models and ./whisper so they get bundled into builds:
//  - Vosk small English model (fallback engine)
//  - Whisper base.en (q8_0) model + whisper.cpp server binaries for Windows x64 and Linux x64
const fs = require('fs');
const path = require('path');
const https = require('https');
const { execFileSync } = require('child_process');

const ROOT = process.env.SHOCKHUB_ROOT || path.join(__dirname, '..');
const WHISPER_TAG = 'b5454';
const ASSETS = [
  {
    url: 'https://ccoreilly.github.io/vosk-browser/models/vosk-model-small-en-us-0.15.tar.gz',
    dest: path.join(ROOT, 'models', 'vosk-model-small-en-us-0.15.tar.gz')
  },
  {
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en-q8_0.bin',
    dest: path.join(ROOT, 'models', 'ggml-base.en-q8_0.bin')
  }
];
const WHISPER_BINS = [
  {
    platform: 'win32-x64',
    url: `https://github.com/ggml-org/whisper.cpp/releases/download/${WHISPER_TAG}/whisper-bin-x64.zip`,
    keep: (name) => /^whisper-server\.exe$|^whisper\.dll$|^ggml(-base|-cpu-[\w-]+)?\.dll$/i.test(name)
  },
  {
    platform: 'linux-x64',
    url: `https://github.com/ggml-org/whisper.cpp/releases/download/${WHISPER_TAG}/whisper-bin-ubuntu-x64.tar.gz`,
    keep: (name) => /^whisper-server$|^libwhisper\.so\.1$|^libggml(-base)?\.so\.0$|^libggml-cpu-[\w-]+\.so$/.test(name)
  }
];

function download(url, dest, redirects = 8) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'ShockHub-build' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
        res.resume();
        resolve(download(new URL(res.headers.location, url).toString(), dest, redirects - 1));
        return;
      }
      if (res.statusCode !== 200) { res.resume(); reject(new Error(`HTTP ${res.statusCode} for ${url}`)); return; }
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      const out = fs.createWriteStream(`${dest}.part`);
      res.pipe(out);
      out.on('finish', () => out.close(() => { fs.renameSync(`${dest}.part`, dest); resolve(dest); }));
      out.on('error', reject);
    }).on('error', reject);
  });
}

function present(p) {
  try { return fs.statSync(p).size > 64 * 1024; } catch { return false; }
}

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const st = fs.lstatSync(full);
    if (st.isDirectory()) walk(full, out); else out.push(full);
  }
  return out;
}

async function fetchWhisperBins(bin) {
  const target = path.join(ROOT, 'whisper', bin.platform);
  const exe = path.join(target, bin.platform.startsWith('win32') ? 'whisper-server.exe' : 'whisper-server');
  if (present(exe)) { console.log(`[fetch-model] present: ${exe}`); return; }
  const tmp = path.join(ROOT, 'whisper', `.tmp-${bin.platform}`);
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  const archive = path.join(tmp, path.basename(bin.url));
  console.log(`[fetch-model] downloading ${bin.url}`);
  await download(bin.url, archive);
  if (archive.endsWith('.zip')) {
    if (process.platform === 'win32') execFileSync('tar', ['-xf', archive, '-C', tmp]);
    else execFileSync('unzip', ['-q', '-o', archive, '-d', tmp]);
  } else {
    execFileSync('tar', ['-xzf', archive, '-C', tmp]);
  }
  fs.mkdirSync(target, { recursive: true });
  // Copy real file contents under the kept names (dereferences .so symlinks).
  for (const file of walk(tmp)) {
    const name = path.basename(file);
    if (!bin.keep(name)) continue;
    fs.copyFileSync(fs.realpathSync(file), path.join(target, name));
    if (!name.includes('.')) fs.chmodSync(path.join(target, name), 0o755);
    if (name === 'whisper-server') fs.chmodSync(path.join(target, name), 0o755);
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`[fetch-model] whisper binaries ready: ${target}`);
}

// whisper.cpp's Windows build links the MSVC runtime dynamically; ship it app-locally
// (Microsoft-signed redistributable DLLs, taken from the msvc-runtime wheel on PyPI).
const MSVC_VERSION = '14.44.35112';
const MSVC_DLLS = ['msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll', 'vcomp140.dll'];

function getJson(url) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'ShockHub-build' } }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => { try { resolve(JSON.parse(body)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

async function fetchMsvcRuntime() {
  const target = path.join(ROOT, 'whisper', 'win32-x64');
  if (MSVC_DLLS.every((d) => present(path.join(target, d)) || fs.existsSync(path.join(target, d)))) {
    console.log('[fetch-model] present: MSVC runtime DLLs');
    return;
  }
  const meta = await getJson(`https://pypi.org/pypi/msvc-runtime/${MSVC_VERSION}/json`);
  const wheel = (meta.urls || []).find((u) => /win_amd64\.whl$/.test(u.filename));
  if (!wheel) throw new Error('msvc-runtime wheel not found');
  const tmp = path.join(ROOT, 'whisper', '.tmp-msvc');
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  const whl = path.join(tmp, wheel.filename);
  console.log(`[fetch-model] downloading ${wheel.url}`);
  await download(wheel.url, whl);
  if (process.platform === 'win32') execFileSync('tar', ['-xf', whl, '-C', tmp]);
  else execFileSync('unzip', ['-q', '-o', whl, '-d', tmp]);
  const files = walk(tmp);
  for (const dll of MSVC_DLLS) {
    const src = files.find((f) => path.basename(f).toLowerCase() === dll);
    if (!src) throw new Error(`${dll} missing from wheel`);
    fs.copyFileSync(src, path.join(target, dll));
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('[fetch-model] MSVC runtime DLLs ready');
}

(async () => {
  for (const a of ASSETS) {
    if (present(a.dest)) { console.log(`[fetch-model] present: ${a.dest}`); continue; }
    console.log(`[fetch-model] downloading ${a.url}`);
    await download(a.url, a.dest);
  }
  const only = (process.env.FETCH_MODEL_PLATFORMS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const bins = only.length ? WHISPER_BINS.filter((b) => only.includes(b.platform)) : WHISPER_BINS;
  for (const bin of bins) await fetchWhisperBins(bin);
  if (bins.some((b) => b.platform === 'win32-x64')) await fetchMsvcRuntime();
})().catch((e) => { console.error('[fetch-model]', e.message || e); process.exit(1); });
