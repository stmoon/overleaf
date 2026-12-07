// Ctrl(⌘)+마우스 단어 뜻 말풍선 (PaperReviewer web/js/hover.js #hover-tip).
// 편집기와 PDF 미리보기가 함께 쓴다.
//  - 미리 준비한 뜻이 있으면 바로 보여준다
//  - 없으면 "..." 를 띄우고 0.3초 머문 뒤 짧은 뜻을 실시간으로 묻는다
import { aiApi, errorMessage, usableProvider } from './api'
import { prepStatus } from './prep-client'

const LIVE_DELAY = 300

export type Box = { left: number; right: number; top: number; bottom: number; width: number }

export type TipHit = {
  /** 같은 단어를 다시 그리지 않으려고 쓰는 값 (위치 포함) */
  key: string
  word: string
  /** 실시간으로 물을 때 같이 보내는 문장 */
  sentence: string | null
  box: Box
  /** 미리 준비한 뜻 */
  prepared: { word: string; meaning: string } | null
}

let tip: HTMLDivElement | null = null
let shown: string | null = null
let at: Box | null = null
let liveTimer: number | null = null
const liveCache = new Map<string, string>()

function ensureTip() {
  if (tip) return tip
  const style = document.createElement('style')
  style.textContent = `
#paper-hover-tip { position: fixed; z-index: 2000; pointer-events: none; max-width: 320px; padding: 4px 10px;
  border-radius: 8px; font: 13px/1.5 "Pretendard", "Noto Sans KR", sans-serif; color: #fff; background: #3b2a6b;
  box-shadow: 0 3px 10px #0004; }
#paper-hover-tip::before { content: ""; position: absolute; top: -6px; left: calc(var(--ax, 50%) - 6px);
  border: 6px solid transparent; border-top: 0; border-bottom-color: #3b2a6b; }
#paper-hover-tip b { margin-right: 6px; font-weight: 600; color: #d8ccff; }
#paper-hover-tip small { display: block; opacity: .7; font-size: 11px; }`
  document.head.append(style)
  tip = document.createElement('div')
  tip.id = 'paper-hover-tip'
  tip.hidden = true
  document.body.append(tip)
  return tip
}

/** 단어 가운데 아래에 말풍선, 꼬리가 단어를 가리킨다 (화면 끝에서는 안쪽으로) */
function paint(word: string, meaning: string, note?: string) {
  const el = ensureTip()
  const b = document.createElement('b')
  b.textContent = word
  el.replaceChildren(b, meaning)
  if (note) {
    const small = document.createElement('small')
    small.textContent = note
    el.append(small)
  }
  if (!at) return
  const w = el.offsetWidth
  const cx = at.left + at.width / 2
  const left = Math.min(Math.max(4, cx - w / 2), window.innerWidth - w - 4)
  el.style.left = `${left}px`
  el.style.top = `${at.bottom + 7}px`
  el.style.setProperty('--ax', `${cx - left}px`)
}

export function hideTip() {
  if (liveTimer != null) window.clearTimeout(liveTimer)
  liveTimer = null
  shown = null
  if (tip) tip.hidden = true
}

export function tipShown() {
  return shown != null
}

export function showTip(hit: TipHit | null) {
  if (!hit) return hideTip()
  if (hit.key === shown) return
  hideTip()
  const key = hit.key
  shown = key
  at = hit.box
  ensureTip().hidden = false
  if (hit.prepared) return paint(hit.prepared.word, hit.prepared.meaning)

  // 아직 준비되지 않은 단어: 0.3초 머물면 짧은 뜻을 묻는다
  const cacheKey = `${hit.word.toLowerCase()}\u0000${hit.sentence || ''}`
  const cached = liveCache.get(cacheKey)
  if (cached) return paint(hit.word, cached)
  const st = prepStatus()
  const note =
    st?.status === 'running' && st.total
      ? `뜻 준비 중 ${Math.floor((st.done / st.total) * 100)}%`
      : undefined
  paint(hit.word, '...', note)
  liveTimer = window.setTimeout(async () => {
    liveTimer = null
    try {
      const provider = await usableProvider()
      const result = await aiApi.define({
        provider,
        word: hit.word,
        sentence: hit.sentence || undefined,
        brief: true,
      })
      const meaning = result.text.split('\n')[0].trim()
      liveCache.set(cacheKey, meaning)
      if (shown === key) paint(hit.word, meaning)
    } catch (err) {
      if (shown === key) paint(hit.word, errorMessage(err))
    }
  }, LIVE_DELAY)
}
