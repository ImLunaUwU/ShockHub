# ShockHub speech server (Linux). Whisper and Vosk models plus linux whisper.cpp binaries are baked in.
FROM node:20-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates tar libstdc++6 python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Slim install: only what the server needs, not the Electron app. Include optional Vosk.
COPY server/package.json /app/package.json
RUN CXXFLAGS="-fpermissive" npm install --omit=dev \
  && node -e "require('ws'); require('vosk');"

COPY server /app/server
COPY scripts/fetch-model.js /app/scripts/fetch-model.js
COPY whisper-engine.js whisper-recognizer.js voice-server-protocol.js /app/
COPY models/ggml-base.en-q8_0.bin models/vosk-model-small-en-us-0.15.tar.gz /app/models/
COPY whisper/linux-x64 /app/whisper/linux-x64

ENV NODE_ENV=production \
    SHOCKHUB_ROOT=/app \
    SHOCKHUB_BIND=0.0.0.0 \
    SHOCKHUB_PORT=47832

COPY server/docker-entrypoint.sh /app/docker-entrypoint.sh
RUN chmod +x /app/docker-entrypoint.sh /app/server/run.sh /app/whisper/linux-x64/whisper-server

EXPOSE 47832
ENTRYPOINT ["/app/docker-entrypoint.sh"]
