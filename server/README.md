# ShockHub Speech Server

Offloads ShockHub voice recognition to another machine, a Docker host, or a Pterodactyl / Pelican game server. The desktop app still captures audio and decides when a phrase should fire. This process only turns audio into text.

Works on Windows and Linux. Recognition stays offline on the machine that runs this server. Nothing is sent to a third-party speech API.

The speech-server zip already includes the Whisper model (`ggml-base.en-q8_0.bin`), the Vosk small English model, and whisper.cpp binaries for Windows and Linux. The first start does not need a download.

## Quick start (Windows or Linux)

You need Node.js 20 or newer. For Vosk on the server use Node 20; the Vosk native module does not build on Node 22. Whisper works on either.

```bash
# from the ShockHub repo, or from an extracted speech-server zip
npm install --prefix server
./server/run.sh --bind 127.0.0.1 --port 47832
# Windows: server\run.cmd --bind 127.0.0.1 --port 47832
```

Or from the repo root:

```bash
npm run server -- --bind 127.0.0.1 --port 47832
```

If you are working from a git checkout that does not have `models/` and `whisper/` yet, run `npm run fetch-model` once first. Packaged zips already contain those files.

Then in ShockHub, open Voice Triggers, tick **Offload voice processing to server**, set the address to `127.0.0.1:47832`, and hit Test connection. The app sends its current engine (Whisper or Vosk) and trigger phrases to the server.

## Docker / Portainer

The published image is `ghcr.io/imlunauwu/shockhub-speech:0.2.2`. It bakes in both models, the Linux whisper.cpp binaries, and Vosk, so the container is ready on first start.

In Portainer, add a new stack and paste `server/docker-compose.yml`. Set `SHOCKHUB_TOKEN` to a long random secret. The stack publishes port 47832.

From a shell:

```bash
export SHOCKHUB_TOKEN=pick-a-long-random-token
docker compose -f server/docker-compose.yml up -d
```

To build the image yourself from a checkout that contains `server/`, `models/`, and `whisper/linux-x64`:

```bash
export SHOCKHUB_TOKEN=pick-a-long-random-token
docker compose -f server/docker-compose.build.yml up -d --build
```

In ShockHub, use address `YOUR_HOST:47832` and the same token. If you put the container behind HTTPS (Caddy, nginx, Cloudflare, etc.), use `wss://your.domain`.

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

Both engines ship with the zip and the Docker image. The ShockHub app tells the server which engine to use.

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

Import `server/pterodactyl-egg.json` as an egg (Pelican can import a Pterodactyl egg). Use a Node.js 20 yolk so both Whisper and Vosk work (Vosk does not build on Node 22). Set a token of at least 8 characters, then upload the speech-server zip (the one that includes `models/` and `whisper/`) into the server files and run the install script.

You can instead set **Download URL** to a zip you already host that includes those models and binaries. The install script does not download models from third-party sites.

Startup binds `0.0.0.0` on the allocation port. After it prints `listening on`, point ShockHub at `your-node-ip:PORT` (or `wss://...` if your node has a proxy with TLS).

## Protocol (for testers)

The app streams 16 kHz mono PCM (s16le) over a WebSocket and, on connect (and whenever you change them), sends the selected engine, optional model, and trigger phrase hints. The server applies those per client. It replies with JSON `{ "type": "partial"|"final", "text": "..." }`. Phrase matching and trigger firing always happen in ShockHub, not here.
