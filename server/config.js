// CLI + environment configuration for the speech server.
const path = require('path');
const { DEFAULT_PORT, isLoopbackBind, splitTokens } = require('../voice-server-protocol');

const ROOT = process.env.SHOCKHUB_ROOT || path.join(__dirname, '..');

function parseArgs(argv = process.argv.slice(2), env = process.env) {
  const cfg = {
    port: Number(env.SHOCKHUB_PORT) || DEFAULT_PORT,
    bind: env.SHOCKHUB_BIND || '127.0.0.1',
    tokens: splitTokens(env.SHOCKHUB_TOKEN || env.SHOCKHUB_TOKENS || ''),
    engine: String(env.SHOCKHUB_ENGINE || 'whisper').toLowerCase(),
    threads: env.SHOCKHUB_THREADS ? Number(env.SHOCKHUB_THREADS) : 0,
    maxClients: env.SHOCKHUB_MAX_CLIENTS ? Number(env.SHOCKHUB_MAX_CLIENTS) : 8,
    allowAnonymous: env.SHOCKHUB_ALLOW_ANONYMOUS === '1' || env.SHOCKHUB_ALLOW_ANONYMOUS === 'true',
    model: env.SHOCKHUB_MODEL || '',
    root: env.SHOCKHUB_ROOT || ROOT
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = argv[i + 1];
    const take = () => { i += 1; return next; };
    if (a === '--port' || a === '-p') cfg.port = Number(take());
    else if (a === '--bind' || a === '-b' || a === '--host') cfg.bind = String(take());
    else if (a === '--token' || a === '-t') cfg.tokens = splitTokens([cfg.tokens.join(','), take()].join(','));
    else if (a === '--engine' || a === '-e') cfg.engine = String(take()).toLowerCase();
    else if (a === '--threads') cfg.threads = Number(take());
    else if (a === '--max-clients') cfg.maxClients = Number(take());
    else if (a === '--model') cfg.model = String(take());
    else if (a === '--allow-anonymous') cfg.allowAnonymous = true;
    else if (a === '--help' || a === '-h') cfg.help = true;
  }
  if (!['whisper', 'vosk'].includes(cfg.engine)) cfg.engine = 'whisper';
  if (!Number.isFinite(cfg.port) || cfg.port < 1 || cfg.port > 65535) throw new Error('port must be 1-65535');
  if (!Number.isFinite(cfg.maxClients) || cfg.maxClients < 1) cfg.maxClients = 8;
  cfg.loopback = isLoopbackBind(cfg.bind);
  cfg.requireToken = !cfg.loopback && !cfg.allowAnonymous;
  return cfg;
}

function helpText() {
  return `ShockHub speech server

Usage:
  npm run server -- [options]
  node server/index.js [options]

Options:
  --port, -p          Listen port (default ${DEFAULT_PORT}, or SHOCKHUB_PORT)
  --bind, -b          Bind address (default 127.0.0.1, or SHOCKHUB_BIND)
  --token, -t         Auth token. Repeat or comma-separate for several (SHOCKHUB_TOKEN)
  --engine, -e        default if a client does not send one: whisper or vosk (SHOCKHUB_ENGINE)
  --threads           Whisper CPU threads (SHOCKHUB_THREADS)
  --max-clients       Max simultaneous WebSocket clients (default 8)
  --model             Optional path to a Whisper or Vosk model
  --allow-anonymous   Allow connections without a token when bound off localhost

A token is required by default when --bind is not localhost. For a machine
you expose to the internet, put this behind a reverse proxy with TLS and
connect from ShockHub with a wss:// URL.
`;
}

module.exports = { parseArgs, helpText, ROOT };
