# ShockHub Speech Server

Offloads ShockHub voice recognition to another machine, a Docker host, or a Pterodactyl / Pelican game server. The desktop app still captures audio and decides when a phrase should fire. This process only turns audio into text.

Works on Windows and Linux. Recognition stays offline on the machine that runs this server. Nothing is sent to a third-party speech API.

## Quick start (Windows or Linux)

You need Node.js 20 or newer.

```bash
# from the ShockHub repo, or from a extracted speech-server zip
npm install --prefix server
# the run script also fetches the speech models (~120 MB) on first run
./server/run.sh --bind 127.0.0.1 --port 47832
# Windows: server\run.cmd --bind 127.0.0.1 --port 47832
```

Or from the repo root:

```bash
npm run fetch-model
npm run server -- --bind 127.0.0.1 --port 47832
```

Then in ShockHub, open Voice Triggers, tick **Offload voice processing to server**, set the address to `127.0.0.1:47832`, and hit Test connection. The app sends its current engine (Whisper or Vosk) and trigger phrases to the server.

## Docker

From the repo root (or any checkout that contains `server/`):

```bash
export SHOCKHUB_TOKEN=pick-a-long-random-token
docker compose -f server/docker-compose.yml up -d
```

The compose file publishes port 47832 and stores models in a volume. In ShockHub, use address `YOUR_HOST:47832` and the same token. If you put the container behind HTTPS (Caddy, nginx, Cloudflare, etc.), use `wss://your.domain`.

## Options

| Flag | Environment | Default | What it does |
|---|---|---|---|
| `--port`, `-p` | `SHOCKHUB_PORT` | `47832` | Listen port |
| `--bind`, `-b` | `SHOCKHUB_BIND` | `127.0.0.1` | Bind address |
| `--token`, `-t` | `SHOCKHUB_TOKEN` | empty | Auth token (comma-separated for more than one) |
| `--engine`, `-e` | `SHOCKHUB_ENGINE` | `whisper` | Default only if a client does not send one (`whisper` or `vosk`). The ShockHub app sends its own engine on connect. |
| `--threads` | `SHOCKHUB_THREADS` | auto | Whisper CPU threads |
| `--max-clients` | `SHOCKHUB_MAX_CLIENTS` | `8` | Max connected ShockHub apps |
| `--model` | `SHOCKHUB_MODEL` | bundled | Optional path to a model file or Vosk folder |
| `--allow-anonymous` | `SHOCKHUB_ALLOW_ANONYMOUS=1` | off | Allow no token when bound off localhost |

A token is required by default when `--bind` is not localhost. Health check: `GET /health`.

The WebSocket path is `/v1/stream`. The ShockHub app adds that path for you if you only type the host.

Vosk is optional. `whisper` is the default. To use Vosk on the server, install the optional `vosk` package (`npm install vosk` in `server/`) and start with `--engine vosk`.

## Hosting it for other people (or yourself, off-LAN)

Do not expose this with `--allow-anonymous` on a public address.

1. Pick a long random token.
2. Bind on localhost or a private interface, or bind `0.0.0.0` only on a firewalled host.
3. Put a reverse proxy in front with TLS. Example nginx snippet:

```nginx
location /v1/stream {
    proxy_pass http://127.0.0.1:47832;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_read_timeout 3600s;
}
location /health {
    proxy_pass http://127.0.0.1:47832/health;
}
```

4. In ShockHub, use `wss://your.domain` and the token.

## Pterodactyl / Pelican

Import `server/pterodactyl-egg.json` as an egg (Pelican can import a Pterodactyl egg). Use a Node.js 22 (or 20) yolk. Set a token of at least 8 characters, then either:

- set **Download URL** to a zip/tar of this repo or the speech-server pack, and run the install script, or
- upload the speech-server pack into the server files and run the install script.

Startup binds `0.0.0.0` on the allocation port. After it prints `listening on`, point ShockHub at `your-node-ip:PORT` (or `wss://...` if your node has a proxy with TLS).

## Protocol (for testers)

The app streams 16 kHz mono PCM (s16le) over a WebSocket and, on connect (and whenever you change them), sends the selected engine, optional model, and trigger phrase hints. The server applies those per client. It replies with JSON `{ "type": "partial"|"final", "text": "..." }`. Phrase matching and trigger firing always happen in ShockHub, not here.
