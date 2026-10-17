// Downloads the Vosk speech model into ./models so it gets bundled into the installer.
const fs = require('fs');
const path = require('path');
const https = require('https');
const FILE = 'vosk-model-small-en-us-0.15.tar.gz';
const URL_ = `https://ccoreilly.github.io/vosk-browser/models/${FILE}`;
const dest = path.join(__dirname, '..', 'models', FILE);

if (fs.existsSync(dest) && fs.statSync(dest).size > 1024 * 1024) {
  console.log(`[fetch-model] present: ${dest}`);
  process.exit(0);
}
fs.mkdirSync(path.dirname(dest), { recursive: true });
function get(url, n = 5) {
  https.get(url, (res) => {
    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && n > 0) {
      res.resume(); return get(new URL(res.headers.location, url).toString(), n - 1);
    }
    if (res.statusCode !== 200) { console.error(`[fetch-model] HTTP ${res.statusCode}`); process.exit(1); }
    const out = fs.createWriteStream(`${dest}.part`);
    res.pipe(out);
    out.on('finish', () => out.close(() => { fs.renameSync(`${dest}.part`, dest); console.log(`[fetch-model] saved ${dest}`); }));
  }).on('error', (e) => { console.error(e); process.exit(1); });
}
get(URL_);
