// Pure phrase-matching helpers for voice triggers (shared by renderer + tests).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.voiceMatcher = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  function normalizeText(value) {
    return String(value || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/['\u2019]/g, '')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()
      .replace(/\s+/g, ' ');
  }

  // Fuzzy tolerance levels: minimum similarity (0..1) for a near-miss to count.
  // strict  ~ spelling variants ("good gurl"), balanced ~ similar sounding ("could girl"), loose ~ rough guesses.
  const STRICTNESS = { exact: null, strict: 0.86, balanced: 0.76, loose: 0.66 };

  function levenshtein(a, b) {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[b.length];
  }

  function similarity(a, b) {
    const len = Math.max(a.length, b.length);
    return len ? 1 - levenshtein(a, b) / len : 1;
  }

  // Rough sound-alike key: groups consonants that are easily confused by speech recognition, drops vowels.
  const PHONETIC = { b: 'P', p: 'P', c: 'K', k: 'K', q: 'K', g: 'K', x: 'K', d: 'T', t: 'T', f: 'F', v: 'F',
    s: 'S', z: 'S', m: 'M', n: 'M', l: 'L', r: 'R', j: 'J', w: '', h: '', y: '' };
  function phoneticWord(word) {
    const w = word.replace(/ph/g, 'f').replace(/ck/g, 'k').replace(/th/g, 't').replace(/sh|ch/g, 'j');
    let out = /^[aeiou]/.test(w) ? 'A' : '';
    for (const c of w) {
      const code = PHONETIC[c];
      if (code === undefined || !code) continue;
      if (out[out.length - 1] !== code) out += code;
    }
    return out || w.slice(0, 1).toUpperCase();
  }
  function phonetic(text) {
    return text.split(' ').map(phoneticWord).join(' ');
  }

  function matchScore(text, phrase) {
    const t = normalizeText(text);
    const p = normalizeText(phrase);
    if (!t || !p) return 0;
    if (` ${t} `.includes(` ${p} `)) return 1;
    const words = t.split(' ');
    const k = p.split(' ').length;
    const pPhon = phonetic(p);
    const pJoined = p.replace(/ /g, '');
    let best = 0;
    for (let size = Math.max(1, k - 1); size <= k + 1; size++) {
      for (let i = 0; i + size <= words.length; i++) {
        const win = words.slice(i, i + size).join(' ');
        const charSim = Math.max(similarity(win, p), similarity(win.replace(/ /g, ''), pJoined));
        const phonSim = similarity(phonetic(win), pPhon);
        const score = (charSim + phonSim) / 2;
        if (score > best) best = score;
      }
    }
    return best;
  }

  function matchesPhrase(text, phrase, matchMode = 'word', strictness = 'exact') {
    const t = normalizeText(text);
    const p = normalizeText(phrase);
    if (!t || !p) return false;
    if (matchMode === 'contains' ? t.includes(p) : ` ${t} `.includes(` ${p} `)) return true;
    const min = STRICTNESS[strictness];
    // Very short phrases are too easy to hit by accident; keep them exact.
    if (min == null || p.replace(/ /g, '').length < 4) return false;
    return matchScore(t, p) >= min;
  }

  function findMatches(text, triggers = [], options = {}) {
    const fallback = STRICTNESS[options.strictness] !== undefined ? options.strictness : 'exact';
    return (Array.isArray(triggers) ? triggers : []).filter((trig) => {
      if (!trig || trig.enabled === false) return false;
      const level = STRICTNESS[trig.strictness] !== undefined ? trig.strictness : fallback;
      return matchesPhrase(text, trig.phrase, trig.matchMode, level);
    });
  }

  return { normalizeText, matchesPhrase, findMatches, matchScore, phonetic, STRICTNESS };
});
