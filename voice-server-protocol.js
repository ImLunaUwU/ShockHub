// Shared speech-server protocol helpers (client + server + tests).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.voiceServerProtocol = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const VERSION = 1;
  const DEFAULT_PORT = 47832;
  const STREAM_PATH = '/v1/stream';
  const AUDIO_TYPE = 1;
  const MAX_BUFFERED_BYTES = 256 * 1024;

  function isLoopbackBind(bind) {
    const b = String(bind || '').trim().toLowerCase();
    return b === '127.0.0.1' || b === '::1' || b === 'localhost' || b === '::ffff:127.0.0.1';
  }

  function normalizeServerUrl(raw) {
    let value = String(raw || '').trim();
    if (!value) return { ok: false, error: 'Enter a server address' };
    if (/^https:\/\//i.test(value)) value = 'wss://' + value.slice(8);
    else if (/^http:\/\//i.test(value)) value = 'ws://' + value.slice(7);
    else if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = 'ws://' + value;
    let url;
    try { url = new URL(value); } catch {
      return { ok: false, error: 'That does not look like a valid address (try host:port, or ws:// / wss://)' };
    }
    if (url.protocol !== 'ws:' && url.protocol !== 'wss:') {
      return { ok: false, error: 'Use a host:port, or ws:// / wss:// for a hosted server' };
    }
    if (!url.port && url.protocol === 'ws:') url.port = String(DEFAULT_PORT);
    if (!url.pathname || url.pathname === '/') url.pathname = STREAM_PATH;
    return { ok: true, url: url.toString(), parsed: url };
  }

  function encodeUtf8(text) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(String(text));
    return Uint8Array.from(Buffer.from(String(text), 'utf8'));
  }

  function decodeUtf8(bytes) {
    if (typeof TextDecoder !== 'undefined') return new TextDecoder().decode(bytes);
    return Buffer.from(bytes).toString('utf8');
  }

  function encodeAudio(streamId, int16) {
    const id = encodeUtf8(String(streamId || 'main'));
    if (id.length > 255) throw new Error('stream id too long');
    const src = int16 instanceof Uint8Array ? int16 : new Uint8Array(int16.buffer, int16.byteOffset, int16.byteLength);
    const out = new Uint8Array(2 + id.length + src.length);
    out[0] = AUDIO_TYPE;
    out[1] = id.length;
    out.set(id, 2);
    out.set(src, 2 + id.length);
    return out;
  }

  function asBytes(buf) {
    if (!buf) return null;
    if (buf instanceof Uint8Array) return buf;
    if (buf instanceof ArrayBuffer) return new Uint8Array(buf);
    if (Array.isArray(buf)) {
      const total = buf.reduce((n, p) => n + (p?.byteLength || p?.length || 0), 0);
      const out = new Uint8Array(total);
      let off = 0;
      for (const part of buf) {
        const bytes = part instanceof Uint8Array ? part : new Uint8Array(part);
        out.set(bytes, off);
        off += bytes.length;
      }
      return out;
    }
    if (typeof buf === 'object' && buf.buffer instanceof ArrayBuffer && Number.isInteger(buf.byteLength)) {
      return new Uint8Array(buf.buffer, buf.byteOffset || 0, buf.byteLength);
    }
    try { return new Uint8Array(buf); } catch { return null; }
  }

  // Int16Array requires a 2-byte aligned offset. A length-prefixed stream id
  // (or a WebSocket buffer sliced at an odd offset) can make PCM start on an
  // odd byte, so copy into a fresh buffer when the view would be unaligned.
  function int16FromPcm(pcm) {
    const even = pcm.byteLength - (pcm.byteLength % 2);
    if (even <= 0) return new Int16Array(0);
    if (pcm.byteOffset % 2 === 0) {
      return new Int16Array(pcm.buffer, pcm.byteOffset, even / 2);
    }
    const copy = new Uint8Array(even);
    copy.set(even === pcm.byteLength ? pcm : pcm.subarray(0, even));
    return new Int16Array(copy.buffer);
  }

  function decodeAudio(buf) {
    try {
      const data = asBytes(buf);
      if (!data || data.length < 2 || data[0] !== AUDIO_TYPE) return null;
      const idLen = data[1];
      if (idLen > 255 || data.length < 2 + idLen) return null;
      const pcmStart = 2 + idLen;
      if (data.length - pcmStart > MAX_BUFFERED_BYTES) return null;
      const streamId = decodeUtf8(data.subarray(2, pcmStart)) || 'main';
      const samples = int16FromPcm(data.subarray(pcmStart));
      return { streamId, samples };
    } catch {
      return null;
    }
  }

  function floatToInt16(float32) {
    const out = new Int16Array(float32.length);
    for (let i = 0; i < float32.length; i++) {
      const v = Math.max(-1, Math.min(1, float32[i]));
      out[i] = v < 0 ? Math.round(v * 32768) : Math.round(v * 32767);
    }
    return out;
  }

  function int16ToFloat(int16) {
    const out = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) out[i] = int16[i] / 32768;
    return out;
  }

  function splitTokens(value) {
    return String(value || '')
      .split(/[,\s]+/)
      .map((t) => t.trim())
      .filter(Boolean);
  }

  return {
    VERSION, DEFAULT_PORT, STREAM_PATH, AUDIO_TYPE, MAX_BUFFERED_BYTES,
    isLoopbackBind, normalizeServerUrl, splitTokens,
    encodeAudio, decodeAudio, floatToInt16, int16ToFloat
  };
});
