# ShockHub speech server (Linux). Models are fetched on first start into /app/models.
FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates tar unzip \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Slim install: only what the server needs, not the Electron app.
COPY server/package.json /app/package.json
RUN npm install --omit=dev

COPY server /app/server
COPY scripts/fetch-model.js /app/scripts/fetch-model.js
COPY whisper-engine.js whisper-recognizer.js voice-server-protocol.js /app/

ENV NODE_ENV=production \
    SHOCKHUB_ROOT=/app \
    SHOCKHUB_BIND=0.0.0.0 \
    SHOCKHUB_PORT=47832 \
    FETCH_MODEL_PLATFORMS=linux-x64

COPY server/docker-entrypoint.sh /app/docker-entrypoint.sh
RUN chmod +x /app/docker-entrypoint.sh /app/server/run.sh

EXPOSE 47832
ENTRYPOINT ["/app/docker-entrypoint.sh"]
