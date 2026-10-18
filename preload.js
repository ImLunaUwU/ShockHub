const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  platform: process.platform,
  getShockers: () => ipcRenderer.invoke('shockhub:getShockers'),
  listConfiguredShockers: () => ipcRenderer.invoke('shockhub:list'),
  control: (shocks) => ipcRenderer.invoke('shockhub:control', shocks),
  emergencyStop: () => ipcRenderer.invoke('shockhub:emergencyStop'),
  getLeagueLiveData: () => ipcRenderer.invoke('league:getLiveData'),
  whisperAvailable: () => ipcRenderer.invoke('whisper:available'),
  whisperWarmup: () => ipcRenderer.invoke('whisper:warmup'),
  whisperTranscribe: (samples, optional = false, prompt = '') => ipcRenderer.invoke('whisper:transcribe', { samples, optional, prompt }),
  voiceListApps: () => ipcRenderer.invoke('voice:listApps'),
  voiceStartApps: (keys) => ipcRenderer.invoke('voice:startApps', keys),
  voiceStopApps: () => ipcRenderer.invoke('voice:stopApps'),
  onVoicePcm: (fn) => {
    const handler = (_e, payload) => fn(payload);
    ipcRenderer.on('voice:pcm', handler);
    return () => ipcRenderer.removeListener('voice:pcm', handler);
  },
  onVoiceAppStatus: (fn) => {
    const handler = (_e, payload) => fn(payload);
    ipcRenderer.on('voice:appStatus', handler);
    return () => ipcRenderer.removeListener('voice:appStatus', handler);
  },
  voiceGetModelUrl: () => ipcRenderer.invoke('voice:getModelUrl'),
  getOscStatus: () => ipcRenderer.invoke('osc:status'),
  getActionLogs: () => ipcRenderer.invoke('logs:getActions'),
  getDebugLogs: () => ipcRenderer.invoke('debug:getLogs'),
  clearActionLogs: () => ipcRenderer.invoke('logs:clearActions'),
  clearDebugLogs: () => ipcRenderer.invoke('debug:clearLogs'),
  exportActionLogs: (payload) => ipcRenderer.invoke('logs:exportActions', payload),

  getConfig: () => ipcRenderer.invoke('config:get'),
  setConfig: (cfg) => ipcRenderer.invoke('config:set', cfg),
  testApiKey: (apiKey) => ipcRenderer.invoke('config:testApiKey', apiKey),
  exportConfig: () => ipcRenderer.invoke('config:export'),
  importConfig: () => ipcRenderer.invoke('config:import'),
  resetConfig: () => ipcRenderer.invoke('config:reset')
});