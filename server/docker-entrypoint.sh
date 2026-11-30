#!/bin/sh
set -e
cd /app
if [ ! -f models/ggml-base.en-q8_0.bin ] || [ ! -f whisper/linux-x64/whisper-server ]; then
  echo "Speech models or whisper.cpp binaries are missing from this image."
  exit 1
fi
# Default bind is all interfaces in the container. A token is required unless
# SHOCKHUB_ALLOW_ANONYMOUS=1 is set (not recommended off a private network).
BIND="${SHOCKHUB_BIND:-0.0.0.0}"
PORT="${SHOCKHUB_PORT:-47832}"
ENGINE="${SHOCKHUB_ENGINE:-whisper}"
THREADS="${SHOCKHUB_THREADS:-}"
MAX_CLIENTS="${SHOCKHUB_MAX_CLIENTS:-8}"
set -- node server/index.js --bind "$BIND" --port "$PORT" --engine "$ENGINE" --max-clients "$MAX_CLIENTS"
if [ -n "$SHOCKHUB_TOKEN" ]; then
  set -- "$@" --token "$SHOCKHUB_TOKEN"
fi
if [ -n "$THREADS" ]; then
  set -- "$@" --threads "$THREADS"
fi
if [ "$SHOCKHUB_ALLOW_ANONYMOUS" = "1" ] || [ "$SHOCKHUB_ALLOW_ANONYMOUS" = "true" ]; then
  set -- "$@" --allow-anonymous
fi
exec "$@"
