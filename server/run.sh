#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
if ! command -v node >/dev/null; then
  echo "Node.js is required. Install Node 20 or newer, then run this again."
  exit 1
fi
if [ ! -d node_modules/ws ]; then
  if [ -f server/package.json ]; then
    (cd server && npm install)
    mkdir -p node_modules
    ln -sfn ../server/node_modules/ws node_modules/ws 2>/dev/null || true
  else
    npm install
  fi
fi
# Prefer the repo root install if present.
export SHOCKHUB_ROOT="$ROOT"
need_fetch=0
if [ ! -f models/ggml-base.en-q8_0.bin ]; then
  need_fetch=1
fi
if [ ! -f models/vosk-model-small-en-us-0.15.tar.gz ] && [ ! -d models/vosk-model-small-en-us-0.15 ]; then
  need_fetch=1
fi
if [ ! -f whisper/linux-x64/whisper-server ] && [ ! -f whisper/win32-x64/whisper-server.exe ]; then
  need_fetch=1
fi
if [ "$need_fetch" = "1" ]; then
  echo "Speech models or whisper.cpp binaries are missing. Fetching..."
  node scripts/fetch-model.js
fi
exec node server/index.js "$@"
