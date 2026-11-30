// Optional native Vosk engine for the speech server.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

let model = null;
let modelPath = null;

function defaultModelDir(root) {
  const extracted = path.join(root, 'models', 'vosk-model-small-en-us-0.15');
  return extracted;
}

function ensureExtracted(root) {
  const dest = defaultModelDir(root);
  const marker = path.join(dest, 'am', 'final.mdl');
  const conf = path.join(dest, 'conf', 'model.conf');
  if (fs.existsSync(marker) || fs.existsSync(conf) || fs.existsSync(path.join(dest, 'ivector'))) {
    return dest;
  }
  const archive = path.join(root, 'models', 'vosk-model-small-en-us-0.15.tar.gz');
  if (!fs.existsSync(archive)) throw new Error(`Vosk model archive missing at ${archive}`);
  fs.mkdirSync(path.join(root, 'models'), { recursive: true });
  execFileSync('tar', ['-xzf', archive, '-C', path.join(root, 'models')]);
  if (!fs.existsSync(dest)) throw new Error('Vosk model did not extract as expected');
  return dest;
}

function load(root, explicitPath) {
  const vosk = require('vosk');
  try { vosk.setLogLevel(-1); } catch { try { vosk.SetLogLevel(-1); } catch {} }
  const dir = explicitPath || ensureExtracted(root);
  if (model && modelPath === dir) return model;
  model = new vosk.Model(dir);
  modelPath = dir;
  return model;
}

function available() {
  try {
    require.resolve('vosk');
    return true;
  } catch {
    return false;
  }
}

class VoskStream {
  constructor(modelRef, sampleRate = 16000) {
    const vosk = require('vosk');
    this.rec = new vosk.Recognizer({ model: modelRef, sampleRate });
    this.listeners = { result: [], partialresult: [] };
  }
  on(event, fn) { (this.listeners[event] ||= []).push(fn); }
  emit(event, payload) { (this.listeners[event] || []).forEach((fn) => { try { fn(payload); } catch {} }); }
  acceptWaveformFloat(samples) {
    const int16 = Buffer.alloc(samples.length * 2);
    for (let i = 0; i < samples.length; i++) {
      const v = Math.max(-1, Math.min(1, samples[i]));
      int16.writeInt16LE(Math.round(v * 32767), i * 2);
    }
    let ended = false;
    try { ended = this.rec.acceptWaveform(int16); } catch { return; }
    if (ended) {
      let text = '';
      try { text = JSON.parse(this.rec.result() || '{}').text || ''; } catch {}
      this.emit('result', { result: { text } });
    } else {
      let text = '';
      try { text = JSON.parse(this.rec.partialResult() || '{}').partial || ''; } catch {}
      if (text) this.emit('partialresult', { result: { partial: text } });
    }
  }
  remove() { try { this.rec.free(); } catch {} }
}

module.exports = { load, available, ensureExtracted, VoskStream, defaultModelDir };
