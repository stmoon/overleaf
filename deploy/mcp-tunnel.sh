#!/usr/bin/env bash
# claude.ai·ChatGPT 커넥터용 공개 주소: Cloudflare 임시 터널로 바깥 관문(mcp-edge, 127.0.0.1:8780)만 인터넷에 연다.
# ※ 지금은 고정 주소 paper.suvlab.dev(./paper-tunnel.sh)를 쓴다. 이 임시 터널은 내려 두었다 (2026-12-19).
# 자비스 MCP 와 같은 방식 (Tailscale Funnel 은 claude.ai 커넥터 서버가 연결하지 못했다).
#   ./mcp-tunnel.sh install    터널을 launchd 로 등록·시작 (재부팅해도 다시 뜬다)
#   ./mcp-tunnel.sh url        지금 공개 MCP 주소 (claude.ai → 설정 → 커넥터 → 사용자 지정 커넥터 추가에 넣는다)
#   ./mcp-tunnel.sh status     터널·관문 상태
#   ./mcp-tunnel.sh uninstall  터널을 내린다 (바깥 공개 끝)
# 임시 터널이라 cloudflared 가 다시 뜨면 주소가 바뀐다 → 커넥터를 새 주소로 다시 추가한다.
set -euo pipefail
LABEL=com.paper-overleaf.mcp-tunnel
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/paper-overleaf-mcp-tunnel.log"
PORT="${PAPER_MCP_EDGE_PORT:-8780}"
CF="$(command -v cloudflared || echo /opt/homebrew/bin/cloudflared)"

url() {
  local h
  h=$(grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' "$LOG" 2>/dev/null | tail -1 || true)
  [[ -n "$h" ]] || { echo "터널 주소 없음 — ./mcp-tunnel.sh status 로 확인" >&2; return 1; }
  echo "$h/mcp"
}

case "${1:-}" in
  install)
    [[ -x "$CF" ]] || { echo "cloudflared 가 없습니다: brew install cloudflared" >&2; exit 1; }
    curl -sf -o /dev/null "http://127.0.0.1:$PORT/.well-known/oauth-authorization-server" ||
      { echo "관문(mcp-edge)이 응답하지 않습니다: docker compose up -d mcp-edge" >&2; exit 1; }
    mkdir -p "$(dirname "$PLIST")" "$(dirname "$LOG")"
    : > "$LOG"
    cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array>
    <string>$CF</string><string>tunnel</string><string>--no-autoupdate</string>
    <string>--url</string><string>http://127.0.0.1:$PORT</string>
  </array>
  <key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key><string>$LOG</string><key>StandardErrorPath</key><string>$LOG</string>
</dict></plist>
PL
    launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
    launchctl bootstrap "gui/$(id -u)" "$PLIST"
    for _ in $(seq 1 30); do url >/dev/null 2>&1 && break; sleep 1; done
    echo "공개 MCP 주소: $(url)"
    echo "토큰 화면에도 보이게 하려면 deploy/.env 에 PAPER_MCP_PUBLIC_URL=<주소에서 /mcp 뺀 것> 을 넣고 docker compose up -d overleaf"
    ;;
  url) url ;;
  status)
    launchctl print "gui/$(id -u)/$LABEL" 2>/dev/null | grep -E 'state|pid' | head -3 || echo "터널: 등록 안 됨"
    curl -s -o /dev/null -w "관문(127.0.0.1:$PORT): %{http_code}\n" "http://127.0.0.1:$PORT/.well-known/oauth-authorization-server" || true
    url 2>/dev/null || true
    ;;
  uninstall)
    launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
    rm -f "$PLIST"
    echo "터널을 내렸습니다 (바깥에서 더는 닿지 않습니다)"
    ;;
  *) sed -n '2,9p' "$0"; exit 1 ;;
esac
