#!/usr/bin/env node
// ShockHub speech server: WebSocket STT for the desktop app (Windows + Linux).
const http = require('http');
const path = require('path');
const { WebSocketServer } = require('ws');
const { parseArgs, helpText } = require('./config');
const { tokenFromRequest, tokenAllowed } = require('./auth');
const protocol = require('../voice-server-protocol');

const VERSION = '0.2.1';

function loadWhisperEngine() {
  return require('../whisper-engine');
}

function loadRecognizer() {
  return require('../whisper-recognizer');
}

function start(cfg = parseArgs()) {
  if (cfg.help) {
    process.stdout.write(helpText());
    return null;
  }
  if (cfg.requireToken && !cfg.tokens.length) {
    throw new Error('A token is required when binding off localhost. Pass --token or set SHOCKHUB_TOKEN, or pass --allow-anonymous if you really mean it.');
  }
  if (cfg.threads > 0) process.env.SHOCKHUB_THREADS = String(cfg.threads);
  process.env.SHOCKHUB_ROOT = cfg.root;

  const WhisperEngine = cfg.engine === 'whisper' ? loadWhisperEngine() : null;
  const WhisperRecognizer = cfg.engine === 'whisper' ? loadRecognizer() : null;
  let vosk = null;
  let voskModel = null;
  if (cfg.engine === 'vosk') {
    vosk = require('./vosk-engine');
    if (!vosk.available()) throw new Error('Vosk is not installed. Run npm install vosk in this folder, or start the server with --engine whisper.');
    voskModel = vosk.load(cfg.root, cfg.model || undefined);
  }

  const clients = new Set();

  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if ((url.pathname === '/health' || url.pathname === '/') && req.method === 'GET') {
      const body = JSON.stringify({
        ok: true,
        service: 'shockhub-speech',
        version: VERSION,
        engine: cfg.engine,
        clients: clients.size,
        maxClients: cfg.maxClients,
        auth: Boolean(cfg.tokens.length)
      });
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(body);
      return;
    }
    if (url.pathname === protocol.STREAM_PATH) {
      res.writeHead(426, { 'Content-Type': 'text/plain' });
      res.end('Upgrade required');
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  });

  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (url.pathname !== protocol.STREAM_PATH) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }
    if (clients.size >= cfg.maxClients) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
      socket.destroy();
      return;
    }
    const early = tokenFromRequest(req, '');
    if (cfg.tokens.length && early && !tokenAllowed(early, cfg.tokens)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  wss.on('connection', (ws, req) => {
    const session = {
      hints: [],
      helloed: false,
      streams: new Map(),
      authed: !cfg.tokens.length || tokenAllowed(tokenFromRequest(req, ''), cfg.tokens)
    };
    clients.add(ws);

    const closeAuth = () => {
      try { ws.close(4001, 'Authorization failed'); } catch {}
    };

    const helloTimer = setTimeout(() => {
      if (!session.helloed) {
        try { ws.close(4002, 'hello timed out'); } catch {}
      }
    }, 8000);

    ws.on('message', (data, isBinary) => {
      if (isBinary || data instanceof Buffer && data.length && data[0] === protocol.AUDIO_TYPE) {
        if (!session.helloed || !session.authed) return;
        const frame = protocol.decodeAudio(data);
        if (!frame || !frame.samples.length) return;
        feed(session, frame.streamId, protocol.int16ToFloat(frame.samples));
        return;
      }
      let msg;
      try { msg = JSON.parse(String(data)); } catch { return; }
      if (msg?.type === 'hello') {
        clearTimeout(helloTimer);
        if (!session.authed) {
          session.authed = tokenAllowed(tokenFromRequest(req, msg.token), cfg.tokens);
        }
        if (cfg.tokens.length && !session.authed) {
          closeAuth();
          return;
        }
        session.helloed = true;
        session.hints = Array.isArray(msg.hints) ? msg.hints.map(String) : [];
        ws.send(JSON.stringify({
          type: 'ready',
          engine: cfg.engine,
          serverVersion: VERSION,
          version: protocol.VERSION,
          sampleRate: 16000
        }));
        return;
      }
      if (msg?.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong', t: msg.t }));
        return;
      }
      if (msg?.type === 'hints') {
        session.hints = Array.isArray(msg.hints) ? msg.hints.map(String) : [];
      }
    });

    ws.on('close', () => {
      clearTimeout(helloTimer);
      clients.delete(ws);
      session.streams.forEach((rec) => { try { rec.remove(); } catch {} });
      session.streams.clear();
    });
    ws.on('error', () => {});

    function phrasePrompt() {
      const phrases = (session.hints || []).map((p) => String(p || '').trim()).filter(Boolean);
      return phrases.length ? `${[...new Set(phrases)].join(', ')}.` : '';
    }

    function feed(sess, streamId, samples) {
      let rec = sess.streams.get(streamId);
      if (!rec) {
        rec = makeStream(sess, ws, streamId, phrasePrompt);
        sess.streams.set(streamId, rec);
      }
      rec._prompt = phrasePrompt;
      try { rec.acceptWaveformFloat(samples, 16000); } catch {}
    }

    function makeStream(sess, socket, streamId, promptFn) {
      if (cfg.engine === 'vosk') {
        const rec = new vosk.VoskStream(voskModel, 16000);
        rec.on('result', (m) => safeSend(socket, { type: 'final', text: m?.result?.text || '', streamId }));
        rec.on('partialresult', (m) => safeSend(socket, { type: 'partial', text: m?.result?.partial || '', streamId }));
        return rec;
      }
      const rec = new WhisperRecognizer(16000, {
        transcribe: async (audio, optional) => {
          const res = await WhisperEngine.transcribe(audio, {
            optional,
            prompt: (rec._prompt || promptFn)()
          });
          if (!res?.ok && !optional) safeSend(socket, { type: 'error', message: res?.error || 'transcribe failed' });
          if (res?.skipped) safeSend(socket, { type: 'busy' });
          return res;
        }
      });
      rec._prompt = promptFn;
      rec.on('result', (m) => safeSend(socket, { type: 'final', text: m?.result?.text || '', streamId }));
      rec.on('partialresult', (m) => safeSend(socket, { type: 'partial', text: m?.result?.partial || '', streamId }));
      return rec;
    }
  });

  function safeSend(ws, obj) {
    if (ws.readyState !== 1) return;
    try { ws.send(JSON.stringify(obj)); } catch {}
  }

  function stop() {
    for (const ws of clients) {
      try { ws.close(); } catch {}
    }
    clients.clear();
    try { wss.close(); } catch {}
    try { server.close(); } catch {}
    if (WhisperEngine) {
      try { WhisperEngine.stop(); } catch {}
    }
  }

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(cfg.port, cfg.bind, () => {
      const addr = server.address();
      const where = typeof addr === 'object' ? `${addr.address}:${addr.port}` : String(addr);
      console.log(`ShockHub speech server ${VERSION} listening on ${where} (${cfg.engine}, auth ${cfg.tokens.length ? 'on' : 'off'})`);
      resolve({ server, wss, stop, cfg, clients, address: where });
    });
  });
}

if (require.main === module) {
  start().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  });
}

module.exports = { start };
