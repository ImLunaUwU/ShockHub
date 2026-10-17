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

  function matchesPhrase(text, phrase, matchMode = 'word') {
    const t = normalizeText(text);
    const p = normalizeText(phrase);
    if (!t || !p) return false;
    if (matchMode === 'contains') return t.includes(p);
    return ` ${t} `.includes(` ${p} `);
  }

  function findMatches(text, triggers = []) {
    return (Array.isArray(triggers) ? triggers : []).filter((trig) =>
      trig && trig.enabled !== false && matchesPhrase(text, trig.phrase, trig.matchMode)
    );
  }

  return { normalizeText, matchesPhrase, findMatches };
});
