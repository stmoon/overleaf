#!/usr/bin/env bash
# 이미지 빌드
#   1) 이 저장소 소스로 Overleaf CE 이미지 (수정한 web·clsi 포함, webpack 빌드 포함)
#   2) 그 위에 Pandoc·저널 템플릿·TeX 패키지 → paper/overleaf
#   3) ai-gateway, git-service
#
# 사용법: ./build.sh [all|overleaf|ce|services]
#   base 이미지(TeX Live·Node 포함)도 이 저장소의 server-ce/Dockerfile-base 로 직접 만든다.
#   Docker Hub 의 sharelatex/sharelatex-base:latest 는 소스보다 오래돼(corepack 등) 빌드가 깨지고
#   amd64 전용이다. 그래도 받아 쓰려면 BUILD_BASE=0 ./build.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
TARGET="${1:-all}"

CE_IMAGE="${PAPER_CE_IMAGE:-paper/overleaf-ce:latest}"
OVERLEAF_IMAGE="${PAPER_OVERLEAF_IMAGE:-paper/overleaf:latest}"
BASE_IMAGE="${OVERLEAF_BASE_TAG:-sharelatex/sharelatex-base:latest}"
# TeX 패키지 받을 미러 (기본 미러는 국내에서 매우 느리다. 미러가 하루쯤 뒤처지면 "older than the local installation" 으로 실패하니 다른 미러로. 네이버 미러는 2026-12 에 응답이 없어 카카오로 바꿈). 다른 곳이면 TEXLIVE_MIRROR=... 로 바꾼다
TEXLIVE_MIRROR="${TEXLIVE_MIRROR:-https://mirror.kakao.com/CTAN/systems/texlive/tlnet}"

build_ce() {
  if [ "${BUILD_BASE:-1}" = "1" ]; then
    BASE_IMAGE="paper/overleaf-base:latest"
    # base(TeX Live 설치)는 오래 걸리므로 이미 있으면 다시 만들지 않는다. 새로 만들려면 REBUILD_BASE=1
    if [ "${REBUILD_BASE:-0}" = "1" ] || ! docker image inspect "$BASE_IMAGE" >/dev/null 2>&1; then
      cp "$ROOT/server-ce/.dockerignore" "$ROOT/.dockerignore"
      docker build --file "$ROOT/server-ce/Dockerfile-base" --tag "$BASE_IMAGE" "$ROOT"
    fi
  else
    docker pull "$BASE_IMAGE"
  fi
  # 공식 Makefile 과 같은 방식: server-ce/.dockerignore 를 루트에 두고 루트를 컨텍스트로.
  # 로컬 yarn 설치 결과(.yarn/cache 등)는 이미지에 필요 없으므로 함께 제외한다.
  cp "$ROOT/server-ce/.dockerignore" "$ROOT/.dockerignore"
  printf '%s\n' .yarn/cache .yarn/unplugged .yarn/install-state.gz '**/node_modules' >> "$ROOT/.dockerignore"
  DOCKER_BUILDKIT=1 docker build \
    --build-arg OVERLEAF_BASE_TAG="$BASE_IMAGE" \
    --file "$ROOT/server-ce/Dockerfile" \
    --tag "$CE_IMAGE" \
    "$ROOT"
}

build_overleaf() {
  DOCKER_BUILDKIT=1 docker build \
    --build-arg OVERLEAF_CE_IMAGE="$CE_IMAGE" \
    ${PANDOC_VERSION:+--build-arg PANDOC_VERSION="$PANDOC_VERSION"} \
    ${TEXLIVE_MIRROR:+--build-arg TEXLIVE_MIRROR="$TEXLIVE_MIRROR"} \
    --build-context paper="$ROOT/paper" \
    --tag "$OVERLEAF_IMAGE" \
    "$HERE/overleaf"
}

build_services() {
  docker build --file "$ROOT/services/ai-gateway/Dockerfile" \
    --tag "${PAPER_AI_GATEWAY_IMAGE:-paper/ai-gateway:latest}" "$ROOT/services/ai-gateway"
  DOCKER_BUILDKIT=1 docker build \
    ${PANDOC_VERSION:+--build-arg PANDOC_VERSION="$PANDOC_VERSION"} \
    --build-context paper="$ROOT/paper" \
    --tag "${PAPER_GIT_SERVICE_IMAGE:-paper/git-service:latest}" "$ROOT/services/git-service"
}

case "$TARGET" in
  ce) build_ce ;;
  overleaf) build_overleaf ;;
  services) build_services ;;
  all)
    build_ce
    build_overleaf
    build_services
    ;;
  *)
    echo "usage: $0 [all|ce|overleaf|services]" >&2
    exit 2
    ;;
esac
