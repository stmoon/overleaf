FROM node:22-alpine

ENV NODE_ENV=production \
    PORT=3080 \
    USAGE_LOG_PATH=/var/lib/ai-gateway/usage.jsonl

WORKDIR /app

# Zero npm dependencies: nothing to install.
COPY --chown=node:node package.json app.js index.js ./
COPY --chown=node:node lib ./lib

RUN mkdir -p /var/lib/ai-gateway && chown node:node /var/lib/ai-gateway
VOLUME ["/var/lib/ai-gateway"]

USER node
EXPOSE 3080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/health" >/dev/null || exit 1

CMD ["node", "index.js"]
