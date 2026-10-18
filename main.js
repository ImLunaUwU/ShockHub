const { app, BrowserWindow, ipcMain, Menu, dialog, session, desktopCapturer } = require('electron');
const path = require('path');
const fs = require('fs');
const axios = require('axios');
const https = require('https');

if (require('electron-squirrel-startup')) {
  app.quit();
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

const ShockHubController = require('./shockhub-controller');
const { logAction, getActionLogs, clearActionLogs } = require('./action-logger');
const {
  attachMainConsoleCapture,
  captureRendererConsole,
  getDebugLogs,
  clearDebugLogs
} = require('./debug-logger');
const OscQuery = require('./oscquery');
const VoiceModel = require('./voice-model');
const WhisperEngine = require('./whisper-engine');
const { listApps: listAudioApps, AppAudioCapture } = require('./app-audio-capture');

const appAudioCapture = new AppAudioCapture();

const LEAGUE_LIVE_BASE_URL = 'https://127.0.0.1:2999/liveclientdata';
const LEAGUE_LIVE_HTTPS_AGENT = new https.Agent({ rejectUnauthorized: false });
const SPLASH_MIN_DURATION_MS = 2600;

let mainWindow = null;
let splashWindow = null;

attachMainConsoleCapture();

function focusExistingWindow() {
  const candidate = mainWindow && !mainWindow.isDestroyed()
    ? mainWindow
    : (splashWindow && !splashWindow.isDestroyed() ? splashWindow : null);

  if (!candidate) return;
  if (candidate.isMinimized()) {
    candidate.restore();
  }
  candidate.show();
  candidate.focus();
}

app.on('second-instance', () => {
  focusExistingWindow();
});

function loadConfig() {
  const configPath = path.join(app.getPath('userData'), 'config.json');
  if (!fs.existsSync(configPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch {
    return {};
  }
}

function saveConfig(cfg) {
  const configPath = path.join(app.getPath('userData'), 'config.json');
  fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2));
}

function api(apiKey) {
  return axios.create({
    baseURL: 'https://api.openshock.app',
    headers: {
      'Open-Shock-Token': apiKey,
      'User-Agent': 'ShockHub/0.6 (local@app)',
      'Content-Type': 'application/json'
    }
  });
}

function normalizeProvider(value) {
  return String(value || '').toLowerCase() === 'pishock' ? 'pishock' : 'openshock';
}

function hasSafetyAcknowledged(cfg) {
  return Boolean(cfg?.safety?.accepted);
}

function buildPiShockPayload(payload = {}) {
  const shareCodes = Array.isArray(payload.shareCodes)
    ? payload.shareCodes
    : String(payload.shareCodes || '').split(/[\n,;\s]+/g);

  return {
    username: String(payload.username || '').trim(),
    apiKey: String(payload.apiKey || '').trim(),
    scriptName: String(payload.scriptName || 'ShockHub').trim() || 'ShockHub',
    shareCodes: shareCodes
      .map((code) => String(code || '').trim().toUpperCase())
      .filter(Boolean)
  };
}

async function testPiShockConfig(payload = {}) {
  const cfg = buildPiShockPayload(payload);
  if (!cfg.username || !cfg.apiKey) return { ok: false, reason: 'missing' };
  if (!cfg.shareCodes.length) return { ok: false, reason: 'missing-share-codes' };

  try {
    const res = await axios.post('https://do.pishock.com/api/GetShockerInfo', {
      Username: cfg.username,
      Apikey: cfg.apiKey,
      Code: cfg.shareCodes[0],
      Name: cfg.scriptName
    }, {
      timeout: 3000
    });

    const data = res?.data;
    if (typeof data === 'string' && /not authorized|doesn.?t exist|not found/i.test(data)) {
      return { ok: false, reason: 'invalid' };
    }

    return { ok: true, shockerCount: cfg.shareCodes.length };
  } catch {
    return { ok: false, reason: 'invalid' };
  }
}

app.whenReady().then(() => {
  const initialConfig = loadConfig();
  console.info('[main] App ready');
  console.debug('[main] Initial config loaded', {
    provider: normalizeProvider(initialConfig?.provider),
    vrchatEnabled: Boolean(initialConfig?.vrchat?.enabled)
  });
  OscQuery.syncFromConfig(initialConfig);

  Menu.setApplicationMenu(null);

  // Voice triggers: answer getDisplayMedia with system audio loopback (Windows) and no picker.
  // Loopback audio is only supported by Chromium on Windows; Linux uses PulseAudio/PipeWire monitor
  // sources via getUserMedia instead (see voice-triggers.js).
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    desktopCapturer.getSources({ types: ['screen'] }).then((sources) => {
      if (!sources.length) { callback({}); return; }
      const response = { video: sources[0] };
      if (request.audioRequested && process.platform === 'win32') response.audio = 'loopback';
      callback(response);
    }).catch(() => callback({}));
  }, { useSystemPicker: false });

  const splash = new BrowserWindow({
    width: 760,
    height: 430,
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    movable: true,
    fullscreenable: false,
    alwaysOnTop: true,
    autoHideMenuBar: true,
    show: false,
    backgroundColor: '#070b14',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  splash.setMenuBarVisibility(false);
  splash.removeMenu();
  splash.once('ready-to-show', () => splash.show());
  splash.loadFile('splash.html');
  splashWindow = splash;

  const win = new BrowserWindow({
    width: 1200,
    height: 820,
    title: `ShockHub v${app.getVersion()}`,
    autoHideMenuBar: true,
    show: false,
    backgroundColor: '#0e0e11',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js')
    }
  });

  win.setMenuBarVisibility(false);
  win.removeMenu();
  mainWindow = win;

  win.webContents.on('did-create-window', (childWindow) => {
    childWindow.setMenuBarVisibility(false);
    childWindow.removeMenu();
  });

  win.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    captureRendererConsole(level, message, sourceId, line);
  });

  win.webContents.once('did-finish-load', () => {
    win.setTitle(`ShockHub v${app.getVersion()}`);
  });

  let mainReady = false;
  let splashElapsed = false;
  let mainShown = false;

  const revealMainWindow = () => {
    if (mainShown || !mainReady || !splashElapsed) return;
    mainShown = true;

    if (!splash.isDestroyed()) {
      splash.close();
    }

    if (!win.isDestroyed()) {
      win.show();
      win.focus();
    }
  };

  win.once('ready-to-show', () => {
    mainReady = true;
    console.debug('[main] Main window ready');
    revealMainWindow();
  });

  setTimeout(() => {
    splashElapsed = true;
    console.debug('[main] Splash minimum duration reached');
    revealMainWindow();
  }, SPLASH_MIN_DURATION_MS);

  splash.on('closed', () => {
    splashWindow = null;
    splashElapsed = true;
    revealMainWindow();
  });

  win.on('closed', () => {
    appAudioCapture.stop();
    mainWindow = null;
  });

  win.loadFile('index.html');
});

/* ===== IPC ===== */
ipcMain.handle('config:get', () => loadConfig());

ipcMain.handle('config:set', (_, cfg) => {
  console.debug('[ipc] config:set', {
    provider: normalizeProvider(cfg?.provider),
    vrchatEnabled: Boolean(cfg?.vrchat?.enabled)
  });
  saveConfig(cfg);
  OscQuery.syncFromConfig(cfg);
  return true;
});

ipcMain.handle('config:export', async () => {
  const cfg = loadConfig();
  const result = await dialog.showSaveDialog({
    title: 'Export Config',
    defaultPath: 'shockhub-config.json',
    filters: [{ name: 'JSON', extensions: ['json'] }]
  });

  if (result.canceled || !result.filePath) return { ok: false, canceled: true };

  fs.writeFileSync(result.filePath, JSON.stringify(cfg, null, 2), 'utf8');
  return { ok: true, filePath: result.filePath };
});

ipcMain.handle('config:import', async () => {
  const result = await dialog.showOpenDialog({
    title: 'Import Config',
    properties: ['openFile'],
    filters: [{ name: 'JSON', extensions: ['json'] }]
  });

  if (result.canceled || !result.filePaths?.length) return { ok: false, canceled: true };

  const filePath = result.filePaths[0];
  const raw = fs.readFileSync(filePath, 'utf8');
  const cfg = JSON.parse(raw);
  console.info('[ipc] config:import', { filePath });
  saveConfig(cfg);
  OscQuery.syncFromConfig(cfg);
  return { ok: true, filePath, config: cfg };
});

ipcMain.handle('config:reset', () => {
  saveConfig({});
  OscQuery.syncFromConfig({});
  return true;
});

ipcMain.handle('config:testApiKey', async (_, payload) => {
  if (typeof payload === 'string') {
    const key = payload.trim();
    if (!key) return { ok: false, reason: 'missing' };

    try {
      const res = await api(key).get('/1/shockers/own');
      const count = (res.data?.data || []).flatMap(g => g.shockers || []).length;
      return { ok: true, shockerCount: count };
    } catch {
      return { ok: false, reason: 'invalid' };
    }
  }

  const provider = normalizeProvider(payload?.provider);
  console.debug('[ipc] config:testApiKey', { provider });
  if (provider === 'pishock') {
    return testPiShockConfig(payload);
  }

  const key = String(payload?.apiKey || '').trim();
  if (!key) return { ok: false, reason: 'missing' };

  try {
    const res = await api(key).get('/1/shockers/own');
    const count = (res.data?.data || []).flatMap(g => g.shockers || []).length;
    return { ok: true, shockerCount: count };
  } catch {
    return { ok: false, reason: 'invalid' };
  }
});

ipcMain.handle('logs:getActions', () => {
  return getActionLogs();
});

ipcMain.handle('logs:clearActions', () => {
  console.warn('[ipc] logs:clearActions');
  return clearActionLogs();
});

ipcMain.handle('logs:exportActions', async (_, payload) => {
  const content = String(payload?.content || '');
  const defaultName = String(payload?.defaultName || 'actions.log');

  const result = await dialog.showSaveDialog({
    title: 'Export Action Logs',
    defaultPath: defaultName,
    filters: [
      { name: 'Log', extensions: ['log', 'txt'] },
      { name: 'All Files', extensions: ['*'] }
    ]
  });

  if (result.canceled || !result.filePath) return { ok: false, canceled: true };

  fs.writeFileSync(result.filePath, content, 'utf8');
  return { ok: true, filePath: result.filePath };
});

ipcMain.handle('debug:getLogs', () => {
  return getDebugLogs();
});

ipcMain.handle('debug:clearLogs', () => {
  console.warn('[ipc] debug:clearLogs');
  return clearDebugLogs();
});

ipcMain.handle('league:getLiveData', async () => {
  try {
    const response = await axios.get(`${LEAGUE_LIVE_BASE_URL}/allgamedata`, {
      timeout: 1500,
      httpsAgent: LEAGUE_LIVE_HTTPS_AGENT
    });
    return { ok: true, data: response.data };
  } catch (error) {
    console.debug('[ipc] league:getLiveData unavailable', { error: error?.message || 'unavailable' });
    return {
      ok: false,
      error: error?.message || 'unavailable'
    };
  }
});

/* ===== Shocker Discovery ===== */
ipcMain.handle('shockhub:getShockers', async () => {
  const shockers = await ShockHubController.fetchShockers();
  console.debug('[ipc] shockhub:getShockers', { count: Array.isArray(shockers) ? shockers.length : 0 });
  return shockers;
});

/* ===== Manual Control (UI buttons etc.) ===== */
ipcMain.handle('shockhub:control', async (_, shocks) => {
  const cfg = loadConfig();
  if (!hasSafetyAcknowledged(cfg)) {
    throw new Error('Safety acknowledgment required before control actions.');
  }

  const list = Array.isArray(shocks) ? shocks : [];
  console.debug('[ipc] shockhub:control', { count: list.length });

  // One command targeting several shockers is logged as one grouped entry
  // (grouped by action/duration/source so mixed batches still log correctly).
  const groups = new Map();
  for (const s of list) {
    const key = `${s.type}|${s.duration ?? 300}|${s.source || ''}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }

  const failures = [];
  for (const items of groups.values()) {
    let base = null;
    const targets = [];
    for (const s of items) {
      let resolved = null;
      try {
        await ShockHubController.trigger(s.type, s.id, s.duration ?? 300, {
          intensity: s.overrideIntensity ? s.intensity : undefined,
          source: typeof s.source === 'string' ? s.source : undefined,
          skipLog: true,
          onResolved: (entry) => { resolved = entry; }
        });
        targets.push({ shockerId: s.id, shockerName: resolved?.shockerName, intensity: resolved?.intensity, ok: true });
      } catch (error) {
        const message = error?.message || String(error);
        failures.push(message);
        targets.push({ shockerId: s.id, shockerName: resolved?.shockerName, intensity: resolved?.intensity, ok: false, error: message });
      }
      base ||= resolved;
    }
    logAction({
      type: items[0].type,
      intensity: null,
      duration: items[0].duration ?? 300,
      provider: base?.provider || normalizeProvider(cfg.provider),
      source: base?.source || `${normalizeProvider(cfg.provider)}-controller.trigger`,
      targets
    });
  }

  if (failures.length) {
    throw new Error(`${failures.length} of ${list.length} failed: ${[...new Set(failures)].join('; ')}`);
  }
  return true;
});

/* ===== Emergency Stop ===== */
ipcMain.handle('shockhub:emergencyStop', async () => {
  console.warn('[ipc] shockhub:emergencyStop');
  ShockHubController.emergencyStop();
  return true;
});

ipcMain.handle('voice:getModelUrl', () => VoiceModel.getModelUrl());

ipcMain.handle('whisper:available', () => WhisperEngine.available());
ipcMain.handle('whisper:warmup', () => WhisperEngine.warmup());
ipcMain.handle('whisper:transcribe', (_e, payload) => {
  const samples = payload?.samples instanceof Float32Array ? payload.samples : new Float32Array(payload?.samples || []);
  return WhisperEngine.transcribe(samples, { optional: Boolean(payload?.optional), prompt: typeof payload?.prompt === 'string' ? payload.prompt : '' });
});

ipcMain.handle('voice:listApps', async () => {
  try {
    return await listAudioApps();
  } catch (error) {
    return { ok: false, apps: [], error: error?.message || 'failed to list applications' };
  }
});

ipcMain.handle('voice:startApps', async (event, keys) => {
  const wc = event.sender;
  return appAudioCapture.start(
    keys,
    (streamId, samples) => { if (!wc.isDestroyed()) wc.send('voice:pcm', { streamId, samples }); },
    (status) => { if (!wc.isDestroyed()) wc.send('voice:appStatus', status); }
  );
});

ipcMain.handle('voice:stopApps', () => {
  appAudioCapture.stop();
  return true;
});

ipcMain.handle('shockhub:list', () => {
  return ShockHubController.shockerList();
});

ipcMain.handle('osc:status', () => {
  const cfg = loadConfig();
  return {
    running: OscQuery.isRunning(),
    enabled: Boolean(cfg?.vrchat?.enabled)
  };
});

app.on('before-quit', () => {
  console.info('[main] before-quit');
  OscQuery.stopOscQuery();
  VoiceModel.stop();
  appAudioCapture.stop();
  WhisperEngine.stop();
});