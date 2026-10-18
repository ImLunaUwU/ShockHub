// Voice / audio command triggers: local speech-to-text (Vosk WASM) + phrase matching.
(function() {
  let config = {
    enabled: false,
    source: 'loopback', // 'loopback' (whole system audio), 'apps' (chosen processes) or 'device'
    deviceId: '',
    appKeys: [],
    engine: 'whisper', // 'whisper' (default, more accurate) or 'vosk' (lighter fallback)
    strictness: 'balanced', // global fuzzy-match tolerance; phrases may override
    triggers: []
  };

  let model = null;
  let modelUrlLoaded = null;
  let recognizer = null;
  let audioContext = null;
  let mediaStream = null;
  let sourceNode = null;
  let processorNode = null;
  let running = false;
  let starting = null;
  let haltedByEmergency = false;
  const lastFiredAt = new Map();
  let firedThisUtterance = new Map(); // streamId -> Set(trigger ids)
  const appRecognizers = new Map(); // streamId -> recognizer (per-application capture)
  let unsubscribePcm = null;
  let appCaptureActive = false;
  let unsubscribeAppStatus = null;
  const transcriptListeners = [];
  const statusListeners = [];
  const fireListeners = [];

  function emit(list, payload) {
    list.forEach((fn) => { try { fn(payload); } catch {} });
  }

  function setStatus(status, message = '') {
    emit(statusListeners, { status, message, running });
  }

  async function ensureModel() {
    const res = await window.api.voiceGetModelUrl();
    if (!res?.ok || !res.url) throw new Error(res?.error || 'Speech model unavailable');
    if (model && modelUrlLoaded === res.url) return model;
    if (!window.Vosk?.createModel) throw new Error('Vosk engine failed to load');
    setStatus('loading', 'loading speech model...');
    model = await window.Vosk.createModel(res.url);
    modelUrlLoaded = res.url;
    return model;
  }

  async function openStream() {
    if (config.source === 'device') {
      const audio = {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false
      };
      if (config.deviceId) audio.deviceId = { exact: config.deviceId };
      return navigator.mediaDevices.getUserMedia({ audio, video: false });
    }

    // Desktop audio loopback (Windows). Main process answers with audio: 'loopback'.
    const stream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
    stream.getVideoTracks().forEach((t) => { t.stop(); stream.removeTrack(t); });
    if (!stream.getAudioTracks().length) {
      throw new Error('System audio loopback not available on this OS; pick an input device instead');
    }
    return stream;
  }

  // Live provider list first; fall back to the shockers saved in config if the provider is unreachable.
  async function resolveShockers() {
    try {
      const live = await window.api.getShockers();
      if (Array.isArray(live) && live.length) return live;
    } catch (error) {
      console.warn('[shockers] live fetch failed, using saved shockers', error?.message || error);
    }
    const saved = await window.api.listConfiguredShockers();
    return Array.isArray(saved) ? saved : [];
  }

  async function fireTrigger(trig, text) {
    const now = Date.now();
    const cooldown = Math.max(0, Number(trig.cooldownMs) || 0);
    const last = lastFiredAt.get(trig.id) || 0;
    if (now - last < cooldown) return;
    lastFiredAt.set(trig.id, now);

    const allShockers = await resolveShockers();
    if (!Array.isArray(allShockers) || allShockers.length === 0) return;
    let targets = allShockers;
    if (Array.isArray(trig.targetShockerIds) && trig.targetShockerIds.length > 0) {
      targets = allShockers.filter((s) => trig.targetShockerIds.includes(s.id));
    }
    if (!targets.length) return;

    const type = ['Shock', 'Vibrate', 'Sound'].includes(trig.action) ? trig.action : 'Vibrate';
    const intensity = Math.max(1, Math.min(100, Number(trig.intensity) || 20));
    const duration = Math.max(100, Math.min(30000, Number(trig.duration) || 300));

    emit(fireListeners, { trigger: trig, text, type, intensity, duration, count: targets.length });
    await window.api.control(targets.map((s) => ({
      id: s.id,
      type,
      intensity,
      overrideIntensity: true,
      duration,
      source: `voice-trigger:${trig.phrase}`
    })));
  }

  function handleText(text, isFinal, streamId = 'main') {
    if (!text) return;
    emit(transcriptListeners, { text, final: isFinal, streamId });
    if (!running || haltedByEmergency) return;

    if (!firedThisUtterance.has(streamId)) firedThisUtterance.set(streamId, new Set());
    const fired = firedThisUtterance.get(streamId);
    const matches = window.voiceMatcher.findMatches(text, config.triggers, { strictness: config.strictness });
    for (const trig of matches) {
      if (fired.has(trig.id)) continue;
      fired.add(trig.id);
      fireTrigger(trig, text).catch((error) => {
        console.error('[voice] trigger failed', error);
        setStatus('error', `trigger "${trig.phrase}" failed: ${error?.message || 'unknown error'}`);
      });
    }
    if (isFinal) firedThisUtterance.delete(streamId);
  }

  function phrasePrompt() {
    const phrases = (config.triggers || []).filter((t) => t.enabled !== false && t.phrase).map((t) => String(t.phrase).trim());
    return phrases.length ? `${[...new Set(phrases)].join(', ')}.` : '';
  }

  function makeRecognizer(sampleRate, streamId) {
    const rec = config.engine === 'vosk'
      ? new model.KaldiRecognizer(sampleRate)
      : new window.WhisperRecognizer(sampleRate, {
        transcribe: async (audio, optional) => {
          const res = await window.api.whisperTranscribe(audio, optional, phrasePrompt());
          if (!res?.ok && !optional) setStatus('error', `speech engine: ${res?.error || 'failed'}`);
          return res;
        }
      });
    rec.on('result', (m) => handleText(m?.result?.text || '', true, streamId));
    rec.on('partialresult', (m) => handleText(m?.result?.partial || '', false, streamId));
    return rec;
  }

  async function startAppCapture(systemMode = false) {
    const keys = systemMode ? ['@system'] : (Array.isArray(config.appKeys) ? config.appKeys : []);
    if (!keys.length) throw new Error('Pick at least one application to listen to');
    unsubscribePcm = window.api.onVoicePcm(({ streamId, samples }) => {
      if (!running) return;
      let rec = appRecognizers.get(streamId);
      if (!rec) {
        rec = makeRecognizer(16000, streamId);
        appRecognizers.set(streamId, rec);
      }
      try { rec.acceptWaveformFloat(samples, 16000); } catch {}
    });
    unsubscribeAppStatus = window.api.onVoiceAppStatus(({ streams, apps }) => {
      if (!running) return;
      setStatus('listening', streams
        ? `listening to ${apps.join(', ')} (${streams} stream${streams === 1 ? '' : 's'})`
        : 'waiting for selected applications to play audio...');
    });
    appCaptureActive = true;
    const res = await window.api.voiceStartApps(keys);
    if (!res?.ok) throw new Error(res?.error || 'Per-application capture failed');
  }

  async function startListening() {
    if (running) return true;
    if (starting) return starting;
    starting = (async () => {
      try {
        haltedByEmergency = false;
        if (config.engine === 'vosk') {
          await ensureModel();
        } else {
          setStatus('loading', 'starting Whisper...');
          const warm = await window.api.whisperWarmup();
          if (!warm?.ok) throw new Error(`Whisper unavailable: ${warm?.error || 'unknown error'} (switch the engine to Vosk)`);
        }
        setStatus('starting', 'opening audio...');
        if (config.source === 'apps') {
          running = true;
          await startAppCapture();
          setStatus('listening', 'listening to selected applications');
          return true;
        }
        if (config.source === 'loopback' && window.api?.platform === 'linux') {
          running = true;
          await startAppCapture(true);
          setStatus('listening', 'listening (system audio monitor)');
          return true;
        }
        mediaStream = await openStream();
        audioContext = new AudioContext();
        recognizer = makeRecognizer(audioContext.sampleRate, 'main');

        sourceNode = audioContext.createMediaStreamSource(mediaStream);
        processorNode = audioContext.createScriptProcessor(4096, 1, 1);
        processorNode.onaudioprocess = (event) => {
          try { recognizer?.acceptWaveform(event.inputBuffer); } catch {}
        };
        sourceNode.connect(processorNode);
        // ScriptProcessor needs a destination to run; route through a muted gain.
        const mute = audioContext.createGain();
        mute.gain.value = 0;
        processorNode.connect(mute);
        mute.connect(audioContext.destination);

        mediaStream.getAudioTracks().forEach((t) => {
          t.onended = () => { if (running) stopListening('audio source ended'); };
        });
        running = true;
        setStatus('listening', config.source === 'device' ? 'listening (input device)' : 'listening (system audio)');
        return true;
      } catch (error) {
        console.error('[voice] start failed', error);
        stopListening();
        setStatus('error', error?.message || String(error));
        return false;
      } finally {
        starting = null;
      }
    })();
    return starting;
  }

  function stopListening(reason = 'stopped') {
    running = false;
    try { processorNode && (processorNode.onaudioprocess = null); } catch {}
    try { sourceNode?.disconnect(); } catch {}
    try { processorNode?.disconnect(); } catch {}
    try { recognizer?.remove(); } catch {}
    try { mediaStream?.getTracks().forEach((t) => t.stop()); } catch {}
    try { audioContext?.close(); } catch {}
    recognizer = null; sourceNode = null; processorNode = null; mediaStream = null; audioContext = null;
    try { unsubscribePcm?.(); } catch {}
    try { unsubscribeAppStatus?.(); } catch {}
    unsubscribePcm = null; unsubscribeAppStatus = null;
    if (appCaptureActive) window.api?.voiceStopApps?.().catch(() => {});
    appCaptureActive = false;
    appRecognizers.forEach((r) => { try { r.remove(); } catch {} });
    appRecognizers.clear();
    firedThisUtterance = new Map();
    setStatus('stopped', reason);
  }

  async function apply() {
    if (config.enabled) {
      const appsKey = (config.appKeys || []).slice().sort().join('|');
      const needsRestart = running && (config.source !== apply.lastSource
        || config.deviceId !== apply.lastDevice || appsKey !== apply.lastApps || config.engine !== apply.lastEngine);
      if (needsRestart) stopListening('restarting');
      apply.lastSource = config.source; apply.lastDevice = config.deviceId; apply.lastApps = appsKey; apply.lastEngine = config.engine;
      return startListening();
    }
    stopListening();
    return true;
  }

  window.voiceTriggers = {
    init(cfg = {}) { config = { ...config, ...cfg }; return apply(); },
    update(cfg = {}) { config = { ...config, ...cfg }; return apply(); },
    // Called on emergency stop: stop listening and refuse to fire until re-enabled.
    halt() {
      haltedByEmergency = true;
      config.enabled = false;
      stopListening('halted by emergency stop');
    },
    isRunning: () => running,
    listApps: () => window.api.voiceListApps(),
    async listInputDevices() {
      const devices = await navigator.mediaDevices.enumerateDevices();
      return devices.filter((d) => d.kind === 'audioinput');
    },
    onTranscript: (fn) => transcriptListeners.push(fn),
    onStatus: (fn) => statusListeners.push(fn),
    onFire: (fn) => fireListeners.push(fn)
  };
})();
