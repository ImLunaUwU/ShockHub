// Pack the standalone speech server (sources, models, binaries, Docker, egg) into a zip.
// The zip is meant to run offline: Whisper and Vosk models plus Windows and Linux
// whisper.cpp binaries are included, so the first start does not need a download.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const version = require(path.join(root, 'package.json')).version;
const destDir = process.env.SHOCKHUB_PACK_OUT
  || (fs.existsSync(path.join(root, '..', 'ShockHub-out')) ? path.join(root, '..', 'ShockHub-out') : path.join(root, 'out'));
fs.mkdirSync(destDir, { recursive: true });
const dest = path.join(destDir, `shockhub-speech-${version}.zip`);

const files = [
  'LICENSE',
  'whisper-engine.js',
  'whisper-recognizer.js',
  'voice-server-protocol.js',
  'scripts/fetch-model.js',
  'server/index.js',
  'server/config.js',
  'server/auth.js',
  'server/vosk-engine.js',
  'server/package.json',
  'server/run.sh',
  'server/run.cmd',
  'server/Dockerfile',
  'server/docker-compose.yml',
  'server/docker-compose.build.yml',
  'server/docker-entrypoint.sh',
  'server/.dockerignore',
  'server/pterodactyl-egg.json',
  'server/README.md'
];

const requiredAssets = [
  'models/ggml-base.en-q8_0.bin',
  'models/vosk-model-small-en-us-0.15.tar.gz',
  'whisper/linux-x64/whisper-server',
  'whisper/win32-x64/whisper-server.exe'
];

function copyTree(src, destPath) {
  const st = fs.statSync(src);
  if (st.isDirectory()) {
    fs.mkdirSync(destPath, { recursive: true });
    for (const name of fs.readdirSync(src)) {
      if (name.startsWith('.')) continue;
      copyTree(path.join(src, name), path.join(destPath, name));
    }
    return;
  }
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.copyFileSync(src, destPath);
}

for (const rel of requiredAssets) {
  if (!fs.existsSync(path.join(root, rel))) {
    throw new Error(`missing ${rel}; run node scripts/fetch-model.js first`);
  }
}

const staging = fs.mkdtempSync(path.join(require('os').tmpdir(), 'shockhub-speech-'));
for (const rel of files) {
  const src = path.join(root, rel);
  if (!fs.existsSync(src)) throw new Error(`missing ${rel}`);
  const outRel = rel === 'server/README.md' ? 'README.md' : rel;
  const out = path.join(staging, outRel);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.copyFileSync(src, out);
}
copyTree(path.join(root, 'models'), path.join(staging, 'models'));
copyTree(path.join(root, 'whisper'), path.join(staging, 'whisper'));
if (process.platform !== 'win32') {
  const executables = [
    'server/run.sh',
    'server/docker-entrypoint.sh',
    'whisper/linux-x64/whisper-server'
  ];
  for (const rel of executables) {
    try { fs.chmodSync(path.join(staging, rel), 0o755); } catch {}
  }
  const linuxDir = path.join(staging, 'whisper', 'linux-x64');
  if (fs.existsSync(linuxDir)) {
    for (const name of fs.readdirSync(linuxDir)) {
      try { fs.chmodSync(path.join(linuxDir, name), 0o755); } catch {}
    }
  }
}
if (fs.existsSync(dest)) fs.unlinkSync(dest);
execFileSync('zip', ['-qr', dest, '.'], { cwd: staging });
fs.rmSync(staging, { recursive: true, force: true });
console.log(`wrote ${dest}`);
