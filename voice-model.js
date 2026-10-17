// Serves the bundled/downloaded Vosk speech model to the renderer over loopback HTTP.
const { app } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const https = require('https');

const MODEL_FILE = 'vosk-model-small-en-us-0.15.tar.gz';
const MODEL_DOWNLOAD_URL = `https://ccoreilly.github.io/vosk-browser/models/${MODEL_FILE}`;

const PREFERRED_PORT = 47831;
let server = null;
let serverPort = null;
let downloading = null;

function candidatePaths() {
  return [
    process.resourcesPath ? path.join(process.resourcesPath, 'models', MODEL_FILE) : null,
    path.join(__dirname, 'models', MODEL_FILE),
    path.join(app.getPath('userData'), 'models', MODEL_FILE)
  ].filter(Boolean);
}

function findModel() {
  return candidatePaths().find((p) => {
    try { return fs.statSync(p).size > 1024 * 1024; } catch { return false; }
  }) || null;
}

function download(url, dest, redirects = 5) {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
        res.resume();
        resolve(download(new URL(res.headers.location, url).toString(), dest, redirects - 1));
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`Model download failed (HTTP ${res.statusCode})`));
        return;
      }
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      const tmp = `${dest}.part`;
      const out = fs.createWriteStream(tmp);
      res.pipe(out);
      out.on('finish', () => out.close(() => { fs.renameSync(tmp, dest); resolve(dest); }));
      out.on('error', reject);
    }).on('error', reject);
  });
}

async function ensureModelFile() {
  const existing = findModel();
  if (existing) return existing;
  if (!downloading) {
    const dest = path.join(app.getPath('userData'), 'models', MODEL_FILE);
    console.info('[voice] downloading speech model', { dest });
    downloading = download(MODEL_DOWNLOAD_URL, dest).finally(() => { downloading = null; });
  }
  return downloading;
}

function ensureServer(modelPath) {
  if (server && serverPort) return Promise.resolve(serverPort);
  return new Promise((resolve, reject) => {
    server = http.createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      if (!req.url || !req.url.startsWith(`/${MODEL_FILE}`)) {
        res.writeHead(404); res.end(); return;
      }
      const file = findModel() || modelPath;
      fs.stat(file, (err, st) => {
        if (err) { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Length': st.size });
        fs.createReadStream(file).pipe(res);
      });
    });
    // Fixed port preferred: Vosk caches the extracted model in IndexedDB keyed by URL,
    // so a stable URL avoids re-extracting (and re-storing) the model every launch.
    const onListening = () => { serverPort = server.address().port; resolve(serverPort); };
    server.once('error', (err) => {
      if (err?.code !== 'EADDRINUSE') { reject(err); return; }
      server.once('error', reject);
      server.listen(0, '127.0.0.1', onListening);
    });
    server.listen(PREFERRED_PORT, '127.0.0.1', onListening);
  });
}

async function getModelUrl() {
  try {
    const modelPath = await ensureModelFile();
    const port = await ensureServer(modelPath);
    return { ok: true, url: `http://127.0.0.1:${port}/${MODEL_FILE}` };
  } catch (error) {
    console.error('[voice] model unavailable', error);
    return { ok: false, error: error?.message || 'model unavailable' };
  }
}

function stop() {
  try { server?.close(); } catch {}
  server = null; serverPort = null;
}

module.exports = { getModelUrl, stop, MODEL_FILE, MODEL_DOWNLOAD_URL };
