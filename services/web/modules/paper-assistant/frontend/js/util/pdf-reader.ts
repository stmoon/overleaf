// PDF 미리보기 안의 읽기 도움 (PaperReviewer 원문 PDF 읽기 방식)
//  - Ctrl(⌘)+마우스: 단어 바로 아래 말풍선에 뜻 (맞는 원고 문장의 어려운 단어 → 논문 단어 목록 → 실시간)
//  - 문장 클릭: 그 문장을 칠하고, 맞는 원고 문단을 아래 "문단 해석" 패널에 띄운다
//    (해석은 PDF 글이 아니라 원고 LaTeX/Markdown 문장으로 미리 준비한 것을 쓴다)
//  - 더블클릭(소스로 이동)과 글 선택은 그대로 둔다
import { editorBridge } from './editor-bridge'
import { hideTip, showTip, tipShown } from './hover-tip'
import { translationOf, wordMeaning } from './prep-client'
import { setMathText } from './math-text'
import { buildPdfIndex, PdfDoc, PdfIndex, PdfSentence, sentenceAt } from './pdf-text'
import { LETTER, SourceParagraph, SourceSentence } from './prep-text'
import { matchSource, sourceParagraphs } from './source-index'

/** PDF 에서 누른 문장에 맞는 원고 문단을 패널에 알린다 */
export const READ_EVENT = 'paper:read-source'
export type ReadEventDetail = {
  paragraph: SourceParagraph | null
  sentence: SourceSentence | null
}

type PageView = { div: HTMLDivElement }
export type Wrapper = {
  container: HTMLDivElement
  viewer: { pdfDocument?: PdfDoc | null; getPageView(i: number): PageView | undefined }
  eventBus: {
    on(name: string, fn: (e: any) => void): void
    off(name: string, fn: (e: any) => void): void
  }
}

const CLICK_DELAY = 260 // 더블클릭(SyncTeX)과 구별
const STYLE = `
.paper-read-layer { position: absolute; inset: 0; pointer-events: none; z-index: 3; }
.paper-read-hl { position: absolute; background: rgba(124, 58, 237, .16); border-bottom: 2px solid #7c3aed;
  border-radius: 2px; }
.paper-read-tr { position: absolute; box-sizing: border-box; padding: 2px 8px; border-radius: 3px;
  font: 12.5px/1.5 "Pretendard", "Noto Sans KR", sans-serif; color: #5b21b6; background: #f6f3ff;
  border-left: 3px solid #c4b5fd; box-shadow: 0 2px 6px rgba(0,0,0,.18); z-index: 4; }`

let styled = false
function ensureStyle() {
  if (styled) return
  styled = true
  const el = document.createElement('style')
  el.textContent = STYLE
  document.head.append(el)
}

const spanCache = new WeakMap<Element, HTMLElement[]>()
function spansOf(textLayer: Element) {
  let spans = spanCache.get(textLayer)
  // 글 레이어는 다 그려진 뒤에만 조각 수가 맞다
  if (!spans || !spans.length || !spans[0].isConnected) {
    spans = Array.from(textLayer.querySelectorAll<HTMLElement>('span:not(.markedContent)'))
    spanCache.set(textLayer, spans)
  }
  return spans
}

type Rect = { left: number; top: number; right: number; bottom: number }

export class PdfReader {
  index: PdfIndex | null = null
  indexing: PdfDoc | null = null
  open: PdfSentence | null = null
  last: { x: number; y: number } | null = null
  clickTimer: number | null = null
  lastKey: string | null = null

  constructor(readonly wrapper: Wrapper) {
    ensureStyle()
    const c = wrapper.container
    wrapper.eventBus.on('pagesinit', this.onPagesInit)
    wrapper.eventBus.on('textlayerrendered', this.onTextLayer)
    c.addEventListener('click', this.onClick)
    c.addEventListener('dblclick', this.onDblClick)
    c.addEventListener('contextmenu', this.onContextMenu, true)
    c.addEventListener('mousedown', this.onMouseDown, true)
    c.addEventListener('scroll', hideTip)
    window.addEventListener('mousemove', this.onMove, true)
    window.addEventListener('keydown', this.onKeyDown, true)
    window.addEventListener('keyup', this.onKeyUp, true)
    window.addEventListener('blur', hideTip)
    if (wrapper.viewer.pdfDocument) this.onPagesInit()
  }

  destroy() {
    const c = this.wrapper.container
    this.wrapper.eventBus.off('pagesinit', this.onPagesInit)
    this.wrapper.eventBus.off('textlayerrendered', this.onTextLayer)
    c.removeEventListener('click', this.onClick)
    c.removeEventListener('dblclick', this.onDblClick)
    c.removeEventListener('contextmenu', this.onContextMenu, true)
    c.removeEventListener('mousedown', this.onMouseDown, true)
    c.removeEventListener('scroll', hideTip)
    window.removeEventListener('mousemove', this.onMove, true)
    window.removeEventListener('keydown', this.onKeyDown, true)
    window.removeEventListener('keyup', this.onKeyUp, true)
    window.removeEventListener('blur', hideTip)
    this.close()
    hideTip()
  }

  // ---- 새 PDF: 글을 문장으로 나눠 위치를 잡아 둔다 ----

  onPagesInit = async () => {
    const doc = this.wrapper.viewer.pdfDocument
    if (!doc || doc === this.indexing) return
    this.indexing = doc
    this.close()
    try {
      const index = await buildPdfIndex(doc)
      if (this.wrapper.viewer.pdfDocument !== doc) return
      this.index = index
    } catch {
      // 글을 못 뽑은 PDF: 읽기 도움 없이 보기만 한다
    }
  }

  onTextLayer = () => {
    // 확대·축소나 스크롤로 글 레이어가 다시 그려지면 열린 문장도 다시 그린다
    if (this.open) this.paint()
  }

  // ---- 위치 계산 ----

  /** 화면 좌표 아래의 글자: 그 글자의 문서 위치와 글 노드 */
  hitText(x: number, y: number) {
    const anyDoc = document as Document & {
      caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
    }
    const pos = anyDoc.caretPositionFromPoint?.(x, y)
    const r = pos ? null : document.caretRangeFromPoint?.(x, y)
    const node = pos ? pos.offsetNode : r?.startContainer
    const offset = pos ? pos.offset : r?.startOffset
    if (!node || node.nodeType !== Node.TEXT_NODE || offset == null) return null
    const span = node.parentElement
    const textLayer = span?.closest('.textLayer')
    const pageDiv = span?.closest<HTMLElement>('.page')
    if (!span || !textLayer || !pageDiv || !this.wrapper.container.contains(pageDiv)) return null
    const page = Number(pageDiv.dataset.pageNumber)
    const starts = this.index?.pages[page - 1]
    const i = spansOf(textLayer).indexOf(span)
    if (!starts || i < 0 || i >= starts.length) return null
    return { node: node as Text, offset, global: starts[i] + offset }
  }

  /** 문서 위치 [from, to) 가 화면에서 차지하는 줄 상자들 (쪽 div 기준) */
  rectsOf(from: number, to: number) {
    const out: { page: HTMLDivElement; rects: Rect[] }[] = []
    const index = this.index
    if (!index) return out
    for (let p = 0; p < index.pages.length; p++) {
      const starts = index.pages[p]
      if (!starts.length) continue
      const pageEnd = p + 1 < index.pages.length && index.pages[p + 1].length ? index.pages[p + 1][0] : index.text.length
      if (starts[0] >= to || pageEnd <= from) continue
      const view = this.wrapper.viewer.getPageView(p)
      const textLayer = view?.div.querySelector('.textLayer')
      if (!view || !textLayer) continue
      const spans = spansOf(textLayer)
      if (spans.length !== starts.length) continue
      const base = view.div.getBoundingClientRect()
      const rects: Rect[] = []
      for (let i = 0; i < starts.length; i++) {
        const node = spans[i].firstChild
        if (!node || node.nodeType !== Node.TEXT_NODE) continue
        const len = (node as Text).length
        const a = Math.max(from, starts[i]) - starts[i]
        const b = Math.min(to, starts[i] + len) - starts[i]
        if (b <= a) continue
        const range = document.createRange()
        range.setStart(node, a)
        range.setEnd(node, b)
        for (const r of Array.from(range.getClientRects())) {
          if (r.width < 0.5) continue
          rects.push({
            left: r.left - base.left,
            top: r.top - base.top,
            right: r.right - base.left,
            bottom: r.bottom - base.top,
          })
        }
      }
      if (rects.length) out.push({ page: view.div, rects: mergeLines(rects) })
    }
    return out
  }

  // ---- 문장 클릭: 번역 / 어려운 단어 ----

  onMouseDown = (e: MouseEvent) => {
    // 맥 Ctrl+클릭(우클릭 메뉴), ⌘+클릭: 단어 뜻만 보여준다
    if (e.button !== 0 || !(e.ctrlKey || e.metaKey)) return
    if (this.wordAt(e.clientX, e.clientY)) {
      e.preventDefault()
      this.showWord(e.clientX, e.clientY)
    }
  }

  onContextMenu = (e: MouseEvent) => {
    if (e.ctrlKey && this.wordAt(e.clientX, e.clientY)) e.preventDefault()
  }

  onClick = (e: MouseEvent) => {
    if (e.button !== 0 || e.detail !== 1) return
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
    if ((e.target as Element).closest?.('a, .annotationLayer section')) return
    if (!window.getSelection()?.isCollapsed) return // 글을 고른 것
    const hit = this.hitText(e.clientX, e.clientY)
    if (!hit || !this.index) return
    const global = hit.global
    if (this.clickTimer != null) window.clearTimeout(this.clickTimer)
    this.clickTimer = window.setTimeout(() => {
      this.clickTimer = null
      this.select(global)
    }, CLICK_DELAY)
  }

  onDblClick = () => {
    if (this.clickTimer != null) window.clearTimeout(this.clickTimer)
    this.clickTimer = null
  }

  /** 누른 곳의 PDF 문장을 칠하고, 맞는 원고 문단을 패널에 알린다 */
  select(global: number) {
    const sentence = this.index ? sentenceAt(this.index, global) : null
    // 같은 문장을 다시 누르면 닫는다
    if (sentence && this.open && sentence.from === this.open.from) {
      this.close()
      return
    }
    const match = this.sourceAt(global)
    this.open = sentence
    this.trKey = match?.sentence.key ?? null
    this.paint()
    window.dispatchEvent(
      new CustomEvent<ReadEventDetail>(READ_EVENT, {
        detail: { paragraph: match?.paragraph ?? null, sentence: match?.sentence ?? null },
      })
    )
  }

  /** PDF 의 위치에 맞는 원고 문장 (누른 곳 앞뒤 단어로 찾는다) */
  sourceAt(global: number) {
    const view = editorBridge.getView()
    if (!view || !this.index) return null
    const s = sentenceAt(this.index, global)
    const text = this.index.text
    const from = Math.max(s ? s.from : 0, global - 120)
    const to = Math.min(s ? s.to : text.length, global + 120)
    return matchSource(sourceParagraphs(view.state.doc), text.slice(from, to))
  }

  trKey: string | null = null

  close() {
    this.open = null
    this.trKey = null
    this.wrapper.container.querySelectorAll('.paper-read-layer').forEach(el => el.remove())
  }

  /** 고른 문장을 칠한다 */
  paint() {
    this.wrapper.container.querySelectorAll('.paper-read-layer').forEach(el => el.remove())
    const open = this.open
    if (!open) return
    const pages = this.rectsOf(open.from, open.to)
    pages.forEach(({ page, rects }, i) => {
      const layer = document.createElement('div')
      layer.className = 'paper-read-layer'
      for (const r of rects) {
        const hl = document.createElement('div')
        hl.className = 'paper-read-hl'
        place(hl, r)
        layer.append(hl)
      }
      // 문장 바로 아래 작은 한 줄 번역 (PaperReviewer 처럼, 원고 문장으로 준비한 번역)
      if (this.trKey && i === pages.length - 1 && rects.length) {
        const key = this.trKey
        const last = rects[rects.length - 1]
        const line = rects.filter(r => Math.abs(r.top - last.top) < 3)
        const left = Math.min(...rects.map(r => r.left))
        const right = Math.max(...rects.map(r => r.right))
        const tr = document.createElement('div')
        tr.className = 'paper-read-tr'
        tr.style.left = `${left}px`
        tr.style.top = `${Math.max(...line.map(r => r.bottom)) + 3}px`
        tr.style.width = `${Math.max(240, right - left)}px`
        tr.textContent = '…'
        translationOf(key).then(text => {
          if (this.trKey === key) setMathText(tr, text)
        })
        layer.append(tr)
      }
      page.append(layer)
    })
  }

  // ---- Ctrl(⌘)+마우스: 단어 뜻 ----

  inViewer(x: number, y: number) {
    const r = this.wrapper.container.getBoundingClientRect()
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
  }

  /** 마우스 아래 영어 단어 (줄 끝 하이픈으로 나뉜 단어는 이어서) */
  wordAt(x: number, y: number) {
    if (!this.index) return null
    const hit = this.hitText(x, y)
    if (!hit) return null
    const t = hit.node.data
    let a = hit.offset
    let b = hit.offset
    while (a > 0 && LETTER.test(t[a - 1])) a--
    while (b < t.length && LETTER.test(t[b])) b++
    if (b - a < 2) return null
    const range = document.createRange()
    range.setStart(hit.node, a)
    range.setEnd(hit.node, b)
    const box = range.getBoundingClientRect()
    if (x < box.left - 1 || x > box.right + 1 || y < box.top - 4 || y > box.bottom + 4) return null
    const gFrom = hit.global - (hit.offset - a)
    const gTo = gFrom + (b - a)
    let word = t.slice(a, b)
    const text = this.index.text
    const after = text.slice(gTo, gTo + 40).match(/^-[ \t]*\n\s*([a-z]+)/)
    if (after) word += after[1]
    else {
      const before = text.slice(Math.max(0, gFrom - 40), gFrom).match(/([A-Za-z]+)-[ \t]*\n\s*$/)
      if (before && /^[a-z]/.test(word)) word = before[1] + word
    }
    return {
      word,
      global: gFrom,
      box: { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width },
    }
  }

  showWord(x: number, y: number) {
    const w = this.inViewer(x, y) ? this.wordAt(x, y) : null
    if (!w) return hideTip()
    const key = `pdf|${w.global}|${Math.round(w.box.left)}|${Math.round(w.box.top)}`
    if (tipShown() && key === this.lastKey) return
    this.lastKey = key
    const source = this.sourceAt(w.global)?.sentence.key ?? null
    showTip({
      key,
      word: w.word,
      sentence: source,
      box: w.box,
      prepared: wordMeaning(source, w.word),
    })
  }

  onMove = (e: MouseEvent) => {
    this.last = { x: e.clientX, y: e.clientY }
    if (!this.inViewer(e.clientX, e.clientY)) return
    if (e.ctrlKey || e.metaKey) this.showWord(e.clientX, e.clientY)
    else if (tipShown()) hideTip()
  }

  onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      hideTip()
      if (this.open) this.close()
      return
    }
    if ((e.key === 'Control' || e.key === 'Meta') && this.last && this.inViewer(this.last.x, this.last.y)) {
      this.showWord(this.last.x, this.last.y)
    }
  }

  onKeyUp = (e: KeyboardEvent) => {
    if (e.key === 'Control' || e.key === 'Meta') hideTip()
  }
}

function place(el: HTMLElement, r: Rect) {
  el.style.left = `${r.left}px`
  el.style.top = `${r.top}px`
  el.style.width = `${r.right - r.left}px`
  el.style.height = `${r.bottom - r.top}px`
}

/** 한 줄에 붙어 있는 상자들을 하나로 (조각마다 상자가 나뉘어 칠이 겹치지 않게) */
function mergeLines(rects: Rect[]) {
  const out: Rect[] = []
  for (const r of rects) {
    const prev = out[out.length - 1]
    const sameLine =
      prev && Math.abs(prev.top - r.top) < (r.bottom - r.top) * 0.5 && r.left - prev.right < 30 && r.left >= prev.left - 2
    if (sameLine) {
      prev.right = Math.max(prev.right, r.right)
      prev.top = Math.min(prev.top, r.top)
      prev.bottom = Math.max(prev.bottom, r.bottom)
    } else out.push({ ...r })
  }
  return out
}
