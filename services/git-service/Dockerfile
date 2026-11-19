# syntax=docker/dockerfile:1
# Build context: services/git-service, plus the repo's paper/ dir as a named context:
#   docker build --build-context paper=paper -t paper/git-service services/git-service
FROM node:22-bookworm-slim AS node

FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      git ca-certificates openssh-client tini \
      wget latexdiff latexmk \
      texlive-latex-recommended texlive-latex-extra texlive-publishers \
      texlive-science texlive-fonts-recommended texlive-bibtex-extra \
      texlive-plain-generic \
 && rm -rf /var/lib/apt/lists/*

# Pandoc — Overleaf 이미지(deploy/overleaf/Dockerfile)와 같은 버전으로 고정해
# 컴파일 결과와 latexdiff 결과가 같은 LaTeX 에서 나오게 한다
ARG PANDOC_VERSION=3.6.4
RUN arch="$(dpkg --print-architecture)" \
 && wget -q -O /tmp/pandoc.deb \
      "https://github.com/jgm/pandoc/releases/download/${PANDOC_VERSION}/pandoc-${PANDOC_VERSION}-1-${arch}.deb" \
 && dpkg -i /tmp/pandoc.deb \
 && rm /tmp/pandoc.deb

# Node 22 from the official image (no NodeSource repo needed)
COPY --from=node /usr/local/bin/node /usr/local/bin/node

RUN groupadd --system --gid 1001 gitsvc \
 && useradd --system --uid 1001 --gid gitsvc --home-dir /var/lib/git-service --create-home gitsvc \
 && mkdir -p /var/lib/git-service/repos \
 && chown -R gitsvc:gitsvc /var/lib/git-service

COPY . /app/
COPY --from=paper . /paper/
RUN chmod +x /paper/bin/md2tex.sh

ENV NODE_ENV=production \
    PORT=3090 \
    REPOS_DIR=/var/lib/git-service/repos \
    MD2TEX=/paper/bin/md2tex.sh \
    LATEXMK=latexmk \
    LATEXDIFF=latexdiff \
    DIFF_TIMEOUT_MS=120000

WORKDIR /app
USER gitsvc
VOLUME ["/var/lib/git-service/repos"]
EXPOSE 3090
HEALTHCHECK --interval=30s --timeout=5s CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3090)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "index.js"]
