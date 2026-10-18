// Streaming wrapper around Whisper: energy-based VAD + short rolling windows.
// Same surface as the Vosk recognizer used by voice-triggers.js:
//   on('result'|'partialresult', fn), acceptWaveform(AudioBuffer), acceptWaveformFloat(samples, rate), remove()
// While someone is talking, the last few seconds are transcribed about once a second (partial results);
// when they pause, the whole utterance is transcribed once more (final result).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WhisperRecognizer = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const RATE = 16000;
  const FRAME = 480; // 30 ms

  class WhisperRecognizer {
    constructor(sourceRate, opts = {}) {
      this.sourceRate = sourceRate || RATE;
      this.transcribe = opts.transcribe; // async (Float32Array, optional) => { ok, text, skipped }
      this.partialEveryMs = opts.partialEveryMs ?? 1000;
      this.windowMs = opts.windowMs ?? 4000;
      this.silenceMs = opts.silenceMs ?? 450;
      this.maxUtteranceMs = opts.maxUtteranceMs ?? 8000;
      this.prerollMs = opts.prerollMs ?? 300;
      this.listeners = { result: [], partialresult: [] };
      this.pending = new Float32Array(0); // resampled samples not yet framed
      this.preroll = [];
      this.utterance = [];
      this.utteranceSamples = 0;
      this.inSpeech = false;
      this.silentFrames = 0;
      this.noiseFloor = 0.004;
      this.sinceLastPartial = 0;
      this.partialInFlight = false;
      this.removed = false;
      this.resamplePos = 0;
      this.lastInput = 0;
    }

    on(event, fn) { (this.listeners[event] ||= []).push(fn); }
    emit(event, text) { (this.listeners[event] || []).forEach((fn) => { try { fn(event === 'result' ? { result: { text } } : { result: { partial: text } }); } catch {} }); }
    setWords() {}
    remove() { this.removed = true; this.utterance = []; }

    acceptWaveform(buffer) { this.acceptWaveformFloat(buffer.getChannelData(0), buffer.sampleRate); }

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
        const b = input[i];
        out.push(a + (b - a) * frac);
        pos += ratio;
      }
      this.resamplePos = pos - input.length;
      this.lastInput = input[input.length - 1] || 0;
      return Float32Array.from(out);
    }

    acceptWaveformFloat(samples, rate) {
      if (this.removed || !samples?.length) return;
      const s = this.resample(samples, rate || this.sourceRate);
      const merged = new Float32Array(this.pending.length + s.length);
      merged.set(this.pending); merged.set(s, this.pending.length);
      let off = 0;
      while (off + FRAME <= merged.length) {
        this.processFrame(merged.subarray(off, off + FRAME));
        off += FRAME;
      }
      this.pending = merged.slice(off);
    }

    processFrame(frame) {
      let sum = 0;
      for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i];
      const rms = Math.sqrt(sum / frame.length);
      const threshold = Math.max(0.006, this.noiseFloor * 2.5);
      const speech = rms > threshold;
      if (!speech) this.noiseFloor = this.noiseFloor * 0.98 + rms * 0.02;
      const frameMs = (FRAME / RATE) * 1000;
      const copy = Float32Array.from(frame);

      if (!this.inSpeech) {
        this.preroll.push(copy);
        while (this.preroll.length * frameMs > this.prerollMs) this.preroll.shift();
        if (speech) {
          this.inSpeech = true;
          this.utterance = this.preroll.splice(0);
          this.utteranceSamples = this.utterance.length * FRAME;
          this.silentFrames = 0;
          this.sinceLastPartial = 0;
        }
        return;
      }

      this.utterance.push(copy);
      this.utteranceSamples += FRAME;
      this.sinceLastPartial += frameMs;
      this.silentFrames = speech ? 0 : this.silentFrames + 1;

      const utterMs = (this.utteranceSamples / RATE) * 1000;
      if (this.silentFrames * frameMs >= this.silenceMs || utterMs >= this.maxUtteranceMs) {
        this.finish(utterMs >= this.maxUtteranceMs);
      } else if (this.sinceLastPartial >= this.partialEveryMs) {
        this.sinceLastPartial = 0;
        this.partial();
      }
    }

    concat(frames) {
      const out = new Float32Array(frames.length * FRAME);
      frames.forEach((f, i) => out.set(f, i * FRAME));
      return out;
    }

    partial() {
      if (this.partialInFlight || !this.transcribe) return;
      const maxFrames = Math.ceil((this.windowMs / 1000) * RATE / FRAME);
      const audio = this.concat(this.utterance.slice(-maxFrames));
      this.partialInFlight = true;
      Promise.resolve(this.transcribe(audio, true))
        .then((res) => { if (!this.removed && res?.ok && res.text && this.inSpeech) this.emit('partialresult', res.text); })
        .catch(() => {})
        .finally(() => { this.partialInFlight = false; });
    }

    finish(continuing) {
      const audio = this.concat(this.utterance);
      // When an utterance is cut for length, keep the last second so a phrase on the boundary is not lost.
      const keep = continuing ? this.utterance.slice(-Math.ceil(RATE / FRAME)) : [];
      this.inSpeech = continuing;
      this.utterance = keep;
      this.utteranceSamples = keep.length * FRAME;
      this.silentFrames = 0;
      this.sinceLastPartial = 0;
      if (!this.transcribe) return;
      Promise.resolve(this.transcribe(audio, false))
        .then((res) => { if (!this.removed && res?.ok) this.emit('result', res.text || ''); })
        .catch(() => {});
    }

    retrieveFinalResult() { if (this.inSpeech) this.finish(false); }
  }

  return WhisperRecognizer;
});
