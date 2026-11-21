FROM node:22-alpine

ENV NODE_ENV=production \
    PORT=3080 \
    USAGE_LOG_PATH=/var/lib/ai-gateway/usage.jsonl

WORKDIR /app

# Claude Code CLI: CLAUDE_CODE_OAUTH_TOKEN(구독 토큰)으로 Claude 를 부를 때 쓴다.
# Alpine(musl)에서는 libgcc·libstdc++·ripgrep 이 필요하다.
ARG CLAUDE_CODE_VERSION=2.1.329
RUN apk add --no-cache libgcc libstdc++ ripgrep \
 && npm install -g @anthropic-ai/claude-code@${CLAUDE_CODE_VERSION} \
 && npm cache clean --force
ENV USE_BUILTIN_RIPGREP=0 \
    DISABLE_AUTOUPDATER=1

# 서비스 자체는 npm 의존성이 없다.
COPY --chown=node:node package.json app.js index.js ./
COPY --chown=node:node lib ./lib

RUN mkdir -p /var/lib/ai-gateway && chown node:node /var/lib/ai-gateway
VOLUME ["/var/lib/ai-gateway"]

USER node
EXPOSE 3080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/health" >/dev/null || exit 1

CMD ["node", "index.js"]
