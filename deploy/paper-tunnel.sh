#!/usr/bin/env bash
# 고정 주소 paper.suvlab.dev : Cloudflare 이름 있는 터널(paper-overleaf)로 이 맥미니를 인터넷에 연다.
#   ./paper-tunnel.sh install mcp    MCP·OAuth 주소만 연다 (편집 화면은 404). Access 를 걸기 전 단계
#   ./paper-tunnel.sh install full   Overleaf 전체를 연다. 반드시 Cloudflare Access(로그인 관문)를 먼저 걸 것
#   ./paper-tunnel.sh status         터널 상태
#   ./paper-tunnel.sh uninstall      터널을 내린다 (바깥 공개 끝)
# MCP 경로(/mcp, OAuth)는 바깥 관문(mcp-edge, 127.0.0.1:8780)으로 보내 쿠키를 떼고 공개 주소를 알린다.
# 그 밖의 경로는 Overleaf(127.0.0.1:8080)로 간다 (full 일 때만).
# 사전 준비(한 번): cloudflared tunnel login → cloudflared tunnel create paper-overleaf → cloudflared tunnel route dns paper-overleaf paper.suvlab.dev
set -euo pipefail
NAME=paper-overleaf
HOST="${PAPER_PUBLIC_HOST:-paper.suvlab.dev}"
LABEL=com.paper-overleaf.paper-tunnel
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/paper-overleaf-paper-tunnel.log"
CONF="$HOME/.cloudflared/$NAME.yml"
CF="$(command -v cloudflared || echo /opt/homebrew/bin/cloudflared)"
EDGE="http://127.0.0.1:${PAPER_MCP_EDGE_PORT:-8780}"
SITE="http://127.0.0.1:${OVERLEAF_PORT:-8080}"
MCP_PATH='^/(mcp|\.well-known/oauth-(protected-resource|authorization-server)(/mcp)?|oauth/(register|token|authorize))$'

tunnel_id() { "$CF" tunnel list 2>/dev/null | awk -v n="$NAME" '$2==n {print $1}' | head -1; }

write_conf() {
  local id mode=$1
  id=$(tunnel_id)
  [[ -n "$id" ]] || { echo "터널 $NAME 이 없습니다 (위 사전 준비 참고)" >&2; exit 1; }
  {
    echo "tunnel: $id"
    echo "credentials-file: $HOME/.cloudflared/$id.json"
    echo "ingress:"
    echo "  - hostname: $HOST"
    echo "    path: '$MCP_PATH'"
    echo "    service: $EDGE"
    if [[ $mode == full ]]; then
      echo "  - hostname: $HOST"
      echo "    service: $SITE"
    fi
    echo "  - service: http_status:404"
  } > "$CONF"
  "$CF" tunnel --config "$CONF" ingress validate >/dev/null
}

case "${1:-}" in
  install)
    mode="${2:-}"
    [[ $mode == mcp || $mode == full ]] || { echo "사용: $0 install mcp|full" >&2; exit 1; }
    write_conf "$mode"
    mkdir -p "$(dirname "$PLIST")" "$(dirname "$LOG")"
    cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array>
    <string>$CF</string><string>tunnel</string><string>--no-autoupdate</string>
    <string>--config</string><string>$CONF</string><string>run</string>
  </array>
  <key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key><string>$LOG</string><key>StandardErrorPath</key><string>$LOG</string>
</dict></plist>
PL
    launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
    # bootout 은 비동기라 바로 bootstrap 하면 "Input/output error" 가 난다 → 내려갈 때까지 기다린다
    for _ in $(seq 1 20); do launchctl print "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || break; sleep 0.5; done
    launchctl bootstrap "gui/$(id -u)" "$PLIST"
    echo "터널 시작 ($mode): https://$HOST  (MCP 주소: https://$HOST/mcp)"
    ;;
  status)
    launchctl print "gui/$(id -u)/$LABEL" 2>/dev/null | grep -E '^\s*(state|pid) =' | head -2 || echo "터널: 등록 안 됨"
    grep -q "service: $SITE" "$CONF" 2>/dev/null && echo "모드: full (Overleaf 전체)" || echo "모드: mcp (MCP 주소만)"
    ;;
  uninstall)
    launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
    rm -f "$PLIST"
    echo "터널을 내렸습니다 (바깥에서 더는 닿지 않습니다)"
    ;;
  *) sed -n '2,10p' "$0"; exit 1 ;;
esac
