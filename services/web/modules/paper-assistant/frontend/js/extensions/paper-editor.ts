// CodeMirror 확장
//  - 현재 편집기를 editorBridge 에 등록 (AI·Git 패널이 선택 영역을 읽고 고치도록)
//  - Ctrl(⌘)+마우스: 단어 뜻 (PaperReviewer web/js/hover.js 방식, 미리 준비한 뜻을 바로 보여줌)
//  - Mod-Alt-e: 선택 문단을 AI 패널에서 수정
import { EditorView, keymap, ViewPlugin, ViewUpdate } from '@codemirror/view'
import { Extension, Prec } from '@codemirror/state'
import { aiApi, errorMessage, usableProvider } from '../util/api'
import { editorBridge, openPaperRailTab } from '../util/editor-bridge'
import { syncPrep, wordMeaning, prepStatus } from '../util/prep-client'
import { frontMatterEnd, LETTER, splitSentences } from '../util/prep-text'

// ---- Ctrl(⌘)+마우스: 단어 뜻 ----
// PaperReviewer 와 같다.
//  - Ctrl 을 누른 채 단어 위로 가거나, 단어 위에서 Ctrl 을 누르면 단어 바로 아래 말풍선을 띄운다
//  - 그 문장의 어려운 단어 목록(미리 준비)을 먼저, 없으면 논문 단어 목록을 본다 → 서버에 묻지 않고 바로
//  - 둘 다 없을 때만 0.3초 머문 뒤 짧은 뜻을 실시간으로 묻는다
//  - Ctrl 을 떼거나, Ctrl 없이 움직이거나, 스크롤하면 숨긴다
// 맥은 ⌘ 도 된다. Ctrl(⌘)+클릭도 같은 말풍선을 띄운다(Overleaf 우클릭 메뉴 대신).

const LIVE_DELAY = 300
const SYNC_DELAY = 5000

type Hit = {
  word: string
  from: number
  sentence: string | null
  box: { left: number; right: number; top: number; bottom: number; width: number }
}

/** 마우스 아래 영어 단어 (마우스가 실제로 단어 위에 있을 때만) */
function hitAt(view: EditorView, x: number, y: number): Hit | null {
  const pos = view.posAtCoords({ x, y }, false)
  if (pos == null) return null
  const line = view.state.doc.lineAt(pos)
  const t = line.text
  const o = pos - line.from
  let a = o
  let b = o
  while (a > 0 && LETTER.test(t[a - 1])) a--
  while (b < t.length && LETTER.test(t[b])) b++
  if (b - a < 2) return null
  const start = view.coordsAtPos(line.from + a, 1)
  const end = view.coordsAtPos(line.from + b, -1)
  if (!start || !end) return null
  const box = {
    left: start.left,
    right: end.right,
    top: Math.min(start.top, end.top),
    bottom: Math.max(start.bottom, end.bottom),
    width: end.right - start.left,
  }
  if (x < box.left - 1 || x > box.right + 1 || y < box.top - 6 || y > box.bottom + 6) {
    return null
  }
  return {
    word: t.slice(a, b),
    from: line.from + a,
    sentence: sentenceAt(view, line.number, line.from + a),
    box,
  }
}

/** pos 가 든 문장 (빈 줄로 나뉜 문단 안에서, prep-text 와 같은 규칙) */
function sentenceAt(view: EditorView, lineNo: number, pos: number): string | null {
  const doc = view.state.doc
  // 앞부분 YAML 안은 문장 단위로 준비하지 않는다
  const head: string[] = []
  for (let i = 1; i <= Math.min(doc.lines, 200); i++) head.push(doc.line(i).text)
  if (lineNo <= frontMatterEnd(head)) return null
  let first = lineNo
  let last = lineNo
  while (first > 1 && doc.line(first - 1).text.trim()) first--
  while (last < doc.lines && doc.line(last + 1).text.trim()) last++
  const from = doc.line(first).from
  const text = doc.sliceString(from, doc.line(last).to)
  const s = splitSentences(text).find(s => pos - from >= s.from && pos - from < s.to)
  return s ? s.text : null
}

// ---- 말풍선 (PaperReviewer #hover-tip) ----

let tip: HTMLDivElement | null = null
let shown: string | null = null
let at: Hit['box'] | null = null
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

function hide() {
  if (liveTimer != null) window.clearTimeout(liveTimer)
  liveTimer = null
  shown = null
  if (tip) tip.hidden = true
}

function showHit(hit: Hit | null) {
  if (!hit) return hide()
  const key = `${hit.from}|${hit.word}|${Math.round(hit.box.left)}|${Math.round(hit.box.top)}`
  if (key === shown) return
  hide()
  shown = key
  at = hit.box
  ensureTip().hidden = false
  const m = wordMeaning(hit.sentence, hit.word)
  if (m) return paint(m.word, m.meaning)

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

const hoverController = ViewPlugin.fromClass(
  class {
    last: { x: number; y: number } | null = null
    syncTimer: number | null = null

    constructor(readonly view: EditorView) {
      window.addEventListener('keydown', this.onKeyDown, true)
      window.addEventListener('keyup', this.onKeyUp, true)
      window.addEventListener('mousemove', this.onWindowMove, true)
      window.addEventListener('blur', hide)
      window.addEventListener('scroll', hide, true)
      // 문서를 열면 아직 없는 단어·문장의 뜻을 미리 준비시킨다
      this.scheduleSync(500)
    }

    destroy() {
      window.removeEventListener('keydown', this.onKeyDown, true)
      window.removeEventListener('keyup', this.onKeyUp, true)
      window.removeEventListener('mousemove', this.onWindowMove, true)
      window.removeEventListener('blur', hide)
      window.removeEventListener('scroll', hide, true)
      if (this.syncTimer != null) window.clearTimeout(this.syncTimer)
      hide()
    }

    update(update: ViewUpdate) {
      if (update.docChanged) {
        hide()
        this.scheduleSync(SYNC_DELAY)
      }
    }

    scheduleSync(delay: number) {
      if (this.syncTimer != null) window.clearTimeout(this.syncTimer)
      this.syncTimer = window.setTimeout(() => {
        this.syncTimer = null
        syncPrep(this.view.state.doc.toString())
      }, delay)
    }

    inEditor(x: number, y: number) {
      const r = this.view.scrollDOM.getBoundingClientRect()
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
    }

    show(x: number, y: number) {
      showHit(this.inEditor(x, y) ? hitAt(this.view, x, y) : null)
    }

    onWindowMove = (e: MouseEvent) => {
      this.last = { x: e.clientX, y: e.clientY }
      if (!this.inEditor(e.clientX, e.clientY)) return
      if (e.ctrlKey || e.metaKey) this.show(e.clientX, e.clientY)
      else if (shown) hide()
    }

    onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return hide()
      if ((e.key === 'Control' || e.key === 'Meta') && this.last) {
        this.show(this.last.x, this.last.y)
      }
    }

    onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Control' || e.key === 'Meta') hide()
    }
  },
  {
    // Ctrl(⌘)+클릭: 커서 추가나 우클릭 메뉴(맥 Ctrl+클릭) 대신 뜻을 보여준다
    eventHandlers: {
      mousedown(event) {
        if (event.button !== 0 || !(event.ctrlKey || event.metaKey)) return false
        const hit = hitAt(this.view, event.clientX, event.clientY)
        if (!hit) return false
        event.preventDefault()
        showHit(hit)
        return true
      },
      contextmenu(event) {
        if (!event.ctrlKey) return false
        if (!hitAt(this.view, event.clientX, event.clientY)) return false
        event.preventDefault()
        event.stopPropagation()
        return true
      },
    },
  }
)

const rewriteKeymap = keymap.of([
  {
    key: 'Mod-Alt-e',
    run: () => {
      openPaperRailTab('paper-ai')
      return true
    },
  },
])

function bridgePlugin(docName: string | null) {
  return ViewPlugin.fromClass(
    class {
      constructor(readonly view: EditorView) {
        editorBridge.setView(view, docName)
      }

      update(update: ViewUpdate) {
        if (update.selectionSet || update.docChanged) {
          editorBridge.changed()
        }
        if (update.focusChanged && update.view.hasFocus) {
          editorBridge.setView(update.view, docName)
        }
      }

      destroy() {
        editorBridge.clearView(this.view)
      }
    }
  )
}

export const extension = (options: { docName?: string }): Extension => [
  bridgePlugin(options?.docName ?? null),
  // Overleaf 우클릭 메뉴(맥 Ctrl+클릭)보다 먼저 받도록 최우선
  Prec.highest(hoverController),
  rewriteKeymap,
]
