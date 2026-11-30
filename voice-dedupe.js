// Deduplicate transcripts and trigger fires so one utterance produces one line
// and at most one fire, even if the same audio arrived on more than one stream
// or a final repeats a just-emitted final.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.voiceDedupe = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const TRANSCRIPT_WINDOW_MS = 2000;
  const FIRE_WINDOW_MS = 2000;

  function normalize(text) {
    return String(text || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  }

  function prune(list, now, windowMs) {
    while (list.length && now - list[0].at >= windowMs) list.shift();
  }

  function create(opts = {}) {
    const transcriptWindowMs = opts.transcriptWindowMs ?? TRANSCRIPT_WINDOW_MS;
    const fireWindowMs = opts.fireWindowMs ?? FIRE_WINDOW_MS;
    const finals = [];
    const fires = [];
    let lastPartial = '';

    function isRepeatPartial(text) {
      const norm = normalize(text);
      if (!norm) return true;
      return norm === lastPartial;
    }

    function rememberPartial(text) {
      lastPartial = normalize(text);
    }

    function shouldEmitFinal(text, now = Date.now()) {
      const norm = normalize(text);
      if (!norm) return false;
      prune(finals, now, transcriptWindowMs);
      if (finals.some((r) => r.norm === norm)) return false;
      finals.push({ norm, at: now });
      lastPartial = '';
      return true;
    }

    function shouldFire(triggerId, now = Date.now()) {
      const id = String(triggerId || '');
      if (!id) return false;
      prune(fires, now, fireWindowMs);
      if (fires.some((r) => r.id === id)) return false;
      fires.push({ id, at: now });
      return true;
    }

    function reset() {
      finals.length = 0;
      fires.length = 0;
      lastPartial = '';
    }

    return {
      normalize,
      isRepeatPartial,
      rememberPartial,
      shouldEmitFinal,
      shouldFire,
      reset,
      transcriptWindowMs,
      fireWindowMs
    };
  }

  return { create, normalize, TRANSCRIPT_WINDOW_MS, FIRE_WINDOW_MS };
});
