// Voice / audio command triggers: local speech-to-text (Vosk WASM) + phrase matching.
(function() {
  let config = {
    enabled: false,
    source: 'loopback', // 'loopback' (desktop/VRChat audio) or 'device'
    deviceId: '',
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
  let firedThisUtterance = new Set();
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

    if (window.api?.platform !== 'win32') {
      // Linux/macOS: Chromium has no loopback capture; use a PulseAudio/PipeWire "Monitor of ..." source.
      const devices = await navigator.mediaDevices.enumerateDevices();
      const monitor = devices.find((d) => d.kind === 'audioinput' && /monitor/i.test(d.label || ''));
      if (!monitor) {
        throw new Error('No system audio monitor source found. On Linux use PulseAudio/PipeWire (pavucontrol) or pick an input device.');
      }
      return navigator.mediaDevices.getUserMedia({
        audio: { deviceId: { exact: monitor.deviceId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        video: false
      });
    }

    // Desktop audio loopback (Windows). Main process answers with audio: 'loopback'.
    const stream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
    stream.getVideoTracks().forEach((t) => { t.stop(); stream.removeTrack(t); });
    if (!stream.getAudioTracks().length) {
      throw new Error('System audio loopback not available on this OS; pick an input device instead');
    }
    return stream;
  }

  async function fireTrigger(trig, text) {
    const now = Date.now();
    const cooldown = Math.max(0, Number(trig.cooldownMs) || 0);
    const last = lastFiredAt.get(trig.id) || 0;
    if (now - last < cooldown) return;
    lastFiredAt.set(trig.id, now);

    const allShockers = await window.api.getShockers();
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

  function handleText(text, isFinal) {
    if (!text) return;
    emit(transcriptListeners, { text, final: isFinal });
    if (!running || haltedByEmergency) return;

    const matches = window.voiceMatcher.findMatches(text, config.triggers);
    for (const trig of matches) {
      if (firedThisUtterance.has(trig.id)) continue;
      firedThisUtterance.add(trig.id);
      fireTrigger(trig, text).catch((error) => {
        console.error('[voice] trigger failed', error);
        setStatus('error', error?.message || 'trigger failed');
      });
    }
    if (isFinal) firedThisUtterance = new Set();
  }

  async function startListening() {
    if (running) return true;
    if (starting) return starting;
    starting = (async () => {
      try {
        haltedByEmergency = false;
        await ensureModel();
        setStatus('starting', 'opening audio...');
        mediaStream = await openStream();
        audioContext = new AudioContext();
        recognizer = new model.KaldiRecognizer(audioContext.sampleRate);
        recognizer.on('result', (m) => handleText(m?.result?.text || '', true));
        recognizer.on('partialresult', (m) => handleText(m?.result?.partial || '', false));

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
    firedThisUtterance = new Set();
    setStatus('stopped', reason);
  }

  async function apply() {
    if (config.enabled) {
      const needsRestart = running && (config.source !== apply.lastSource || config.deviceId !== apply.lastDevice);
      if (needsRestart) stopListening('restarting');
      apply.lastSource = config.source; apply.lastDevice = config.deviceId;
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
    async listInputDevices() {
      const devices = await navigator.mediaDevices.enumerateDevices();
      return devices.filter((d) => d.kind === 'audioinput');
    },
    onTranscript: (fn) => transcriptListeners.push(fn),
    onStatus: (fn) => statusListeners.push(fn),
    onFire: (fn) => fireListeners.push(fn)
  };
})();
