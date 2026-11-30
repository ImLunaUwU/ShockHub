// WebSocket client for the ShockHub speech server.
// Same recognizer surface as WhisperRecognizer: on(), acceptWaveform, acceptWaveformFloat, remove().
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./voice-server-protocol'));
  else root.VoiceServerClient = factory(root.voiceServerProtocol);
})(typeof self !== 'undefined' ? self : this, function (protocol) {
  const RATE = 16000;

  function connectUrl(base, token) {
    const norm = protocol.normalizeServerUrl(base);
    if (!norm.ok) throw new Error(norm.error);
    const url = new URL(norm.url);
    const trimmed = String(token || '').trim();
    if (trimmed) url.searchParams.set('token', trimmed);
    return url.toString();
  }

  function openTimeoutMessage(opened) {
    if (opened) {
      return 'Timed out waiting for the speech server to become ready. The engine may still be loading; try again in a moment.';
    }
    return 'Timed out opening a WebSocket to the speech server. Check the address, or whether the connection was blocked.';
  }

  class VoiceServerClient {
    constructor(opts = {}) {
      this.url = opts.url || '';
      this.token = String(opts.token || '').trim();
      this.hints = opts.hints || [];
      this.engine = opts.engine === 'vosk' ? 'vosk' : 'whisper';
      this.model = typeof opts.model === 'string' ? opts.model : '';
      this.fallback = (opts.fallback === false || opts.fallback === 'none') ? 'none' : 'local';
      this.maxBackoffMs = opts.maxBackoffMs ?? 8000;
      this.maxRetries = opts.maxRetries ?? 4;
      this.openTimeoutMs = opts.openTimeoutMs || 15000;
      this.listeners = { result: [], partialresult: [], status: [], error: [], ready: [] };
      this.ws = null;
      this.wanted = false;
      this.ready = false;
      this.dropped = 0;
      this.retries = 0;
      this.reconnectTimer = null;
      this.pending = new Float32Array(0);
      this.resamplePos = 0;
      this.lastInput = 0;
      this.sourceRate = opts.sourceRate || RATE;
      this.removed = false;
      this.info = null;
      this._openWaiters = [];
    }

    on(event, fn) { (this.listeners[event] ||= []).push(fn); }
    emit(event, payload) { (this.listeners[event] || []).forEach((fn) => { try { fn(payload); } catch {} }); }

    voiceConfig() {
      return {
        engine: this.engine,
        model: this.model,
        hints: this.hints,
        sampleRate: RATE,
        format: 'pcm_s16le'
      };
    }

    setHints(hints) { this.setConfig({ hints }); }

    setConfig(cfg = {}) {
      if (cfg.engine === 'vosk' || cfg.engine === 'whisper') this.engine = cfg.engine;
      if (typeof cfg.model === 'string') this.model = cfg.model;
      if (Array.isArray(cfg.hints)) this.hints = cfg.hints;
      if (this.ready) this.sendJson({ type: 'config', ...this.voiceConfig() });
    }

    setWords() {}

    async start() {
      this.wanted = true;
      this.removed = false;
      return this.open();
    }

    open() {
      if (this.removed || !this.wanted) return Promise.reject(new Error('client closed'));
      if (this.ws && (this.ws.readyState === 0 || this.ws.readyState === 1)) {
        return this.ready ? Promise.resolve(this.info) : new Promise((resolve, reject) => this._openWaiters.push({ resolve, reject }));
      }
      let target;
      try { target = connectUrl(this.url, this.token); } catch (err) { return Promise.reject(err); }
      this.ready = false;
      this.emit('status', { status: 'connecting', message: 'connecting to speech server...' });
      const Socket = globalThis.WebSocket;
      if (!Socket) return Promise.reject(new Error('WebSocket is not available'));
      const ws = new Socket(target);
      this.ws = ws;
      const openTimeoutMs = this.openTimeoutMs || 15000;
      return new Promise((resolve, reject) => {
        this._openWaiters.push({ resolve, reject });
        let opened = false;
        const timer = setTimeout(() => {
          try { ws.close(); } catch {}
          this._failOpen(new Error(openTimeoutMessage(opened)));
        }, openTimeoutMs);
        ws.addEventListener('open', () => {
          opened = true;
          this.sendJson({
            type: 'hello',
            version: protocol.VERSION,
            token: this.token || undefined,
            ...this.voiceConfig()
          });
        });
        ws.addEventListener('message', (ev) => {
          Promise.resolve(readMessage(ev.data)).then((msg) => {
            if (!msg) return;
            if (msg.type === 'ready') {
              clearTimeout(timer);
              this.ready = true;
              this.retries = 0;
              this.info = msg;
              this.emit('ready', msg);
              this.emit('status', { status: 'ready', message: `server ready (${msg.engine || 'whisper'})` });
              this._resolveOpen(msg);
            } else if (msg.type === 'partial') {
              this.emit('partialresult', { result: { partial: msg.text || '' }, streamId: msg.streamId || 'main' });
            } else if (msg.type === 'final') {
              this.emit('result', { result: { text: msg.text || '' }, streamId: msg.streamId || 'main' });
            } else if (msg.type === 'pong') {
              this.emit('pong', msg);
            } else if (msg.type === 'error') {
              this.emit('error', msg);
              this.emit('status', { status: 'error', message: msg.message || 'server error' });
              if (msg.fatal) {
                clearTimeout(timer);
                this._failOpen(new Error(msg.message || 'server error'));
              }
            } else if (msg.type === 'busy') {
              this.dropped += 1;
            }
          }).catch(() => {});
        });
        ws.addEventListener('error', () => {
          if (opened || this.ready) return;
          clearTimeout(timer);
          this._failOpen(new Error('WebSocket handshake failed. Check the address, or whether the connection was blocked.'));
        });
        ws.addEventListener('close', (ev) => {
          clearTimeout(timer);
          this.ready = false;
          const reason = closeReason(ev);
          if (this.wanted && !this.removed) this._onClose(reason);
          else this._failOpen(new Error(reason));
        });
      });
    }

    _resolveOpen(info) {
      const waiters = this._openWaiters.splice(0);
      waiters.forEach((w) => w.resolve(info));
    }

    _failOpen(err) {
      const waiters = this._openWaiters.splice(0);
      waiters.forEach((w) => w.reject(err));
    }

    _onClose(reason) {
      this.ws = null;
      if (!this.wanted || this.removed) return;
      this.retries += 1;
      if (this.retries > this.maxRetries) {
        this.emit('status', { status: 'disconnected', message: reason || 'speech server disconnected' });
        this._failOpen(new Error(reason || 'speech server disconnected'));
        this.emit('fallback', { reason, fallback: this.fallback });
        return;
      }
      const wait = Math.min(this.maxBackoffMs, 500 * (2 ** (this.retries - 1)));
      this.emit('status', { status: 'reconnecting', message: `server lost, retrying in ${(wait / 1000).toFixed(1)}s...` });
      this.reconnectTimer = setTimeout(() => {
        this.open().catch((err) => this.emit('status', { status: 'error', message: err.message }));
      }, wait);
    }

    sendJson(obj) {
      if (!this.ws || this.ws.readyState !== 1) return false;
      this.ws.send(JSON.stringify(obj));
      return true;
    }

    ping() {
      const t = Date.now();
      if (!this.sendJson({ type: 'ping', t })) return Promise.reject(new Error('not connected'));
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          this.offPong = null;
          reject(new Error('ping timed out'));
        }, 4000);
        const onPong = (msg) => {
          if (msg.t !== t) return;
          clearTimeout(timer);
          this.on('pong', function noop() {});
          resolve({ ok: true, latencyMs: Date.now() - t, engine: this.info?.engine, version: this.info?.serverVersion });
        };
        this._oncePong = onPong;
        const prev = this.listeners.pong || [];
        this.listeners.pong = [(msg) => {
          prev.forEach((fn) => fn(msg));
          onPong(msg);
        }];
      });
    }

    acceptWaveform(buffer) { this.acceptWaveformFloat(buffer.getChannelData(0), buffer.sampleRate); }

    acceptWaveformFloat(samples, rate) {
      if (this.removed || !samples?.length) return;
      const s = this.resample(samples, rate || this.sourceRate);
      if (!this.ready || !this.ws || this.ws.readyState !== 1) return;
      if (this.ws.bufferedAmount > protocol.MAX_BUFFERED_BYTES) {
        this.dropped += 1;
        return;
      }
      const pcm = protocol.floatToInt16(s);
      this.ws.send(protocol.encodeAudio('main', pcm));
    }

    // Used when several app streams are open; streamId is tagged in the frame.
    acceptStreamFloat(samples, rate, streamId) {
      if (this.removed || !samples?.length) return;
      const s = this.resample(samples, rate || this.sourceRate);
      if (!this.ready || !this.ws || this.ws.readyState !== 1) return;
      if (this.ws.bufferedAmount > protocol.MAX_BUFFERED_BYTES) {
        this.dropped += 1;
        return;
      }
      this.ws.send(protocol.encodeAudio(streamId || 'main', protocol.floatToInt16(s)));
    }

    resample(input, rate) {
      if (rate === RATE) return input;
      const ratio = rate / RATE;
      const out = [];
      let pos = this.resamplePos;
      let prev = this.lastInput;
      while (pos < input.length) {
        const i = Math.floor(pos);
        const frac = pos - i;
        const a = i - 1 < 0 ? prev : input[i - 1];
        const b = input[Math.min(i, input.length - 1)];
        out.push(a + (b - a) * frac);
        pos += ratio;
      }
      this.resamplePos = pos - input.length;
      this.lastInput = input[input.length - 1] || 0;
      return Float32Array.from(out);
    }

    remove() {
      this.removed = true;
      this.wanted = false;
      if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
      try { this.ws?.close(); } catch {}
      this.ws = null;
      this.ready = false;
    }
  }

  function readMessage(data) {
    if (typeof data === 'string') {
      try { return JSON.parse(data); } catch { return null; }
    }
    if (typeof Blob !== 'undefined' && data instanceof Blob) {
      return data.text().then((t) => { try { return JSON.parse(t); } catch { return null; } });
    }
    if (data && typeof data === 'object' && typeof data.toString === 'function' && !(data instanceof ArrayBuffer) && !ArrayBuffer.isView(data)) {
      try { return JSON.parse(String(data)); } catch { return null; }
    }
    return null;
  }

  function closeReason(ev) {
    if (ev?.code === 4001) return 'Authorization failed (check the auth token)';
    if (ev?.code === 4003) return 'Speech server is full';
    if (ev?.code === 4002) return ev.reason || 'Speech server rejected the connection';
    return ev?.reason || 'speech server disconnected';
  }

  async function testConnection({ url, token, engine, model, hints, timeoutMs = 20000 } = {}) {
    const started = Date.now();
    const client = new VoiceServerClient({ url, token: String(token || '').trim(), engine, model, hints, maxRetries: 0, openTimeoutMs: timeoutMs });
    try {
      const info = await Promise.race([
        client.start(),
        new Promise((_, reject) => setTimeout(() => reject(new Error(openTimeoutMessage(Boolean(client.ws && client.ws.readyState === 1)))), timeoutMs + 50))
      ]);
      let latencyMs = Date.now() - started;
      try {
        const ping = await client.ping();
        if (ping?.latencyMs != null) latencyMs = ping.latencyMs;
      } catch {}
      client.remove();
      return { ok: true, latencyMs, engine: info?.engine, version: info?.serverVersion || info?.version };
    } catch (error) {
      client.remove();
      return { ok: false, error: error?.message || String(error) };
    }
  }

  VoiceServerClient.testConnection = testConnection;
  VoiceServerClient.connectUrl = connectUrl;
  VoiceServerClient.openTimeoutMessage = openTimeoutMessage;
  VoiceServerClient.closeReason = closeReason;
  return VoiceServerClient;
});
