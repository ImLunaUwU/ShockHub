// Pack the standalone speech server (sources, Docker, egg) into a zip. Models are not included.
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
  'server/docker-entrypoint.sh',
  'server/.dockerignore',
  'server/pterodactyl-egg.json',
  'server/README.md'
];

const staging = fs.mkdtempSync(path.join(require('os').tmpdir(), 'shockhub-speech-'));
for (const rel of files) {
  const src = path.join(root, rel);
  if (!fs.existsSync(src)) throw new Error(`missing ${rel}`);
  const outRel = rel === 'server/README.md' ? 'README.md' : rel;
  const out = path.join(staging, outRel);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.copyFileSync(src, out);
}
if (process.platform !== 'win32') {
  try { fs.chmodSync(path.join(staging, 'server/run.sh'), 0o755); } catch {}
  try { fs.chmodSync(path.join(staging, 'server/docker-entrypoint.sh'), 0o755); } catch {}
}
if (fs.existsSync(dest)) fs.unlinkSync(dest);
execFileSync('zip', ['-qr', dest, '.'], { cwd: staging });
fs.rmSync(staging, { recursive: true, force: true });
console.log(`wrote ${dest}`);
