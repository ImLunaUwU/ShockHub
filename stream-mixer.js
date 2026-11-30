// Mix several capture streams into one mono session for recognition.
// Used so selected-app capture (multiple PIDs or apps) is fed to a single
// recognizer, the same way a single loopback or input device is.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.StreamMixer = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const RATE = 16000;

  function clampSample(v) {
    return v > 1 ? 1 : v < -1 ? -1 : v;
  }

  // Mix any number of equal-length (or shorter) float buffers into one frame.
  // Missing / short inputs are treated as silence. Sums are clamped.
  function mixFrame(parts, length) {
    const out = new Float32Array(length);
    if (!parts || !parts.length || length <= 0) return out;
    for (const part of parts) {
      if (!part || !part.length) continue;
      const n = part.length < length ? part.length : length;
      for (let i = 0; i < n; i++) out[i] += part[i];
    }
    for (let i = 0; i < length; i++) out[i] = clampSample(out[i]);
    return out;
  }

  function create(opts = {}) {
    const rate = opts.rate || RATE;
    const frameMs = opts.frameMs || 100;
    const frameSize = Math.max(1, Math.round(rate * frameMs / 1000));
    const onMixed = typeof opts.onMixed === 'function' ? opts.onMixed : () => {};
    const buffers = new Map();
    let timer = null;
    let stopped = false;

    function accept(streamId, samples) {
      if (stopped || !samples || !samples.length) return;
      const id = streamId || 'main';
      const incoming = samples instanceof Float32Array ? samples : Float32Array.from(samples);
      const prev = buffers.get(id);
      if (!prev || !prev.length) {
        buffers.set(id, incoming);
      } else {
        const next = new Float32Array(prev.length + incoming.length);
        next.set(prev);
        next.set(incoming, prev.length);
        buffers.set(id, next);
      }
      if (!timer && !stopped) timer = setInterval(flush, frameMs);
    }

    function flush() {
      if (stopped) return false;
      let maxLen = 0;
      for (const buf of buffers.values()) {
        if (buf.length > maxLen) maxLen = buf.length;
      }
      if (maxLen <= 0) return false;
      const take = maxLen >= frameSize ? frameSize : maxLen;
      const parts = [];
      for (const [id, buf] of buffers) {
        const n = buf.length < take ? buf.length : take;
        if (n > 0) parts.push(buf.subarray(0, n));
        if (buf.length > take) buffers.set(id, buf.subarray(take));
        else buffers.delete(id);
      }
      const mixed = mixFrame(parts, take);
      onMixed(mixed, rate);
      return true;
    }

    function stop() {
      stopped = true;
      if (timer) clearInterval(timer);
      timer = null;
      buffers.clear();
    }

    function pending() {
      let n = 0;
      for (const buf of buffers.values()) n += buf.length;
      return n;
    }

    return { accept, flush, stop, pending, frameSize, rate, frameMs };
  }

  return { create, mixFrame, RATE };
});
