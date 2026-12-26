// 도움말 > Claude 연결 (MCP): 이 Overleaf 에 Claude 를 붙이는 주소와 명령을 보여 주고 복사하게 한다.
//  - 공개 주소(claude.ai·ChatGPT 커넥터용, OAuth 로그인), 이 서버 주소, Claude Code 명령
//  - 토큰은 /paper/mcp 화면에서 만든다 (그때 한 번만 보인다)

type McpInfo = { mcpUrl: string; publicMcpUrl: string | null; tokenPage: string }

let open: HTMLDivElement | null = null

export async function openMcpDialog() {
  if (open) return
  let info: McpInfo
  try {
    const r = await fetch('/paper/mcp/info', { credentials: 'same-origin', headers: { Accept: 'application/json' } })
    if (!r.ok) throw new Error(String(r.status))
    info = await r.json()
  } catch {
    info = { mcpUrl: `${window.location.origin}/mcp`, publicMcpUrl: null, tokenPage: '/paper/mcp' }
  }
  const main = info.publicMcpUrl || info.mcpUrl
  const cmd = `claude mcp add --transport http --scope user overleaf ${main} --header "Authorization: Bearer <토큰>"`

  const back = document.createElement('div')
  back.style.cssText =
    'position:fixed;inset:0;z-index:2000;background:rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center'
  const box = document.createElement('div')
  box.setAttribute('role', 'dialog')
  box.setAttribute('aria-label', 'Claude 연결 (MCP)')
  box.style.cssText =
    'width:min(640px,92vw);max-height:86vh;overflow:auto;background:#fff;color:#1f2937;border-radius:10px;' +
    'padding:18px 20px;box-shadow:0 12px 40px rgba(0,0,0,.3);font:14px/1.6 "Pretendard","Noto Sans KR",system-ui,sans-serif'

  const h = document.createElement('div')
  h.style.cssText = 'display:flex;align-items:center;margin-bottom:6px'
  h.innerHTML = '<b style="font-size:17px;flex:1">Claude 연결 (MCP)</b>'
  const x = document.createElement('button')
  x.type = 'button'
  x.textContent = '✕'
  x.title = '닫기'
  x.style.cssText = 'border:0;background:none;font-size:16px;cursor:pointer;color:#6b7280'
  h.append(x)
  box.append(h)

  const p = (html: string) => {
    const el = document.createElement('div')
    el.style.cssText = 'margin:4px 0 10px;color:#4b5563;font-size:13px'
    el.innerHTML = html
    box.append(el)
  }
  const row = (label: string, value: string, note?: string) => {
    const wrap = document.createElement('div')
    wrap.style.cssText = 'margin:10px 0'
    const l = document.createElement('div')
    l.style.cssText = 'font-weight:600;font-size:13px;margin-bottom:3px'
    l.textContent = label
    const line = document.createElement('div')
    line.style.cssText = 'display:flex;gap:6px;align-items:stretch'
    const code = document.createElement('input')
    code.readOnly = true
    code.value = value
    code.style.cssText =
      'flex:1;min-width:0;font:12.5px ui-monospace,Menlo,monospace;padding:6px 8px;border:1px solid #d1d5db;' +
      'border-radius:6px;background:#f9fafb;color:#111827'
    code.addEventListener('focus', () => code.select())
    const b = document.createElement('button')
    b.type = 'button'
    b.textContent = '복사'
    b.style.cssText =
      'flex:none;border:0;border-radius:6px;padding:0 14px;background:#16a34a;color:#fff;cursor:pointer;font:inherit;font-size:13px'
    b.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(value)
      } catch {
        code.select()
        document.execCommand('copy')
      }
      b.textContent = '복사됨 ✓'
      window.setTimeout(() => (b.textContent = '복사'), 1500)
    })
    line.append(code, b)
    wrap.append(l, line)
    if (note) {
      const n = document.createElement('div')
      n.style.cssText = 'font-size:12px;color:#6b7280;margin-top:3px'
      n.textContent = note
      wrap.append(n)
    }
    box.append(wrap)
  }

  p('Claude 가 이 Overleaf 의 논문을 직접 읽고(장절·문단 번호 P), 문단을 고치고, 그림을 넣고, 컴파일하게 합니다.')
  if (info.publicMcpUrl) {
    row(
      'MCP 주소 (claude.ai · Claude Desktop · ChatGPT 커넥터)',
      info.publicMcpUrl,
      '설정 > 커넥터 > 사용자 지정 커넥터 추가에 이 주소를 넣으면 Overleaf 로그인 창이 뜹니다 (토큰 필요 없음).'
    )
  }
  if (!info.publicMcpUrl || info.mcpUrl !== info.publicMcpUrl) {
    row('이 서버의 MCP 주소', info.mcpUrl)
  }
  row('Claude Code 에 붙이기 (터미널 명령)', cmd, '<토큰> 자리에 아래 토큰 화면에서 만든 토큰을 넣습니다.')

  const foot = document.createElement('div')
  foot.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin-top:14px'
  const a = document.createElement('a')
  a.href = info.tokenPage
  a.target = '_blank'
  a.rel = 'noopener'
  a.textContent = '토큰 만들기·연결된 앱 관리 ↗'
  a.style.cssText = 'font-size:13px'
  const close = document.createElement('button')
  close.type = 'button'
  close.textContent = '닫기'
  close.style.cssText =
    'border:0;border-radius:6px;padding:5px 16px;background:#f3f4f6;color:#374151;cursor:pointer;font:inherit;font-size:13px'
  foot.append(a, close)
  box.append(foot)

  back.append(box)
  document.body.append(back)
  open = back
  const shut = () => {
    back.remove()
    open = null
    window.removeEventListener('keydown', onKey, true)
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      shut()
    }
  }
  window.addEventListener('keydown', onKey, true)
  x.addEventListener('click', shut)
  close.addEventListener('click', shut)
  back.addEventListener('mousedown', e => {
    if (e.target === back) shut()
  })
}
