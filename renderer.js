const list = document.getElementById('shockers');

const leagueEnabled = document.getElementById('leagueEnabled');
const leagueSensitivity = document.getElementById('leagueSensitivity');
const leagueMinIntensity = document.getElementById('leagueMinIntensity');
const leagueMaxIntensity = document.getElementById('leagueMaxIntensity');
const leagueDuration = document.getElementById('leagueDuration');
const leagueMapping = document.getElementById('leagueMapping');
const leagueStart = document.getElementById('leagueStart');
const leagueStatus = document.getElementById('leagueStatus');
const leagueDebug = document.getElementById('leagueDebug');
const leagueSensitivityLabel = document.getElementById('leagueSensitivityLabel');
const leagueMinIntensityLabel = document.getElementById('leagueMinIntensityLabel');
const leagueMaxIntensityLabel = document.getElementById('leagueMaxIntensityLabel');
const intensity = document.getElementById('intensity');
const duration = document.getElementById('duration');
const intensityValue = document.getElementById('intensityValue');
const durationValue = document.getElementById('durationValue');
const provider = document.getElementById('provider');
const openshockConfig = document.getElementById('openshockConfig');
const pishockConfig = document.getElementById('pishockConfig');
const safetyModal = document.getElementById('safetyModal');
const safetyAcknowledgeCheckbox = document.getElementById('safetyAcknowledgeCheckbox');
const safetyAcceptButton = document.getElementById('safetyAcceptButton');
const safetyDeclineButton = document.getElementById('safetyDeclineButton');
const apiKeyInput = document.getElementById('apiKey');
const pishockUsernameInput = document.getElementById('pishockUsername');
const pishockApiKeyInput = document.getElementById('pishockApiKey');
const pishockScriptNameInput = document.getElementById('pishockScriptName');
const pishockShareCodesInput = document.getElementById('pishockShareCodes');

const DEFAULT_LEAGUE_CONFIG = {
  enabled: false,
  threshold: 12,
  interval: 250,
  minIntensity: 1,
  maxIntensity: 100,
  duration: 300,
  cooldownMs: 500,
  targetShockerIds: []
};

const DEFAULT_VOICE_TRIGGER = {
  phrase: '',
  enabled: true,
  matchMode: 'word',
  strictness: '',
  action: 'Vibrate',
  intensity: 20,
  duration: 1000,
  cooldownMs: 3000,
  targetShockerIds: []
};

const DEFAULT_VOICE_CONFIG = {
  enabled: false,
  source: 'loopback',
  deviceId: '',
  appKeys: [],
  engine: 'whisper',
  useServer: false,
  serverAddress: '127.0.0.1:47832',
  serverToken: '',
  serverFallback: true,
  strictness: 'balanced',
  triggers: [
    { ...DEFAULT_VOICE_TRIGGER, id: 'default-good-girl', phrase: 'good girl', action: 'Vibrate', intensity: 20, duration: 1000 }
  ]
};

function normalizeVoiceServerConfig(cfg) {
  const next = { ...cfg };
  if (next.engine === 'server') {
    next.useServer = true;
    next.engine = 'whisper';
  }
  next.engine = next.engine === 'vosk' ? 'vosk' : 'whisper';
  next.useServer = Boolean(next.useServer);
  if (!next.serverAddress && next.serverUrl) next.serverAddress = next.serverUrl;
  next.serverAddress = next.serverAddress || '127.0.0.1:47832';
  if (next.serverFallback === 'none') next.serverFallback = false;
  else if (typeof next.serverFallback === 'string') next.serverFallback = true;
  else if (next.serverFallback == null) next.serverFallback = true;
  else next.serverFallback = Boolean(next.serverFallback);
  return next;
}

const DEFAULT_PISHOCK_CONFIG = {
  username: '',
  apiKey: '',
  scriptName: 'ShockHub',
  shareCodes: []
};


let shockers = [];
let selected = new Set();
let allActionLogs = [];
let visibleActionLogs = [];
let lastLogSignature = '';
let allDebugConsoleLogs = [];
let lastDebugConsoleSignature = '';
let controlActionInFlight = false;
let controlInputsBound = false;
let unsavedWatchersBound = false;
let statusTimer = null;
let configAutoSaveTimer = null;
let vrAutoSaveTimer = null;
let safetyBindingsAttached = false;

const CONTROL_PRESETS = {
  light: { intensity: 15, duration: 0.3 },
  medium: { intensity: 35, duration: 0.8 },
  heavy: { intensity: 60, duration: 1.5 }
};

const logsUiState = {
  query: '',
  type: 'All'
};

function setStatus(message, isError = false, durationMs = 2800) {
  const el = document.getElementById('qolStatus');
  if (!el) return;
  el.textContent = message || '';
  el.classList.toggle('error', Boolean(isError));
  el.classList.toggle('visible', Boolean(message));

  if (statusTimer) {
    clearTimeout(statusTimer);
    statusTimer = null;
  }

  if (message && durationMs > 0) {
    statusTimer = setTimeout(() => {
      el.textContent = '';
      el.classList.remove('error');
      el.classList.remove('visible');
      statusTimer = null;
    }, durationMs);
  }
}

function logDebug(message, data) {
  if (data === undefined) {
    console.debug(`[debug] ${message}`);
    return;
  }
  let payload = '';
  try {
    payload = JSON.stringify(data);
  } catch {
    payload = String(data);
  }
  console.debug(`[debug] ${message} ${payload}`);
}

function scheduleConfigAutoSave() {
  if (configAutoSaveTimer) clearTimeout(configAutoSaveTimer);
  configAutoSaveTimer = setTimeout(() => {
    saveConfig(true);
    configAutoSaveTimer = null;
  }, 350);
}

function scheduleVRAutoSave() {
  if (vrAutoSaveTimer) clearTimeout(vrAutoSaveTimer);
  vrAutoSaveTimer = setTimeout(() => {
    saveVR(true);
    vrAutoSaveTimer = null;
  }, 350);
}

let controlPicker = null;
function renderControlPicker() {
  const el = document.getElementById('controlPicker');
  if (!el || !window.ShockerPicker) return;
  controlPicker ||= window.ShockerPicker.create(el, {
    emptyMeansAll: false,
    onChange: (ids) => {
      selected = new Set(ids);
      render();
      persistSelectedShockers();
    }
  });
  controlPicker.setShockers(shockers, currentProvider());
  controlPicker.setSelected([...selected]);
}

function updateSelectedCount() {
  controlPicker?.setSelected([...selected]);
}

function setControlButtonsDisabled(disabled) {
  document.querySelectorAll('[data-control-action]').forEach((button) => {
    button.disabled = disabled;
  });
}

function hasSafetyAcknowledged() {
  return Boolean(appConfig?.safety?.accepted);
}

function showSafetyModal() {
  if (!safetyModal) return;
  safetyModal.style.display = 'grid';
  document.body.classList.add('safety-lock');
  if (safetyAcknowledgeCheckbox) safetyAcknowledgeCheckbox.checked = false;
  if (safetyAcceptButton) safetyAcceptButton.disabled = true;
}

function hideSafetyModal() {
  if (!safetyModal) return;
  safetyModal.style.display = 'none';
  document.body.classList.remove('safety-lock');
}

async function acceptSafetyTerms() {
  appConfig.safety = {
    accepted: true,
    acceptedAt: new Date().toISOString(),
    version: 1
  };
  await window.api.setConfig(appConfig);
  hideSafetyModal();
  setStatus('Safety terms accepted.');
}

function bindSafetyModal() {
  if (safetyBindingsAttached) return;
  if (!safetyModal || !safetyAcknowledgeCheckbox || !safetyAcceptButton || !safetyDeclineButton) return;

  safetyAcknowledgeCheckbox.addEventListener('change', () => {
    safetyAcceptButton.disabled = !safetyAcknowledgeCheckbox.checked;
  });

  safetyAcceptButton.addEventListener('click', async () => {
    if (!safetyAcknowledgeCheckbox.checked) return;
    await acceptSafetyTerms();
  });

  safetyDeclineButton.addEventListener('click', () => {
    window.close();
  });

  safetyBindingsAttached = true;
}

function extractErrorMessage(error) {
  if (!error) return 'Unknown error';
  if (typeof error === 'string') return error;
  if (error.message) return error.message;
  return 'Unknown error';
}

async function runControlAction(task) {
  if (!hasSafetyAcknowledged()) {
    showSafetyModal();
    setStatus('Accept safety terms before sending actions.', true, 4200);
    return false;
  }

  if (controlActionInFlight) {
    setStatus('Action already in progress…', true);
    logDebug('Control action blocked: already in flight');
    return false;
  }

  controlActionInFlight = true;
  setControlButtonsDisabled(true);
  try {
    await task();
    logDebug('Control action executed');
    return true;
  } catch (error) {
    console.error('[debug] Control action failed', error);
    setStatus(`Action failed: ${extractErrorMessage(error)}`, true, 4500);
    return false;
  } finally {
    controlActionInFlight = false;
    setControlButtonsDisabled(false);
  }
}

function persistSelectedShockers() {
  appConfig.ui ??= {};
  appConfig.ui.selectedShockerIds = [...selected];
  return window.api.setConfig(appConfig);
}

function clampValue(value, min, max, fallback, decimals = 0) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  const clamped = Math.max(min, Math.min(max, parsed));
  if (decimals <= 0) return Math.round(clamped);
  return Number(clamped.toFixed(decimals));
}

function syncControlInputsFromSliders() {
  if (intensityValue) intensityValue.value = intensity.value;
  if (durationValue) durationValue.value = Number(duration.value).toFixed(1);
}

function syncControlSlidersFromInputs() {
  const nextIntensity = clampValue(intensityValue?.value, 1, 100, Number(intensity.value) || 20);
  const nextDuration = clampValue(durationValue?.value, 0.1, 60, Number(duration.value) || 0.3, 1);
  intensity.value = String(nextIntensity);
  duration.value = String(nextDuration);
  syncControlInputsFromSliders();
}

function applyControlPreset(name) {
  const preset = CONTROL_PRESETS[name];
  if (!preset) return;
  intensity.value = String(preset.intensity);
  duration.value = String(Number(preset.duration).toFixed(1));
  syncControlInputsFromSliders();
  setStatus(`Applied ${name} preset.`);
}

function formatDurationDisplay(rawDurationMs) {
  const durationMs = Number(rawDurationMs);
  if (!Number.isFinite(durationMs)) return '-';
  if (durationMs >= 1000) {
    const seconds = durationMs / 1000;
    return `${Number(seconds.toFixed(1))}s`;
  }
  return `${Math.round(durationMs)}ms`;
}

function formatLogTimestamp(rawTimestamp) {
  const when = new Date(rawTimestamp);
  if (Number.isNaN(when.getTime())) return String(rawTimestamp || '');

  const yyyy = String(when.getFullYear());
  const mm = String(when.getMonth() + 1).padStart(2, '0');
  const dd = String(when.getDate()).padStart(2, '0');
  const hh = String(when.getHours()).padStart(2, '0');
  const mi = String(when.getMinutes()).padStart(2, '0');
  const ss = String(when.getSeconds()).padStart(2, '0');

  return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss}`;
}

function currentProvider() {
  return (provider?.value || appConfig?.provider || 'openshock') === 'pishock' ? 'pishock' : 'openshock';
}

function parseShareCodes(value) {
  return String(value || '')
    .split(/[\n,;\s]+/g)
    .map(v => v.trim().toUpperCase())
    .filter(Boolean);
}

function updateProviderUi() {
  const isPiShock = currentProvider() === 'pishock';
  if (openshockConfig) openshockConfig.style.display = isPiShock ? 'none' : '';
  if (pishockConfig) pishockConfig.style.display = isPiShock ? '' : 'none';
}

function toggleApiKeyVisibility() {
  const isPiShock = currentProvider() === 'pishock';
  const input = isPiShock ? pishockApiKeyInput : apiKeyInput;
  const toggle = document.getElementById(isPiShock ? 'pishockApiKeyToggle' : 'apiKeyToggle');
  if (!input || !toggle) return;
  const nextType = input.type === 'password' ? 'text' : 'password';
  input.type = nextType;
  toggle.textContent = nextType === 'password' ? 'Show' : 'Hide';
}

async function copyApiKey() {
  const input = currentProvider() === 'pishock' ? pishockApiKeyInput : apiKeyInput;
  if (!input) return;
  const value = input.value?.trim();
  if (!value) {
    setStatus('No API key to copy.', true);
    return;
  }
  try {
    await navigator.clipboard.writeText(value);
    setStatus('API key copied.');
  } catch {
    setStatus('Clipboard write failed.', true);
  }
}

async function testApiKey() {
  const mode = currentProvider();
  let payload;

  if (mode === 'pishock') {
    payload = {
      provider: 'pishock',
      username: pishockUsernameInput?.value?.trim() || '',
      apiKey: pishockApiKeyInput?.value?.trim() || '',
      scriptName: pishockScriptNameInput?.value?.trim() || 'ShockHub',
      shareCodes: parseShareCodes(pishockShareCodesInput?.value || '')
    };

    if (!payload.username || !payload.apiKey || payload.shareCodes.length === 0) {
      setStatus('Enter PiShock username, API key, and at least one share code.', true);
      return;
    }
  } else {
    payload = {
      provider: 'openshock',
      apiKey: apiKeyInput?.value?.trim() || ''
    };

    if (!payload.apiKey) {
      setStatus('Enter an API key first.', true);
      return;
    }
  }

  setStatus('Testing provider connection...', false, 0);
  const result = await window.api.testApiKey(payload);
  if (result?.ok) {
    const count = Number(result.shockerCount) || 0;
    setStatus(`Connection valid (${count} ${count === 1 ? 'shocker' : 'shockers'} found).`);
  } else {
    setStatus('Connection test failed. Check credentials and try again.', true);
  }
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatActionLog(log) {
  const timestamp = formatLogTimestamp(log.timestamp);
  const providerName = resolveLogProvider(log);
  const lf = window.logFormat;
  const targets = lf.targetsOf(log);
  const failed = targets.filter((t) => t.ok === false);
  const intensityLabel = lf.intensityText(log);
  const head = [log.type || 'Unknown', intensityLabel, log.type === 'Stop' ? '' : lf.formatDuration(log.duration)]
    .filter(Boolean).join(' ');

  let who;
  if (!targets.length) who = escapeHtml(log.shockerName || 'all');
  else if (targets.length === 1) who = escapeHtml(targets[0].shockerName || targets[0].shockerId || 'Unknown');
  else {
    const names = targets.slice(0, 3).map((t) => t.shockerName || t.shockerId || 'Unknown');
    who = `${targets.length} shockers <span class="muted">(${escapeHtml(names.join(', '))}${targets.length > 3 ? `, +${targets.length - 3}` : ''})</span>`;
  }

  const details = targets.length > 1 || failed.length
    ? `<details class="log-targets"${failed.length ? ' open' : ''}>
        <summary>${targets.length} target${targets.length === 1 ? '' : 's'}${failed.length ? ` • <span class="log-fail">${failed.length} failed</span>` : ''}</summary>
        <ul>${targets.map((t) => `
          <li class="${t.ok === false ? 'log-fail' : ''}">
            ${t.ok === false ? '✖' : '✔'} ${escapeHtml(t.shockerName || t.shockerId || 'Unknown')}
            ${t.intensity != null && log.type !== 'Sound' && log.type !== 'Stop' ? `<span class="muted">${escapeHtml(t.intensity)}%</span>` : ''}
            ${t.error ? `<span class="muted">— ${escapeHtml(t.error)}</span>` : ''}
          </li>`).join('')}</ul>
      </details>`
    : '';

  return `
    <div><strong>${escapeHtml(head)}</strong> → ${who}${failed.length ? ` <span class="log-fail">(${failed.length} failed)</span>` : ''}</div>
    <div class="meta">
      <span class="meta-item log-time">${escapeHtml(timestamp)}</span>
      <span class="meta-item">${escapeHtml(lf.sourceLabel(log.source))}</span>
      <span class="meta-item">${escapeHtml(providerName)}</span>
    </div>
    ${details}
  `;
}

function logExportLine(log) {
  return JSON.stringify({ summary: window.logFormat.summarizeLog(log, 50), ...log });
}

function resolveLogProvider(log) {
  const explicit = String(log?.provider || '').toLowerCase();
  if (explicit === 'pishock' || explicit === 'openshock') return explicit;

  const source = String(log?.source || '').toLowerCase();
  if (source.startsWith('pishock')) return 'pishock';
  if (source.startsWith('openshock')) return 'openshock';
  return 'unknown';
}

function canResendLog(log) {
  const type = String(log?.type || '');
  const ids = window.logFormat.targetsOf(log).map((t) => t.shockerId);
  const hasTarget = ids.length > 0 && ids.every((id) => typeof id === 'string' && id.trim().length > 0);
  if (!hasTarget) return false;
  return ['Shock', 'Vibrate', 'Sound', 'Stop'].includes(type);
}

function normalizeLogForSearch(log) {
  return window.logFormat.searchText(log);
}

function getFilteredLogs() {
  const query = logsUiState.query.trim().toLowerCase();
  return allActionLogs.filter(log => {
    if (logsUiState.type !== 'All' && log.type !== logsUiState.type) return false;
    if (!query) return true;
    return normalizeLogForSearch(log).includes(query);
  });
}

function makeLogSignature(logs) {
  return logs.map(log => `${log.timestamp}|${log.type}|${log.provider}|${log.shockerId}|${log.duration}`).join('\n');
}

async function renderActionLogs(options = {}) {
  const { refresh = true, force = false } = options;
  const container = document.getElementById('logsList');
  const countEl = document.getElementById('logsCount');
  if (!container) return;

  if (refresh) {
    const logs = await window.api.getActionLogs();
    const normalized = Array.isArray(logs) ? logs : [];
    const signature = makeLogSignature(normalized);
    if (!force && signature === lastLogSignature) return;
    allActionLogs = normalized;
    lastLogSignature = signature;
  }

  const filteredLogs = getFilteredLogs();
  visibleActionLogs = filteredLogs;
  const count = allActionLogs.length;
  if (countEl) {
    const visible = filteredLogs.length;
    const entryText = `${count} ${count === 1 ? 'entry' : 'entries'}`;
    const visibleText = visible === count ? '' : ` • ${visible} visible`;
    countEl.textContent = `(${entryText}${visibleText})`;
  }

  if (!filteredLogs.length) {
    container.innerHTML = allActionLogs.length
      ? '<div class="empty">No logs match the current filters.</div>'
      : '<div class="empty">No actions logged yet.</div>';
    return;
  }

  container.innerHTML = '';
  filteredLogs.forEach((log, index) => {
    const row = document.createElement('div');
    row.className = `log ${log.type || ''}`;
    const resendDisabled = canResendLog(log) ? '' : 'disabled';
    row.innerHTML = `
      <div class="log-main">${formatActionLog(log)}</div>
      <div class="log-actions">
        <button class="secondary" onclick="copyLogEntry(${index})">Copy</button>
        <button class="secondary" onclick="resendLogEntry(${index})" ${resendDisabled}>Resend</button>
      </div>
    `;
    container.appendChild(row);
  });
}

async function copyLogEntry(index) {
  const log = visibleActionLogs[index];
  if (!log) return;
  try {
    await navigator.clipboard.writeText(logExportLine(log));
    setStatus('Copied log entry.');
  } catch {
    setStatus('Clipboard write failed.', true);
  }
}

async function resendLogEntry(index) {
  const log = visibleActionLogs[index];
  if (!log || !canResendLog(log)) {
    setStatus('This log entry cannot be resent.', true);
    return;
  }

  const duration = Number.isFinite(Number(log.duration)) ? Number(log.duration) : 300;
  const targets = window.logFormat.targetsOf(log);

  const executed = await runControlAction(async () => {
    await window.api.control(targets.map((t) => ({
      id: t.shockerId,
      type: log.type,
      intensity: Number.isFinite(Number(t.intensity)) ? Number(t.intensity) : 0,
      duration,
      exclusive: true,
      source: 'resend'
    })));
  });

  if (!executed) return;

  setStatus(`Resent ${log.type} to ${targets.length === 1 ? (targets[0].shockerName || targets[0].shockerId) : `${targets.length} shockers`}.`);
  await renderActionLogs({ refresh: true, force: true });
}

async function clearActionLogs() {
  await window.api.clearActionLogs();
  setStatus('Cleared action logs.');
  await renderActionLogs({ refresh: true, force: true });
}

async function copyVisibleLogs() {
  const rows = getFilteredLogs();
  if (!rows.length) {
    setStatus('No visible logs to copy.', true);
    return;
  }

  const text = rows.map(logExportLine).join('\n');
  try {
    await navigator.clipboard.writeText(text);
    setStatus(`Copied ${rows.length} visible ${rows.length === 1 ? 'log' : 'logs'}.`);
  } catch {
    setStatus('Clipboard write failed.', true);
  }
}

async function exportVisibleLogs() {
  const rows = getFilteredLogs();
  if (!rows.length) {
    setStatus('No visible logs to export.', true);
    return;
  }

  const content = rows.map(logExportLine).join('\n') + '\n';
  const result = await window.api.exportActionLogs({
    content,
    defaultName: 'actions-export.log'
  });

  if (result?.ok) {
    setStatus(`Exported ${rows.length} log entries.`);
  }
}

function formatDebugConsoleLog(log) {
  const timestamp = formatLogTimestamp(log.timestamp);
  const level = String(log.level || 'log').toLowerCase();
  const origin = String(log.origin || 'main').toLowerCase();
  const parsed = splitDebugMessage(log.message);
  const repeat = Number(log.repeatCount) || 1;
  const repeatMarkup = repeat > 1 ? `<span class="debug-repeat">x${repeat}</span>` : '';

  return `
    <div class="debug-head">
      <span class="debug-level ${escapeHtml(level)}">${escapeHtml(level.toUpperCase())}${repeatMarkup}</span>
      <span class="debug-origin">${escapeHtml(origin)}</span>
      <span class="debug-time">${escapeHtml(timestamp)}</span>
    </div>
    <div class="debug-message">${escapeHtml(parsed.message)}</div>
    ${parsed.location ? `<div class="debug-location">${escapeHtml(parsed.location)}</div>` : ''}
  `;
}

function getCondensedDebugConsoleLogs() {
  if (!Array.isArray(allDebugConsoleLogs) || !allDebugConsoleLogs.length) return [];

  const condensed = [];
  allDebugConsoleLogs.forEach((entry) => {
    const key = `${entry.level}|${entry.origin}|${entry.message}`;
    const last = condensed[condensed.length - 1];
    if (last && last._key === key) {
      last.repeatCount += 1;
      return;
    }

    condensed.push({
      ...entry,
      repeatCount: 1,
      _key: key
    });
  });

  return condensed.map(({ _key, ...item }) => item);
}

function splitDebugMessage(rawMessage) {
  const full = String(rawMessage || '').trim();
  const match = full.match(/^(.*)\s+\(([^()]+(?::\d+)?)\)$/s);
  if (!match) return { message: full, location: '' };

  const message = String(match[1] || '').trim();
  const locationRaw = String(match[2] || '').trim();
  return {
    message,
    location: formatDebugLocation(locationRaw)
  };
}

function formatDebugLocation(locationRaw) {
  if (!locationRaw) return '';

  if (locationRaw.startsWith('file:///')) {
    const noScheme = locationRaw.replace('file:///', '');
    const decoded = decodeURIComponent(noScheme);
    const normalized = decoded.replaceAll('\\', '/');
    const parts = normalized.split('/').filter(Boolean);
    const tail = parts.slice(-2).join('/');
    return tail || normalized;
  }

  return locationRaw;
}

function makeDebugConsoleSignature(logs) {
  return logs.map((log) => `${log.timestamp}|${log.level}|${log.origin}|${log.message}`).join('\n');
}

async function renderDebugLogs(options = {}) {
  const { refreshConsole = true, force = false } = options;
  const consoleContainer = document.getElementById('debugConsoleList');
  const countsEl = document.getElementById('debugCounts');
  if (!consoleContainer) return;

  if (refreshConsole) {
    const logs = await window.api.getDebugLogs();
    const normalized = Array.isArray(logs) ? logs : [];
    const signature = makeDebugConsoleSignature(normalized);
    if (force || signature !== lastDebugConsoleSignature) {
      allDebugConsoleLogs = normalized;
      lastDebugConsoleSignature = signature;
    }
  }

  if (countsEl) {
    const condensedCount = getCondensedDebugConsoleLogs().length;
    countsEl.textContent = `(console ${condensedCount})`;
  }

  const visibleLogs = getCondensedDebugConsoleLogs();

  if (!visibleLogs.length) {
    consoleContainer.innerHTML = '<div class="empty">No console logs yet.</div>';
  } else {
    consoleContainer.innerHTML = '';
    visibleLogs.forEach((log) => {
      const row = document.createElement('div');
      row.className = 'debug-log';
      row.innerHTML = formatDebugConsoleLog(log);
      consoleContainer.appendChild(row);
    });
  }
}

async function clearDebugConsoleLogs() {
  await window.api.clearDebugLogs();
  setStatus('Cleared debug console logs.');
  await renderDebugLogs({ refreshConsole: true, force: true });
}

async function copyDebugLogs() {
  const consoleText = getCondensedDebugConsoleLogs().map((log) => JSON.stringify(log)).join('\n');
  const output = [
    '# Console Logs',
    consoleText || '(none)',
    ''
  ].join('\n');

  try {
    await navigator.clipboard.writeText(output);
    setStatus('Copied debug logs.');
  } catch {
    setStatus('Clipboard write failed.', true);
  }
}

async function exportDebugLogs() {
  const consoleText = getCondensedDebugConsoleLogs().map((log) => JSON.stringify(log)).join('\n');
  const content = [
    '# Console Logs',
    consoleText || '(none)',
    ''
  ].join('\n');

  const result = await window.api.exportActionLogs({
    content,
    defaultName: 'debug-export.log'
  });

  if (result?.ok) {
    setStatus('Exported debug logs.');
  }
}

async function exportConfigFile() {
  setStatus('Reminder: exported config includes your API key.', true, 4200);
  const result = await window.api.exportConfig();
  if (result?.ok) setStatus('Config exported.');
}

async function importConfigFile() {
  const result = await window.api.importConfig();
  if (!result?.ok) return;
  location.reload();
}

async function resetConfigFile() {
  if (!confirm('Reset config to defaults?')) return;
  await window.api.resetConfig();
  location.reload();
}

async function resetSafetyWarning() {
  if (!confirm('Require safety acknowledgment again?')) return;

  appConfig.safety = {
    accepted: false,
    acceptedAt: null,
    version: 1
  };

  await window.api.setConfig(appConfig);
  showSafetyModal();
  setStatus('Safety warning reset. Acceptance is now required.', true, 4200);
}

/* ===== Load ===== */
let appConfig = {};

async function load() {
  await loadAppConfig();
  logDebug('App config loaded', { provider: appConfig.provider, activeTab: appConfig?.ui?.activeTab });
  bindSafetyModal();

  if (!hasSafetyAcknowledged()) {
    showSafetyModal();
  } else {
    hideSafetyModal();
  }

  if (!controlInputsBound) {
    intensity?.addEventListener('input', syncControlInputsFromSliders);
    duration?.addEventListener('input', syncControlInputsFromSliders);
    intensityValue?.addEventListener('change', syncControlSlidersFromInputs);
    durationValue?.addEventListener('change', syncControlSlidersFromInputs);
    controlInputsBound = true;
  }

  if (!unsavedWatchersBound) {
    apiKey?.addEventListener('input', () => {
      scheduleConfigAutoSave();
    });
    provider?.addEventListener('change', async () => {
      updateProviderUi();
      await saveConfig(true);
      await refreshShockers(true);
      logDebug('Provider changed', { provider: currentProvider() });
    });
    pishockUsernameInput?.addEventListener('input', () => {
      scheduleConfigAutoSave();
    });
    pishockApiKeyInput?.addEventListener('input', () => {
      scheduleConfigAutoSave();
    });
    pishockScriptNameInput?.addEventListener('input', () => {
      scheduleConfigAutoSave();
    });
    pishockShareCodesInput?.addEventListener('input', () => {
      scheduleConfigAutoSave();
    });
    vrPrefix?.addEventListener('input', () => {
      scheduleVRAutoSave();
    });
    vrEnabled?.addEventListener('change', () => {
      saveVR(true);
    });
    unsavedWatchersBound = true;
  }

  syncControlInputsFromSliders();

  // ---- Global config ----
  provider.value = appConfig.provider || 'openshock';
  apiKey.value = appConfig.apiKey || '';
  if (apiKeyInput) apiKeyInput.type = 'password';
  const apiToggle = document.getElementById('apiKeyToggle');
  if (apiToggle) apiToggle.textContent = 'Show';
  if (pishockUsernameInput) pishockUsernameInput.value = appConfig.pishock?.username || '';
  if (pishockApiKeyInput) pishockApiKeyInput.value = appConfig.pishock?.apiKey || '';
  if (pishockScriptNameInput) pishockScriptNameInput.value = appConfig.pishock?.scriptName || 'ShockHub';
  if (pishockShareCodesInput) pishockShareCodesInput.value = (appConfig.pishock?.shareCodes || []).join('\n');
  if (pishockApiKeyInput) pishockApiKeyInput.type = 'password';
  const pishockToggle = document.getElementById('pishockApiKeyToggle');
  if (pishockToggle) pishockToggle.textContent = 'Show';
  updateProviderUi();
  vrEnabled.checked = appConfig.vrchat?.enabled || false;
  vrPrefix.value = appConfig.vrchat?.prefix || 'openshock';

  // ---- League of Legends config ----
  leagueEnabled.checked = appConfig.leagueOfLegends?.enabled || false;
  leagueSensitivity.value = appConfig.leagueOfLegends?.threshold || 12;
  leagueMinIntensity.value = appConfig.leagueOfLegends?.minIntensity || 1;
  leagueMaxIntensity.value = appConfig.leagueOfLegends?.maxIntensity || 100;
  leagueDuration.value = appConfig.leagueOfLegends?.duration || 300;
  leagueSensitivityLabel.textContent = leagueSensitivity.value;
  leagueMinIntensityLabel.textContent = leagueMinIntensity.value;
  leagueMaxIntensityLabel.textContent = leagueMaxIntensity.value;

  leagueSensitivity.oninput = () => {
    leagueSensitivityLabel.textContent = leagueSensitivity.value;
  };
  leagueMinIntensity.oninput = () => {
    leagueMinIntensityLabel.textContent = leagueMinIntensity.value;
  };
  leagueMaxIntensity.oninput = () => {
    leagueMaxIntensityLabel.textContent = leagueMaxIntensity.value;
  };

  [
    leagueSensitivity,
    leagueMinIntensity,
    leagueMaxIntensity,
    leagueDuration
  ].forEach((el) => {
    el.onchange = () => saveLeague();
  });

  leagueEnabled.onchange = async () => {
    if (leagueEnabled.checked) {
      try {
        await window.leagueOfLegends?.start();
        leagueStart.textContent = 'Stop Hook';
        if (leagueStatus) leagueStatus.textContent = 'hooked';
        await saveLeague();
      } catch (err) {
        if (leagueStatus) leagueStatus.textContent = 'hook failed';
      }
    } else {
      window.leagueOfLegends?.stop();
      leagueStart.textContent = 'Start Hook';
      if (leagueStatus) leagueStatus.textContent = 'not hooked';
      await saveLeague();
    }
  };

  leagueStart.onclick = async () => {
    if (leagueStart.textContent === 'Start Hook') {
      try {
        await window.leagueOfLegends?.start();
        leagueEnabled.checked = true;
        leagueStart.textContent = 'Stop Hook';
        if (leagueStatus) leagueStatus.textContent = 'hooked';
        await saveLeague();
      } catch (err) {
        if (leagueStatus) leagueStatus.textContent = 'hook failed';
      }
    } else {
      window.leagueOfLegends?.stop();
      leagueEnabled.checked = false;
      leagueStart.textContent = 'Start Hook';
      if (leagueStatus) leagueStatus.textContent = 'not hooked';
      await saveLeague();
    }
  };

  window.leagueOfLegends?.onDebug((sample) => {
    if (!sample) return;

    if (leagueDebug) {
      if (!sample.ok) {
        leagueDebug.textContent = sample.message || 'waiting for game data...';
      } else {
        const ratio = Number(sample.healthPercent || 0);
        const summoner = sample.summoner || 'Unknown';
        const drop = Number(sample.dropPercent || 0);
        const marker = sample.triggered ? ' • triggered' : '';
        leagueDebug.textContent = `${summoner} • health: ${ratio.toFixed(1)}% • drop: ${drop.toFixed(1)}% (threshold ${sample.threshold}%)${marker}`;
      }
    }

    if (leagueStatus) {
      if (sample.ok) {
        leagueStatus.textContent = 'hooked';
      } else if (leagueEnabled.checked) {
        leagueStatus.textContent = 'waiting for game';
      }
    }
  });

  await refreshShockers(true);
  restoreGameCollapse();
  await refreshOscStatus();
  await renderActionLogs();
  await activateTab(appConfig.ui.activeTab || 'control', false);

  if (leagueEnabled.checked) {
    if (leagueStatus) leagueStatus.textContent = 'hooked';
    leagueStart.textContent = 'Stop Hook';
  } else {
    if (leagueStatus) leagueStatus.textContent = 'not hooked';
    leagueStart.textContent = 'Start Hook';
    if (leagueDebug) {
      leagueDebug.textContent = 'waiting for game data...';
    }
  }

  initVoiceUi();

  if (window.leagueOfLegends) {
    try {
      window.leagueOfLegends.init(appConfig.leagueOfLegends || {});
    } catch (err) {
      if (leagueStatus) leagueStatus.textContent = 'hook failed';
    }
  }
}

async function refreshShockers(silent = false) {
  try {
    shockers = await window.api.getShockers();
    logDebug('Shockers refreshed', { count: shockers.length, provider: currentProvider() });
    const configChanged = ensureConfigShockers(appConfig);

    const previousSelected = Array.from(appConfig.ui.selectedShockerIds || []);
    // Keep saved selections when the provider returns nothing (offline / bad key) instead of wiping them.
    const filteredSelected = shockers.length
      ? previousSelected.filter(id => shockers.some(s => s.id === id))
      : previousSelected;
    selected = new Set(filteredSelected);

    const selectedChanged =
      filteredSelected.length !== previousSelected.length ||
      filteredSelected.some((id, index) => id !== previousSelected[index]);

    if (selectedChanged) {
      appConfig.ui.selectedShockerIds = filteredSelected;
    }

    if (configChanged || selectedChanged) {
      await window.api.setConfig(appConfig);
    }

    render();
    renderControlPicker();
    renderVRShockers();
    renderLeagueMapping();
    renderVoiceTriggers();

    if (!silent) {
      const count = shockers.length;
      setStatus(`Refreshed ${count} ${count === 1 ? 'shocker' : 'shockers'}.`);
    }
  } catch (error) {
    console.error('[debug] Failed to refresh shockers', error);
    setStatus(`Failed to refresh shockers: ${extractErrorMessage(error)}`, true, 4500);
  }
}

function restoreGameCollapse() {
  const collapsed = appConfig.ui?.collapsed || {};

  Object.entries(collapsed).forEach(([id, isCollapsed]) => {
    const content = document.getElementById(`game-${id}`);
    const chevron = document.getElementById(`chevron-${id}`);

    if (!content || !chevron) return;

    content.classList.toggle('active', !isCollapsed);
    chevron.classList.toggle('open', !isCollapsed);
  });
}

async function loadAppConfig() {
  appConfig = await window.api.getConfig();
  appConfig.provider = appConfig.provider === 'pishock' ? 'pishock' : 'openshock';
  appConfig.ui ??= {};
  appConfig.ui.collapsed ??= {};
  appConfig.ui.selectedShockerIds ??= [];
  appConfig.ui.activeTab ??= 'control';
  appConfig.vrchat ??= { enabled: false, prefix: 'openshock' };
  appConfig.leagueOfLegends ??= { ...DEFAULT_LEAGUE_CONFIG };
  delete appConfig.arenaBreakout; // integration removed; drop legacy key
  appConfig.leagueOfLegends = {
    ...DEFAULT_LEAGUE_CONFIG,
    ...(appConfig.leagueOfLegends || {})
  };
  appConfig.voiceTriggers = normalizeVoiceServerConfig({
    ...DEFAULT_VOICE_CONFIG,
    ...(appConfig.voiceTriggers || {})
  });
  appConfig.voiceTriggers.triggers = (Array.isArray(appConfig.voiceTriggers.triggers)
    ? appConfig.voiceTriggers.triggers
    : DEFAULT_VOICE_CONFIG.triggers
  ).map((t) => ({ ...DEFAULT_VOICE_TRIGGER, id: newVoiceTriggerId(), ...t }));
  appConfig.pishock = {
    ...DEFAULT_PISHOCK_CONFIG,
    ...(appConfig.pishock || {})
  };
  appConfig.pishock.shareCodes = Array.isArray(appConfig.pishock.shareCodes)
    ? appConfig.pishock.shareCodes.map(code => String(code || '').trim().toUpperCase()).filter(Boolean)
    : parseShareCodes(appConfig.pishock.shareCodes || '');
  appConfig.safety ??= {
    accepted: false,
    acceptedAt: null,
    version: 1
  };
  appConfig.safety.accepted = Boolean(appConfig.safety.accepted);
  appConfig.safety.acceptedAt = appConfig.safety.acceptedAt || null;
  appConfig.safety.version = Number(appConfig.safety.version) || 1;
  appConfig.leagueOfLegends.targetShockerIds = Array.isArray(appConfig.leagueOfLegends.targetShockerIds)
    ? appConfig.leagueOfLegends.targetShockerIds
    : [];
  appConfig.shockers ??= {};
}

async function saveCollapseState(id, collapsed) {
  appConfig.ui.collapsed[id] = collapsed;
  await window.api.setConfig(appConfig);
}

/* ===== Ensure Config ===== */
function ensureConfigShockers(cfg) {
  cfg.shockers ||= {};
  let changed = false;
  const activeProvider = cfg.provider === 'pishock' ? 'pishock' : 'openshock';

  shockers.forEach(s => {
    if (!cfg.shockers[s.id]) {
      cfg.shockers[s.id] = {
        id: s.id,
        name: s.name,
        provider: activeProvider,
        vrchatId: '',
        mode: 'Shock',
        intensity: 20,
        duration: 300
      };
      changed = true;
    } else {
      if (!cfg.shockers[s.id].provider || cfg.shockers[s.id].provider !== activeProvider) {
        cfg.shockers[s.id].provider = activeProvider;
        changed = true;
      }

      if (cfg.shockers[s.id].name !== s.name) {
        cfg.shockers[s.id].name = s.name;
        changed = true;
      }
    }
  });

  return changed;
}

/* ===== Render Shockers ===== */
function render() {
  list.innerHTML = '';

  shockers.forEach(s => {
    const row = document.createElement('div');
    row.className = 'shocker';

    row.innerHTML = `
      <span class="shocker-dot${selected.has(s.id) ? ' on' : ''}" title="${selected.has(s.id) ? 'Selected' : 'Not selected'}"></span>
      <strong>${escapeHtml(s.name)}</strong>
      <div class="controls">
        <button data-control-action onclick="sendSingle('${s.id}','Shock')">Shock</button>
        <button data-control-action onclick="sendSingle('${s.id}','Vibrate')" class="secondary">Vib</button>
        <button data-control-action onclick="sendSingle('${s.id}','Sound')" class="secondary">Sound</button>
        <button data-control-action onclick="sendSingle('${s.id}','Stop')" class="stop">Stop</button>
      </div>
    `;
    list.appendChild(row);
  });
}

function toggleSelect(id, on) {
  on ? selected.add(id) : selected.delete(id);
  updateSelectedCount();
  persistSelectedShockers();
}

function selectAllShockers() {
  selected = new Set(shockers.map(s => s.id));
  render();
  updateSelectedCount();
  persistSelectedShockers();
}

function clearSelectedShockers() {
  selected.clear();
  render();
  updateSelectedCount();
  persistSelectedShockers();
}

function invertSelectedShockers() {
  const next = new Set();
  shockers.forEach(s => {
    if (!selected.has(s.id)) next.add(s.id);
  });
  selected = next;
  render();
  updateSelectedCount();
  persistSelectedShockers();
}

/* ===== Control ===== */
function buildShock(id, type) {
  const durationSeconds = clampValue(duration.value, 0.1, 60, 0.3, 1);
  return {
    id,
    type,
    intensity: type !== 'Sound' ? +intensity.value : 0,
    duration: Math.round(durationSeconds * 1000),
    exclusive: true,
    source: 'manual'
  };
}

async function sendCombined(type) {
  if (!selected.size) {
    setStatus('Select at least one shocker first.', true);
    return;
  }

  const executed = await runControlAction(async () => {
    await window.api.control([...selected].map(id => buildShock(id, type)));
  });

  if (!executed) return;

  setStatus(`${type} sent to ${selected.size} ${selected.size === 1 ? 'shocker' : 'shockers'}.`);
  await renderActionLogs({ refresh: true, force: true });
}

async function sendSingle(id, type) {
  const executed = await runControlAction(async () => {
    await window.api.control([buildShock(id, type)]);
  });

  if (!executed) return;

  setStatus(`${type} sent.`);
  await renderActionLogs({ refresh: true, force: true });
}

async function emergencyStop() {
  if (window.voiceTriggers?.isRunning() || appConfig?.voiceTriggers?.enabled) {
    window.voiceTriggers?.halt();
    if (appConfig?.voiceTriggers) {
      appConfig.voiceTriggers.enabled = false;
      syncVoiceControls();
      window.api.setConfig(appConfig).catch(() => {});
    }
  }
  const executed = await runControlAction(async () => {
    await window.api.emergencyStop();
  });

  if (!executed) return;

  setStatus('Emergency stop triggered.');
  await renderActionLogs({ refresh: true, force: true });
}

/* ===== Config ===== */
async function saveConfig(silent = false) {
  appConfig.provider = currentProvider();
  appConfig.apiKey = apiKey.value.trim();
  appConfig.pishock ||= { ...DEFAULT_PISHOCK_CONFIG };
  appConfig.pishock.username = pishockUsernameInput?.value?.trim() || '';
  appConfig.pishock.apiKey = pishockApiKeyInput?.value?.trim() || '';
  appConfig.pishock.scriptName = pishockScriptNameInput?.value?.trim() || 'ShockHub';
  appConfig.pishock.shareCodes = parseShareCodes(pishockShareCodesInput?.value || '');
  await window.api.setConfig(appConfig);
  if (!silent) setStatus('Config saved.');
}

async function saveVR(silent = false) {
  appConfig.vrchat.enabled = vrEnabled.checked;
  appConfig.vrchat.prefix = vrPrefix.value.trim() || 'openshock';

  await window.api.setConfig(appConfig);
  await refreshOscStatus();
  if (!silent) setStatus('VRChat settings saved.');
  renderVRShockers(); // prefix refresh happens here
}

async function refreshOscStatus() {
  const el = document.getElementById('oscStatus');
  if (!el) return;

  try {
    const status = await window.api.getOscStatus();
    const isEnabled = Boolean(status?.enabled);
    const isRunning = Boolean(status?.running);

    if (!isEnabled) {
      el.textContent = 'OSC: Stopped (VRChat disabled)';
      return;
    }

    el.textContent = isRunning ? 'OSC: Running' : 'OSC: Starting...';
  } catch {
    el.textContent = 'OSC: Status unavailable';
  }
}

async function saveLeague() {
  appConfig.leagueOfLegends ||= {};
  appConfig.leagueOfLegends.enabled = leagueEnabled.checked;
  appConfig.leagueOfLegends.threshold = Math.max(1, Number(leagueSensitivity.value) || 12);

  let minVal = Number(leagueMinIntensity.value) || 1;
  let maxVal = Number(leagueMaxIntensity.value) || 100;
  if (minVal > maxVal) [minVal, maxVal] = [maxVal, minVal];
  appConfig.leagueOfLegends.minIntensity = minVal;
  appConfig.leagueOfLegends.maxIntensity = maxVal;
  appConfig.leagueOfLegends.duration = Math.max(100, Number(leagueDuration.value) || 300);

  appConfig.leagueOfLegends.targetShockerIds = leaguePicker ? leaguePicker.getSelected() : (appConfig.leagueOfLegends.targetShockerIds || []);

  await window.api.setConfig(appConfig);
  window.leagueOfLegends?.update(appConfig.leagueOfLegends);
}

/* ===== VR Shocker Config ===== */
function renderVRShockers() {
  const el = document.getElementById('vr-shockers');
  el.innerHTML = '';

  const prefix = appConfig.vrchat.prefix || 'openshock';
  const activeProvider = currentProvider();

  Object.values(appConfig.shockers)
    .filter((s) => {
      const providerName = s.provider || 'openshock';
      return providerName === activeProvider;
    })
    .forEach(s => {
    const row = document.createElement('div');
    row.className = 'vr-row';

    row.innerHTML = `
      <div class="vr-name">${s.name}</div>

      <div class="vr-path">
        (/avatar/parameters/${prefix}/)
        <input class="vr-id"
          value="${s.vrchatId || ''}"
          placeholder="id"
          onchange="updateVR('${s.id}','vrchatId',this.value)">
      </div>

      <div class="vr-mode">
        <select onchange="updateVR('${s.id}','mode',this.value)">
          <option value="Shock" ${s.mode==='Shock'?'selected':''}>⚡ Shock</option>
          <option value="Vibrate" ${s.mode==='Vibrate'?'selected':''}>📳 Vibrate</option>
          <option value="Sound" ${s.mode==='Sound'?'selected':''}>🔊 Sound</option>
        </select>
      </div>

      <div class="vr-intensity">
        <input type="range" min="1" max="100"
          value="${s.intensity}"
          oninput="this.nextElementSibling.textContent=this.value"
          onchange="updateVR('${s.id}','intensity',this.value)">
        <span>${s.intensity}</span><span>%</span>
      </div>
    `;

    el.appendChild(row);
  });
}

let leaguePicker = null;
function renderLeagueMapping() {
  if (!leagueMapping || !window.ShockerPicker) return;
  leaguePicker ||= window.ShockerPicker.create(leagueMapping, { emptyMeansAll: true, onChange: () => saveLeague() });
  leaguePicker.setShockers(shockers, currentProvider());
  leaguePicker.setSelected(appConfig.leagueOfLegends?.targetShockerIds || []);
}

async function updateVR(id, key, value) {
  appConfig.shockers[id][key] =
    key === 'intensity' ? Number(value) : value;

  await window.api.setConfig(appConfig);
}

async function activateTab(tabId, persist = true) {
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));

  const tabButton = document.querySelector(`.tab[data-tab="${tabId}"]`);
  const tabPanel = document.getElementById(`tab-${tabId}`);
  if (!tabButton || !tabPanel) return;

  tabButton.classList.add('active');
  tabPanel.classList.add('active');

  if (tabId === 'games') renderVRShockers();
  if (tabId === 'games') renderLeagueMapping();
  if (tabId === 'games') refreshOscStatus();
  if (tabId === 'voice') renderVoiceTriggers();
  if (tabId === 'logs') await renderActionLogs({ refresh: true, force: true });
  if (tabId === 'debug') await renderDebugLogs({ refreshConsole: true, force: true });
  logDebug('Tab activated', { tabId, persist });

  if (!persist) return;
  appConfig.ui.activeTab = tabId;
  await window.api.setConfig(appConfig);
}

/* ===== Tabs ===== */
document.querySelectorAll('.tab').forEach(tab => {
  tab.onclick = async () => {
    await activateTab(tab.dataset.tab, true);
  };
});

document.getElementById('logsSearch')?.addEventListener('input', async (event) => {
  logsUiState.query = event.target.value || '';
  await renderActionLogs({ refresh: false, force: true });
});

document.getElementById('logsTypeFilter')?.addEventListener('change', async (event) => {
  logsUiState.type = event.target.value || 'All';
  await renderActionLogs({ refresh: false, force: true });
});

setInterval(() => {
  const logsTab = document.getElementById('tab-logs');
  if (logsTab?.classList.contains('active')) {
    renderActionLogs({ refresh: true, force: false });
  }

  const debugTab = document.getElementById('tab-debug');
  if (debugTab?.classList.contains('active')) {
    renderDebugLogs({ refreshConsole: true, force: false });
  }
}, 1000);

document.addEventListener('keydown', (event) => {
  const tag = (event.target?.tagName || '').toLowerCase();
  const isTyping = tag === 'input' || tag === 'textarea' || event.target?.isContentEditable;
  if (isTyping || !event.ctrlKey) return;

  if (event.key === '1') {
    event.preventDefault();
    sendCombined('Shock');
  } else if (event.key === '2') {
    event.preventDefault();
    sendCombined('Vibrate');
  } else if (event.key === '3') {
    event.preventDefault();
    sendCombined('Sound');
  } else if (event.key === '0') {
    event.preventDefault();
    emergencyStop();
  } else if (event.key.toLowerCase() === 'l') {
    event.preventDefault();
    activateTab('logs', true);
  }
});


async function toggleGame(id) {
  const content = document.getElementById(`game-${id}`);
  const chevron = document.getElementById(`chevron-${id}`);

  const collapsed = content.classList.contains('active');

  content.classList.toggle('active', !collapsed);
  chevron.classList.toggle('open', !collapsed);

  await saveCollapseState(id, collapsed);
}

/* ===== Voice triggers ===== */
const voiceEnabled = document.getElementById('voiceEnabled');
const voiceDevice = document.getElementById('voiceDevice');
const voiceDeviceRow = document.getElementById('voiceDeviceRow');
const voiceAppsRow = document.getElementById('voiceAppsRow');
const voiceAppsList = document.getElementById('voiceAppsList');
const voiceAppsFilter = document.getElementById('voiceAppsFilter');
const voiceAppsSummary = document.getElementById('voiceAppsSummary');
const voiceAppsHint = document.getElementById('voiceAppsHint');
const voiceTriggersList = document.getElementById('voiceTriggers');
const voiceStatusEl = document.getElementById('voiceStatus');
const voiceTranscriptEl = document.getElementById('voiceTranscript');
const voiceStartBtn = document.getElementById('voiceStart');
const voiceEngine = document.getElementById('voiceEngine');
const voiceStrictness = document.getElementById('voiceStrictness');
const voiceEngineHint = document.getElementById('voiceEngineHint');
const voiceUseServer = document.getElementById('voiceUseServer');
const voiceServerRow = document.getElementById('voiceServerRow');
const voiceServerAddress = document.getElementById('voiceServerAddress');
const voiceServerToken = document.getElementById('voiceServerToken');
const voiceServerFallback = document.getElementById('voiceServerFallback');
const voiceServerTest = document.getElementById('voiceServerTest');
const voiceServerTestStatus = document.getElementById('voiceServerTestStatus');
let voiceUiBound = false;
let voiceAutoSaveTimer = null;
let voiceAppsCache = [];
const voiceTranscriptLines = [];
const voiceTriggerPickers = new Map();

function newVoiceTriggerId() {
  return `vt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function currentVoiceSource() {
  const checked = document.querySelector('input[name="voiceSource"]:checked');
  return ['loopback', 'apps', 'device'].includes(checked?.value) ? checked.value : 'loopback';
}

function syncVoiceControls() {
  const cfg = appConfig.voiceTriggers;
  if (!cfg) return;
  if (voiceEnabled) voiceEnabled.checked = Boolean(cfg.enabled);
  const src = ['loopback', 'apps', 'device'].includes(cfg.source) ? cfg.source : 'loopback';
  document.querySelectorAll('input[name="voiceSource"]').forEach((r) => { r.checked = r.value === src; });
  if (voiceDeviceRow) voiceDeviceRow.style.display = src === 'device' ? '' : 'none';
  if (voiceAppsRow) voiceAppsRow.style.display = src === 'apps' ? '' : 'none';
  if (voiceStartBtn) voiceStartBtn.textContent = cfg.enabled ? 'Stop Listening' : 'Start Listening';
  if (voiceEngine) voiceEngine.value = cfg.engine === 'vosk' ? 'vosk' : 'whisper';
  if (voiceStrictness) voiceStrictness.value = ['exact', 'strict', 'balanced', 'loose'].includes(cfg.strictness) ? cfg.strictness : 'balanced';
  if (voiceUseServer) voiceUseServer.checked = Boolean(cfg.useServer);
  if (voiceServerRow) voiceServerRow.style.display = cfg.useServer ? '' : 'none';
  if (voiceServerAddress) voiceServerAddress.value = cfg.serverAddress || '127.0.0.1:47832';
  if (voiceServerToken && document.activeElement !== voiceServerToken) voiceServerToken.value = cfg.serverToken || '';
  if (voiceServerFallback) voiceServerFallback.checked = cfg.serverFallback !== false;
  if (voiceEngineHint) {
    const engineHint = cfg.engine === 'vosk'
      ? 'Vosk uses little CPU but struggles when several people talk at once.'
      : 'Whisper (base.en) runs on your CPU; it uses more CPU while people are talking. Switch to Vosk if your PC struggles.';
    voiceEngineHint.textContent = cfg.useServer
      ? 'Audio is captured on this PC and streamed to your speech server; only text comes back. Recognition uses the engine above. Enter a host:port, or ws:// / wss:// for a hosted box.'
      : engineHint;
  }
  const titleHint = document.getElementById('voiceTitleHint');
  if (titleHint) {
    titleHint.textContent = cfg.useServer ? 'speech-to-text on your server' : 'offline speech-to-text';
  }
  const transcriptHint = document.getElementById('voiceTranscriptHint');
  if (transcriptHint) {
    transcriptHint.textContent = cfg.useServer
      ? 'Audio is captured on this PC and streamed to your speech server; only text comes back. Matching stays on this PC and ignores case and punctuation.'
      : 'Speech recognition runs fully offline on this PC (Whisper or Vosk). Matching stays on this PC and ignores case and punctuation.';
  }
}

async function refreshVoiceDevices() {
  if (!voiceDevice || !window.voiceTriggers) return;
  try {
    const devices = await window.voiceTriggers.listInputDevices();
    const current = appConfig.voiceTriggers?.deviceId || '';
    voiceDevice.innerHTML = '';
    const def = document.createElement('option');
    def.value = '';
    def.textContent = 'Default input device';
    voiceDevice.appendChild(def);
    devices.forEach((d, i) => {
      if (d.deviceId === 'default' || d.deviceId === 'communications') return;
      const opt = document.createElement('option');
      opt.value = d.deviceId;
      opt.textContent = d.label || `Input ${i + 1}`;
      voiceDevice.appendChild(opt);
    });
    voiceDevice.value = current;
    if (voiceDevice.value !== current) voiceDevice.value = '';
  } catch (error) {
    console.warn('[voice] device enumeration failed', error);
  }
}

async function refreshVoiceApps() {
  if (!window.voiceTriggers) return;
  if (voiceAppsSummary) voiceAppsSummary.textContent = 'loading applications...';
  try {
    const res = await window.voiceTriggers.listApps();
    voiceAppsCache = Array.isArray(res?.apps) ? res.apps : [];
    if (voiceAppsHint) {
      voiceAppsHint.textContent = res?.error
        ? res.error
        : (res?.platform === 'linux'
          ? 'Linux lists applications that currently have an audio stream (PulseAudio/PipeWire). Start audio in the app, then Refresh.'
          : 'Captures only the chosen processes (and their child processes) via Windows process loopback. Requires Windows 10 2004 or newer.');
    }
  } catch (error) {
    voiceAppsCache = [];
    if (voiceAppsHint) voiceAppsHint.textContent = extractErrorMessage(error);
  }
  renderVoiceApps();
}

function renderVoiceApps() {
  if (!voiceAppsList) return;
  const selectedKeys = new Set(appConfig.voiceTriggers?.appKeys || []);
  const query = (voiceAppsFilter?.value || '').trim().toLowerCase();
  const known = new Set(voiceAppsCache.map((a) => a.key));
  const rows = [
    // Saved selections whose process isn't running right now stay visible so they can be removed.
    ...[...selectedKeys].filter((k) => !known.has(k)).map((k) => ({ key: k, name: k, pids: [], titles: [], missing: true })),
    ...voiceAppsCache
  ]
    .filter((a) => !query || a.name.toLowerCase().includes(query) || a.titles.some((t) => t.toLowerCase().includes(query)))
    .sort((a, b) => (selectedKeys.has(b.key) - selectedKeys.has(a.key))
      || ((b.titles.length > 0) - (a.titles.length > 0))
      || a.name.localeCompare(b.name));

  voiceAppsList.innerHTML = rows.length ? '' : '<div class="muted">No applications found.</div>';
  rows.forEach((a) => {
    const row = document.createElement('label');
    row.className = `voice-app${selectedKeys.has(a.key) ? ' on' : ''}${a.missing ? ' missing' : ''}`;
    const detail = a.missing ? 'not running' : (a.titles[0] || `${a.pids.length} process${a.pids.length === 1 ? '' : 'es'}`);
    row.innerHTML = `
      <input type="checkbox" ${selectedKeys.has(a.key) ? 'checked' : ''}>
      <strong>${escapeHtml(a.name)}</strong>
      <span class="voice-app-title">${escapeHtml(detail)}</span>
    `;
    row.querySelector('input').onchange = (event) => {
      const keys = new Set(appConfig.voiceTriggers.appKeys || []);
      event.target.checked ? keys.add(a.key) : keys.delete(a.key);
      appConfig.voiceTriggers.appKeys = [...keys];
      renderVoiceApps();
      saveVoice(true);
    };
    voiceAppsList.appendChild(row);
  });
  const n = selectedKeys.size;
  if (voiceAppsSummary) {
    voiceAppsSummary.textContent = n ? `${n} application${n === 1 ? '' : 's'} selected` : 'No applications selected yet';
  }
}

function renderVoiceTriggers() {
  if (!voiceTriggersList || !appConfig.voiceTriggers) return;
  const triggers = appConfig.voiceTriggers.triggers;
  voiceTriggersList.innerHTML = '';
  voiceTriggerPickers.clear();

  if (!triggers.length) {
    voiceTriggersList.innerHTML = '<div class="muted">No phrases yet. Add one below.</div>';
  }

  triggers.forEach((trig) => {
    const card = document.createElement('div');
    card.className = `voice-trigger${trig.enabled === false ? ' disabled' : ''}`;
    card.dataset.id = trig.id;
    card.innerHTML = `
      <div class="voice-trigger-head">
        <input type="checkbox" data-field="enabled" title="Enabled" ${trig.enabled !== false ? 'checked' : ''}>
        <input type="text" data-field="phrase" placeholder="Trigger phrase, e.g. good girl" value="${escapeHtml(trig.phrase)}">
        <button class="stop" data-action="delete" title="Delete phrase">Delete</button>
      </div>
      <div class="voice-trigger-grid">
        <label>Action
          <select data-field="action">
            ${['Vibrate', 'Shock', 'Sound'].map((a) => `<option value="${a}" ${trig.action === a ? 'selected' : ''}>${a}</option>`).join('')}
          </select>
        </label>
        <label>Match
          <select data-field="matchMode">
            <option value="word" ${trig.matchMode !== 'contains' ? 'selected' : ''}>Whole words</option>
            <option value="contains" ${trig.matchMode === 'contains' ? 'selected' : ''}>Contains</option>
          </select>
        </label>
        <label>Fuzzy
          <select data-field="strictness">
            ${[['', 'Default'], ['exact', 'Exact'], ['strict', 'Strict'], ['balanced', 'Balanced'], ['loose', 'Loose']]
              .map(([v, l]) => `<option value="${v}" ${(trig.strictness || '') === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select>
        </label>
        <label>Intensity
          <input type="range" data-field="intensity" min="1" max="100" value="${Number(trig.intensity) || 20}">
          <span data-label="intensity">${Number(trig.intensity) || 20}</span>
        </label>
        <label>Duration
          <input type="range" data-field="duration" min="100" max="15000" step="100" value="${Number(trig.duration) || 1000}">
          <span data-label="duration">${((Number(trig.duration) || 1000) / 1000).toFixed(1)}s</span>
        </label>
        <label>Cooldown (s)
          <input type="number" data-field="cooldownMs" min="0" max="3600" step="0.5" value="${(Number(trig.cooldownMs) || 0) / 1000}">
        </label>
      </div>
      <div class="voice-trigger-picker"></div>
    `;

    if (window.ShockerPicker) {
      const picker = window.ShockerPicker.create(card.querySelector('.voice-trigger-picker'), {
        emptyMeansAll: true,
        selected: trig.targetShockerIds || [],
        onChange: (ids) => {
          trig.targetShockerIds = ids;
          scheduleVoiceAutoSave();
        }
      });
      picker.setShockers(shockers, currentProvider());
      voiceTriggerPickers.set(trig.id, picker);
    }

    card.addEventListener('input', (event) => {
      const field = event.target?.dataset?.field;
      if (!field) return;
      updateVoiceTriggerField(trig, field, event.target, card);
    });
    card.addEventListener('change', (event) => {
      const field = event.target?.dataset?.field;
      if (!field) return;
      updateVoiceTriggerField(trig, field, event.target, card);
      if (field === 'enabled') card.classList.toggle('disabled', !event.target.checked);
    });
    card.querySelector('[data-action="delete"]').onclick = () => {
      const label = trig.phrase ? `"${trig.phrase}"` : 'this phrase';
      if (!confirm(`Delete ${label}?`)) return;
      appConfig.voiceTriggers.triggers = appConfig.voiceTriggers.triggers.filter((t) => t.id !== trig.id);
      renderVoiceTriggers();
      saveVoice(true);
    };

    voiceTriggersList.appendChild(card);
  });
}

function updateVoiceTriggerField(trig, field, el, card) {
  if (field === 'enabled') trig.enabled = el.checked;
  else if (field === 'phrase') trig.phrase = el.value;
  else if (field === 'action') trig.action = el.value;
  else if (field === 'matchMode') trig.matchMode = el.value === 'contains' ? 'contains' : 'word';
  else if (field === 'strictness') trig.strictness = ['exact', 'strict', 'balanced', 'loose'].includes(el.value) ? el.value : '';
  else if (field === 'intensity') {
    trig.intensity = clampValue(el.value, 1, 100, 20);
    card.querySelector('[data-label="intensity"]').textContent = trig.intensity;
  } else if (field === 'duration') {
    trig.duration = clampValue(el.value, 100, 15000, 1000);
    card.querySelector('[data-label="duration"]').textContent = `${(trig.duration / 1000).toFixed(1)}s`;
  } else if (field === 'cooldownMs') {
    trig.cooldownMs = Math.round(clampValue(el.value, 0, 3600, 3, 1) * 1000);
  } else {
    return;
  }
  scheduleVoiceAutoSave();
}

function scheduleVoiceAutoSave() {
  if (voiceAutoSaveTimer) clearTimeout(voiceAutoSaveTimer);
  voiceAutoSaveTimer = setTimeout(() => {
    voiceAutoSaveTimer = null;
    saveVoice(true);
  }, 350);
}

async function saveVoice(silent = false) {
  const cfg = appConfig.voiceTriggers;
  cfg.enabled = Boolean(voiceEnabled?.checked);
  cfg.source = currentVoiceSource();
  cfg.deviceId = voiceDevice?.value || '';
  cfg.appKeys = Array.isArray(cfg.appKeys) ? cfg.appKeys : [];
  cfg.engine = voiceEngine?.value === 'vosk' ? 'vosk' : 'whisper';
  cfg.useServer = Boolean(voiceUseServer?.checked);
  cfg.serverAddress = (voiceServerAddress?.value || '').trim() || '127.0.0.1:47832';
  cfg.serverToken = (voiceServerToken?.value || '').trim();
  cfg.serverFallback = voiceServerFallback ? Boolean(voiceServerFallback.checked) : true;
  cfg.strictness = voiceStrictness?.value || 'balanced';
  await window.api.setConfig(appConfig);
  syncVoiceControls();
  await window.voiceTriggers?.update(cfg);
  if (!silent) setStatus('Voice trigger settings saved.');
}

function appendVoiceTranscript(text, cls) {
  if (!voiceTranscriptEl) return;
  voiceTranscriptLines.push({ text, cls });
  while (voiceTranscriptLines.length > 30) voiceTranscriptLines.shift();
  renderVoiceTranscript(null);
}

function renderVoiceTranscript(partial) {
  if (!voiceTranscriptEl) return;
  const lines = voiceTranscriptLines
    .map((l) => `<div class="${l.cls || ''}">${escapeHtml(l.text)}</div>`)
    .join('');
  voiceTranscriptEl.classList.remove('muted');
  voiceTranscriptEl.innerHTML = lines + (partial ? `<div class="partial">${escapeHtml(partial)}…</div>` : '');
  voiceTranscriptEl.scrollTop = voiceTranscriptEl.scrollHeight;
}

function applyPlatformNotes() {
  if (window.api?.platform === 'win32') return;
  const label = document.getElementById('voiceSourceLoopbackLabel');
  if (label) label.textContent = 'Whole system audio (PulseAudio/PipeWire monitor)';
  // League live client is a Windows game; keep it usable (e.g. Proton) but say so.
  const el = document.getElementById('game-league');
  if (el && !el.querySelector('.platform-note')) {
    const note = document.createElement('div');
    note.className = 'muted platform-note';
    note.textContent = 'League of Legends live client is Windows-only; this hook just waits if the game is not reachable.';
    el.prepend(note);
  }
}

function initVoiceUi() {
  applyPlatformNotes();
  syncVoiceControls();
  renderVoiceTriggers();
  if (!window.voiceTriggers) {
    if (voiceStatusEl) voiceStatusEl.textContent = 'voice engine unavailable';
    return;
  }

  if (!voiceUiBound) {
    voiceUiBound = true;
    voiceEnabled.onchange = () => saveVoice(true);
    voiceStartBtn.onclick = () => {
      voiceEnabled.checked = !appConfig.voiceTriggers.enabled;
      saveVoice(true);
    };
    document.querySelectorAll('input[name="voiceSource"]').forEach((radio) => {
      radio.onchange = async () => {
        appConfig.voiceTriggers.source = currentVoiceSource();
        syncVoiceControls();
        if (radio.value === 'device') await refreshVoiceDevices();
        if (radio.value === 'apps') await refreshVoiceApps();
        saveVoice(true);
      };
    });
    voiceDevice.onchange = () => saveVoice(true);
    voiceEngine.onchange = () => saveVoice(true);
    voiceStrictness.onchange = () => saveVoice(true);
    voiceUseServer?.addEventListener('change', () => saveVoice(true));
    voiceServerAddress?.addEventListener('change', () => saveVoice(true));
    voiceServerToken?.addEventListener('change', () => saveVoice(true));
    voiceServerFallback?.addEventListener('change', () => saveVoice(true));
    voiceServerTest?.addEventListener('click', async () => {
      if (voiceServerTestStatus) voiceServerTestStatus.textContent = 'testing...';
      const res = await window.voiceTriggers.testServer(
        (voiceServerAddress?.value || '').trim(),
        (voiceServerToken?.value || '').trim(),
        voiceEngine?.value === 'vosk' ? 'vosk' : 'whisper'
      );
      if (voiceServerTestStatus) {
        voiceServerTestStatus.textContent = res?.ok
          ? `connected (${res.latencyMs} ms${res.engine ? ', ' + res.engine : ''})`
          : (res?.error || 'connection failed');
      }
    });
    voiceAppsFilter?.addEventListener('input', () => renderVoiceApps());
    document.getElementById('voiceRefreshDevices').onclick = () => refreshVoiceDevices();
    document.getElementById('voiceRefreshApps').onclick = () => refreshVoiceApps();
    document.getElementById('voiceAddTrigger').onclick = () => {
      appConfig.voiceTriggers.triggers.push({ ...DEFAULT_VOICE_TRIGGER, id: newVoiceTriggerId() });
      renderVoiceTriggers();
      saveVoice(true);
      voiceTriggersList.querySelector('.voice-trigger:last-child input[data-field="phrase"]')?.focus();
    };

    window.voiceTriggers.onStatus(({ status, message }) => {
      if (voiceStatusEl) voiceStatusEl.textContent = message || status;
    });
    window.voiceTriggers.onTranscript(({ text, final }) => {
      if (final) appendVoiceTranscript(text);
      else renderVoiceTranscript(text);
    });
    window.voiceTriggers.onFire(({ trigger, type, intensity, duration, count }) => {
      appendVoiceTranscript(`⚡ "${trigger.phrase}" → ${type} ${intensity}% ${(duration / 1000).toFixed(1)}s on ${count} shocker(s)`, 'fired');
      logDebug('Voice trigger fired', { phrase: trigger.phrase, type, intensity, duration, count });
      setTimeout(() => renderActionLogs({ refresh: true, force: true }), 500);
    });
  }

  if (appConfig.voiceTriggers.source === 'device') refreshVoiceDevices();
  if (appConfig.voiceTriggers.source === 'apps') refreshVoiceApps();
  window.voiceTriggers.init(appConfig.voiceTriggers);
}

load();
