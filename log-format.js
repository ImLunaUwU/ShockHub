// Pure helpers for displaying/exporting action log entries (renderer + tests).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.logFormat = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  function targetsOf(log) {
    if (Array.isArray(log?.targets) && log.targets.length) return log.targets;
    if (log?.shockerId == null && !log?.shockerName) return [];
    return [{ shockerId: log.shockerId, shockerName: log.shockerName, intensity: log.intensity, ok: true, error: null }];
  }

  function sourceLabel(source) {
    const raw = String(source || '');
    const s = raw.replace(/^(openshock|pishock)-/i, '');
    const voice = s.match(/^voice-trigger:(.*)$/i);
    if (voice) return `Voice "${voice[1]}"`;
    if (/emergencyStop/i.test(s)) return 'Emergency stop';
    if (/startHold|stopHold/i.test(s)) return 'VRChat';
    if (/^league/i.test(s)) return 'League';
    if (/^manual/i.test(s)) return 'Manual';
    if (/^resend/i.test(s)) return 'Resend';
    if (/controller\.trigger/i.test(s)) return 'Manual';
    return s || 'app';
  }

  function formatDuration(ms) {
    const n = Number(ms);
    if (!Number.isFinite(n)) return '-';
    const sec = n / 1000;
    return `${Number.isInteger(sec) ? sec : sec.toFixed(1)}s`;
  }

  function intensityText(log) {
    if (log?.type === 'Sound' || log?.type === 'Stop') return '';
    const vals = [...new Set(targetsOf(log).map((t) => t.intensity).filter((v) => v != null))];
    if (log?.intensity != null) return `${log.intensity}%`;
    if (vals.length === 1) return `${vals[0]}%`;
    if (vals.length > 1) return `${Math.min(...vals)}–${Math.max(...vals)}%`;
    return '';
  }

  function targetName(t) {
    return t.shockerName || t.shockerId || 'Unknown';
  }

  function summarizeLog(log, maxNames = 4) {
    const targets = targetsOf(log);
    const head = [log?.type || 'Unknown', intensityText(log), log?.type === 'Stop' ? '' : formatDuration(log?.duration)]
      .filter(Boolean).join(' ');
    let who;
    if (!targets.length) who = log?.shockerName || 'all';
    else if (targets.length === 1) who = targetName(targets[0]);
    else {
      const names = targets.slice(0, maxNames).map(targetName);
      const more = targets.length > maxNames ? `, +${targets.length - maxNames}` : '';
      who = `${targets.length} shockers (${names.join(', ')}${more})`;
    }
    const failed = targets.filter((t) => t.ok === false).length;
    const fail = failed ? ` [${failed} failed]` : '';
    return `${head} → ${who}${fail} · ${sourceLabel(log?.source)}`;
  }

  function searchText(log) {
    return [
      log?.type, log?.provider, log?.source, sourceLabel(log?.source), log?.timestamp, log?.shockerName, log?.shockerId,
      ...targetsOf(log).flatMap((t) => [t.shockerName, t.shockerId, t.ok === false ? `failed ${t.error || ''}` : ''])
    ].map((v) => String(v || '').toLowerCase()).join(' ');
  }

  return { targetsOf, sourceLabel, summarizeLog, searchText, intensityText, formatDuration };
});
