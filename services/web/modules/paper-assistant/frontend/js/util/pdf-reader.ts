// PDF 미리보기 안의 읽기 도움 (PaperReviewer 원문 PDF 읽기 방식)
//  - Ctrl(⌘)+마우스: 단어 바로 아래 말풍선에 뜻 (맞는 원고 문장의 어려운 단어 → 논문 단어 목록 → 실시간)
//  - 문장 클릭: 그 문장을 칠하고, 맞는 원고 문단을 아래 "문단 해석" 패널에 띄운다
//    (해석은 PDF 글이 아니라 원고 LaTeX/Markdown 문장으로 미리 준비한 것을 쓴다)
//  - 더블클릭(소스로 이동)과 글 선택은 그대로 둔다
import { editorBridge } from './editor-bridge'
import { hideTip, showTip, tipShown } from './hover-tip'
import { wordMeaning } from './prep-client'
import { setSelectedSentence } from './selected-sentence'
import { buildPdfIndex, PdfDoc, PdfIndex, PdfSentence, sentenceAt } from './pdf-text'
import { LETTER, paragraphAt, SourceParagraph, SourceSentence, wordsOf } from './prep-text'
import { matchSource, sourceParagraphs } from './source-index'
import {
  allParagraphs,
  getOpenPath,
  matchOtherFile,
  numberingKey,
  numberingReady,
  numberInOpenFile,
  onNumbering,
  openFileAt,
} from './paper-numbering'
import { headingForPdfText, SECTION_EVENT, SectionEventDetail } from './section-outline'
import {
  CommentSpot,
  getComments,
  onComments,
  OPEN_COMMENT_EVENT,
  OpenCommentDetail,
  PDF_COMMENT_EVENT,
  PdfPick,
  setPdfPicker,
} from './comment-store'
import {
  EDITOR_SELECT_EVENT,
  EditorSelectDetail,
  gotoParagraph,
  onParagraphNumbers,
  PARA_GOTO_EVENT,
  ParaGotoDetail,
  paragraphNumbersShown,
} from './paragraph-numbers'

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
.paper-comment-layer { position: absolute; inset: 0; pointer-events: none; z-index: 2; }
.paper-comment-hl { position: absolute; background: rgba(250, 204, 21, .32); border-bottom: 2px solid #f59e0b;
  border-radius: 2px; }
.paper-pnum-layer { position: absolute; inset: 0; pointer-events: none; z-index: 4; }
.paper-pnum-pdf { position: absolute; pointer-events: auto; cursor: pointer; user-select: none;
  font: 600 9px/1.35 system-ui, sans-serif; padding: 0 3px; border-radius: 3px; white-space: nowrap;
  color: #6d28d9; background: rgba(237, 233, 254, .92); box-shadow: 0 0 0 1px rgba(124, 58, 237, .35); }
.paper-pnum-pdf:hover { background: #ddd6fe; }
.paper-flash-layer { position: absolute; inset: 0; pointer-events: none; z-index: 3; }
.paper-flash-hl { position: absolute; background: rgba(124, 58, 237, .22); border-radius: 2px;
  animation: paper-flash 1.6s ease-out forwards; }
@keyframes paper-flash { 0%, 60% { opacity: 1 } 100% { opacity: 0 } }
.paper-pdf-comment-btn { position: fixed; z-index: 1000; display: none; border: 0; border-radius: 999px;
  padding: 3px 10px; font: 600 12px "Pretendard", "Noto Sans KR", sans-serif; color: #fff; background: #d97706;
  box-shadow: 0 2px 8px rgba(0,0,0,.25); cursor: pointer; }
.paper-pdf-comment-btn:hover { background: #b45309; }
.paper-pnum-spin { width: 10px; height: 10px; border-radius: 50%; border: 2px solid #ddd6fe;
  border-top-color: #7c3aed; animation: paper-pnum-spin .8s linear infinite; }
@keyframes paper-pnum-spin { to { transform: rotate(360deg) } }`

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

/** PDF 문단 번호의 진행 상태 (PDF 위 작은 표시에 쓴다) */
export type NumberStatus =
  | { phase: 'indexing' }
  | { phase: 'failed' }
  | { phase: 'ready'; whole: boolean; file: string | null; found: number; total: number }

export class PdfReader {
  index: PdfIndex | null = null
  indexing: PdfDoc | null = null
  open: PdfSentence | null = null
  last: { x: number; y: number } | null = null
  clickTimer: number | null = null
  lastKey: string | null = null

  status: NumberStatus = { phase: 'indexing' }
  // 다른 파일의 문장을 눌러 그 파일을 여는 중: 열리면 그 문장을 다시 고른다
  pendingSelect: { global: number; file: string; until: number } | null = null
  offEditor: () => void
  editorTimer: number | null = null

  constructor(
    readonly wrapper: Wrapper,
    readonly onStatus: (s: NumberStatus) => void = () => {}
  ) {
    ensureStyle()
    // 편집기에서 다른 파일을 열거나 글을 고치면 번호를 다시 맞춘다 (번호는 열린 파일 기준)
    this.offEditor = editorBridge.subscribe(() => {
      this.resumeSelect()
      if (this.editorTimer != null) window.clearTimeout(this.editorTimer)
      this.editorTimer = window.setTimeout(() => {
        this.editorTimer = null
        this.paintNumbers()
      }, 400)
    })
    const c = wrapper.container
    wrapper.eventBus.on('pagesinit', this.onPagesInit)
    wrapper.eventBus.on('textlayerrendered', this.onTextLayer)
    c.addEventListener('click', this.onClick)
    c.addEventListener('dblclick', this.onDblClick)
    c.addEventListener('contextmenu', this.onContextMenu, true)
    c.addEventListener('mousedown', this.onMouseDown, true)
    c.addEventListener('scroll', hideTip)
    c.addEventListener('scroll', this.hideCommentButton)
    c.addEventListener('mouseup', this.onMouseUp)
    window.addEventListener('mousemove', this.onMove, true)
    window.addEventListener('keydown', this.onKeyDown, true)
    window.addEventListener('keyup', this.onKeyUp, true)
    window.addEventListener('blur', hideTip)
    this.offComments = onComments(() => this.paintComments())
    this.offNumbers = onParagraphNumbers(() => this.paintNumbers())
    this.offNumbering = onNumbering(() => this.paintNumbers())
    window.addEventListener(PARA_GOTO_EVENT, this.onParaGoto)
    window.addEventListener(EDITOR_SELECT_EVENT, this.onEditorSelect)
    setPdfPicker(kind => this.pick(kind))
    if (wrapper.viewer.pdfDocument) this.onPagesInit()
  }

  offComments: () => void
  offNumbers: () => void
  offNumbering: () => void

  destroy() {
    const c = this.wrapper.container
    this.wrapper.eventBus.off('pagesinit', this.onPagesInit)
    this.wrapper.eventBus.off('textlayerrendered', this.onTextLayer)
    c.removeEventListener('click', this.onClick)
    c.removeEventListener('dblclick', this.onDblClick)
    c.removeEventListener('contextmenu', this.onContextMenu, true)
    c.removeEventListener('mousedown', this.onMouseDown, true)
    c.removeEventListener('scroll', hideTip)
    c.removeEventListener('scroll', this.hideCommentButton)
    c.removeEventListener('mouseup', this.onMouseUp)
    this.hideCommentButton()
    window.removeEventListener('mousemove', this.onMove, true)
    window.removeEventListener('keydown', this.onKeyDown, true)
    window.removeEventListener('keyup', this.onKeyUp, true)
    window.removeEventListener('blur', hideTip)
    this.offComments()
    this.offNumbers()
    this.offNumbering()
    this.offEditor()
    if (this.editorTimer != null) window.clearTimeout(this.editorTimer)
    window.removeEventListener(PARA_GOTO_EVENT, this.onParaGoto)
    window.removeEventListener(EDITOR_SELECT_EVENT, this.onEditorSelect)
    if (this.followTimer != null) window.clearTimeout(this.followTimer)
    setPdfPicker(null)
    this.wrapper.container
      .querySelectorAll('.paper-comment-layer, .paper-pnum-layer, .paper-flash-layer')
      .forEach(el => el.remove())
    this.close()
    hideTip()
  }

  // ---- 새 PDF: 글을 문장으로 나눠 위치를 잡아 둔다 ----

  onPagesInit = async () => {
    const doc = this.wrapper.viewer.pdfDocument
    if (!doc || doc === this.indexing) return
    this.indexing = doc
    this.close()
    this.setStatus({ phase: 'indexing' })
    try {
      const index = await buildPdfIndex(doc)
      if (this.wrapper.viewer.pdfDocument !== doc) return
      this.index = index
      this.commentCache.clear()
      this.paintComments()
      this.paintNumbers()
      if (this.pendingGoto) this.reveal(this.pendingGoto)
    } catch {
      // 글을 못 뽑은 PDF: 읽기 도움 없이 보기만 한다
      if (this.wrapper.viewer.pdfDocument === doc) this.setStatus({ phase: 'failed' })
    }
  }

  onTextLayer = () => {
    // 확대·축소나 스크롤로 글 레이어가 다시 그려지면 열린 문장도 다시 그린다
    if (this.open) this.paint()
    this.paintComments()
    this.paintNumbers()
    if (this.pendingGoto) this.reveal(this.pendingGoto)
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

  /** 글 노드 안 위치 → PDF 글 전체에서의 위치 */
  globalOf(node: Node, offset: number) {
    if (node.nodeType !== Node.TEXT_NODE) return null
    const span = node.parentElement
    const textLayer = span?.closest('.textLayer')
    const pageDiv = span?.closest<HTMLElement>('.page')
    if (!span || !textLayer || !pageDiv || !this.wrapper.container.contains(pageDiv)) return null
    const starts = this.index?.pages[Number(pageDiv.dataset.pageNumber) - 1]
    const i = spansOf(textLayer).indexOf(span)
    if (!starts || i < 0 || i >= starts.length) return null
    return starts[i] + offset
  }

  // ---- 코멘트 ----

  /** 코멘트(Ctrl+Alt+M·💬 단추)가 쓸 원고 위치: PDF 에서 끌어 고른 글, 또는 눌러 둔 문장 */
  pick(kind: 'selection' | 'open'): PdfPick {
    if (!editorBridge.getView() || !this.index) return null
    if (kind === 'selection') {
      const sel = window.getSelection()
      if (!sel || sel.isCollapsed || !sel.rangeCount) return null
      const r = sel.getRangeAt(0)
      if (!this.wrapper.container.contains(r.commonAncestorContainer)) return null
      const a = this.globalOf(r.startContainer, r.startOffset)
      const b = this.globalOf(r.endContainer, r.endOffset)
      if (a == null || b == null || b <= a) return null
      return this.pickRange(a, b, true)
    }
    if (!this.open) return null
    return this.pickRange(this.open.from, this.open.to, false)
  }

  /** PDF 글 [a, b) → 열린 원고의 위치. 다른 원고 파일에 있으면 그 파일과, 열린 뒤 다시 구할 방법 */
  pickRange(a: number, b: number, exactText: boolean): PdfPick {
    const view = editorBridge.getView()
    if (!view || !this.index) return null
    const text = this.index.text
    const around = exactText
      ? text.slice(Math.max(0, a - 80), Math.min(text.length, b + 80))
      : this.aroundAt(Math.floor((a + b) / 2))
    let m = matchSource(sourceParagraphs(view.state.doc), around)
    const better = matchOtherFile(around)
    // 열린 파일에 비슷한 문장이 있어도, 다른 원고 파일의 문장이 더 잘 맞으면 그쪽이다
    if (m && better && better.score > m.score) m = null
    if (!m) {
      const other = better
      if (!other) return 'missing'
      return { file: other.file, line: other.line, retry: () => this.pickRange(a, b, exactText) }
    }
    if (!exactText) return { from: m.sentence.from, to: m.sentence.to }
    // 고른 글이 원고 문단 안에 그대로 있으면 그 글만, 아니면 문장 전체
    const picked = text.slice(a, b).replace(/-\n\s*/g, '').replace(/\s+/g, ' ').trim()
    const para = view.state.sliceDoc(m.paragraph.from, m.paragraph.to)
    const exact = findLoose(para, picked)
    if (exact) return { from: m.paragraph.from + exact.from, to: m.paragraph.from + exact.to }
    return { from: m.sentence.from, to: m.sentence.to }
  }

  commentCache = new Map<string, { from: number; to: number } | null>()

  /** 원고의 코멘트 위치 → PDF 글 위치 (같은 문장을 찾고, 그 안에서 코멘트 글을 찾는다) */
  pdfRangeOf(c: CommentSpot) {
    const index = this.index
    const view = editorBridge.getView()
    if (!index || !view) return null
    const key = `${c.threadId}|${c.from}|${c.to}|${c.text}`
    if (this.commentCache.has(key)) return this.commentCache.get(key)!
    const paras = sourceParagraphs(view.state.doc)
    const sentenceOf = (pos: number) =>
      paragraphAt(paras, pos)?.sentences.find(s => pos >= s.from && pos <= s.to) ?? null
    const sa = sentenceOf(c.from)
    const sb = sentenceOf(Math.max(c.from, c.to - 1))
    let out: { from: number; to: number } | null = null
    const pa = sa && bestPdfSentence(index.sentences, sa.key)
    const pb = sb && (sb === sa ? pa : bestPdfSentence(index.sentences, sb.key))
    if (pa) {
      const from = pa.from
      const to = pb && pb.to > pa.from ? pb.to : pa.to
      const exact = findLoose(index.text.slice(from, to), plainOf(c.text))
      out = exact ? { from: from + exact.from, to: from + exact.to } : { from, to }
    }
    if (!out && !sa) out = this.pdfRangeOutsideBody(c, paras)
    this.commentCache.set(key, out)
    return out
  }

  /**
   * 본문 문장 밖(장절 제목·그림 캡션 등)에 단 코멘트: 코멘트 글을 PDF 글에서 직접 찾는다.
   * 같은 글이 여러 곳이면 원고에서 그 뒤 첫 본문 문단의 PDF 자리 바로 앞(없으면 가장 가까운) 것
   */
  pdfRangeOutsideBody(c: CommentSpot, paras: SourceParagraph[]) {
    const index = this.index!
    const hits = findAllSpaced(index.text, plainOf(c.text))
    if (!hits.length) return null
    if (hits.length === 1) return hits[0]
    let anchor: number | null = null
    for (const p of paras) {
      if (p.from < c.to) continue
      for (const sen of p.sentences.slice(0, 3)) {
        const ps = bestPdfSentence(index.sentences, sen.key)
        if (ps) {
          // 본문에 붙은 제목("3) Reference Generation: The objective …")은 PDF 문장 안에 섞여 있다:
          // 문장 머리가 아니라 원고 문장의 첫 단어가 나오는 자리를 기준으로 한다
          anchor = ps.from
          const re = firstWordsRe(sen.key)
          const m = re?.exec(index.text.slice(ps.from, ps.to))
          if (m) anchor = ps.from + m.index
          break
        }
      }
      if (anchor != null) break
    }
    if (anchor == null) return hits[hits.length - 1]
    const before = hits.filter(h => h.to <= anchor!)
    return before.length ? before[before.length - 1] : hits[0]
  }

  commentRects: { el: HTMLElement; detail: OpenCommentDetail }[] = []

  paintComments() {
    const c = this.wrapper.container
    c.querySelectorAll('.paper-comment-layer').forEach(el => el.remove())
    this.commentRects = []
    if (!this.index) return
    const layers = new Map<HTMLDivElement, HTMLDivElement>()
    for (const spot of getComments()) {
      const r = this.pdfRangeOf(spot)
      if (!r) continue
      for (const { page, rects } of this.rectsOf(r.from, r.to)) {
        let layer = layers.get(page)
        if (!layer) {
          layer = document.createElement('div')
          layer.className = 'paper-comment-layer'
          page.append(layer)
          layers.set(page, layer)
        }
        for (const rect of rects) {
          const hl = document.createElement('div')
          hl.className = 'paper-comment-hl'
          hl.title = '코멘트 (누르면 편집기에서 열기)'
          place(hl, rect)
          layer.append(hl)
          this.commentRects.push({ el: hl, detail: { threadId: spot.threadId, from: spot.from, to: spot.to } })
        }
      }
    }
  }

  commentAt(x: number, y: number) {
    for (const { el, detail } of this.commentRects) {
      const b = el.getBoundingClientRect()
      if (x >= b.left && x <= b.right && y >= b.top - 2 && y <= b.bottom + 2) return detail
    }
    return null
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
      const canvas = view.div.querySelector('canvas')
      const rects: Rect[] = []
      for (let i = 0; i < starts.length; i++) {
        const node = spans[i].firstChild
        if (!node || node.nodeType !== Node.TEXT_NODE) continue
        const data = (node as Text).data
        const len = data.length
        const a = Math.max(from, starts[i]) - starts[i]
        const b = Math.min(to, starts[i] + len) - starts[i]
        if (b <= a) continue
        // 단어 경계에서 시작·끝나면 PDF 그림의 실제 잉크 경계에 붙인다 (글자 폭 계산의 한두 글자 오차를 없앤다)
        const wordStart = a === 0 || /\s/.test(data[a - 1])
        const wordEnd = b === len || /\s/.test(data[b])
        const em = parseFloat(getComputedStyle(spans[i]).fontSize) || 10
        const push = (r: { left: number; right: number; top: number; bottom: number }) => {
          let { left, right } = r
          if (canvas) {
            if (wordStart) left = snapInk(canvas, r, left, em, 'start') ?? left
            if (wordEnd) right = snapInk(canvas, r, right, em, 'end') ?? right
          }
          if (right - left < 0.5) return
          rects.push({ left: left - base.left, top: r.top - base.top, right: right - base.left, bottom: r.bottom - base.top })
        }
        // PDF 의 실제 글꼴로 글자 위치를 잰다 (글 레이어의 대신 글꼴은 글자 폭이 달라 줄 끝으로 갈수록 밀린다)
        const exact = spanSlice(spans[i], data, a, b, index.fonts?.[p]?.[i])
        if (exact) {
          push(exact)
          continue
        }
        const range = document.createRange()
        range.setStart(node, a)
        range.setEnd(node, b)
        const list = Array.from(range.getClientRects()).filter(r => r.width >= 0.5)
        for (const r of list) push({ left: r.left, right: r.right, top: r.top, bottom: r.bottom })
      }
      if (rects.length) out.push({ page: view.div, rects: mergeLines(rects) })
    }
    return out
  }

  // ---- 문단 번호 (P1, P2, …) ----

  spotCache: {
    index: PdfIndex
    key: unknown
    total: number
    spots: Map<number, { from: number; to: number }>
  } | null = null

  /** 논문 문단 번호 → PDF 에서 그 문단 첫 문장의 위치 (첫 문장을 못 찾으면 둘째 문장)
   *  \input 한 장절 파일까지 논문 전체 문단을 맞춘다 (util/paper-numbering.ts) */
  paragraphSpots() {
    const index = this.index
    const view = editorBridge.getView()
    if (!index || !view) return null
    const key = numberingKey()
    if (this.spotCache && this.spotCache.index === index && this.spotCache.key === key) return this.spotCache.spots
    const pdfPairs = pairsCache(index.sentences)
    const numbered = allParagraphs(view.state.doc)
    const paras = numbered.map(x => x.para)
    // 1) 문단마다 PDF 후보 문장 (첫 문장부터 세 번째까지, 후보가 나오는 첫 문장으로)
    const picks = paras.map(p => {
      for (let k = 0; k < Math.min(3, p.sentences.length); k++) {
        const cands = pdfCandidates(index.sentences, p.sentences[k].key, pdfPairs)
        if (cands.length) return { k, cands }
      }
      return null
    })
    // 2) 후보가 하나뿐인 문단은 기준점. 비슷한 후보가 여럿이면(같은 문장이 반복되는 글)
    //    앞뒤 기준점 사이에 있는 것을 고른다 (문단은 PDF 에서도 원고 순서대로 나온다)
    const anchor = picks.map(x => (x && x.cands.length === 1 ? x.cands[0].from : null))
    const chosen = picks.map((x, i) => {
      if (!x) return null
      if (x.cands.length === 1) return x.cands[0]
      let lo = -1
      for (let j = i - 1; j >= 0; j--) if (anchor[j] != null) { lo = anchor[j]!; break }
      let hi = Infinity
      for (let j = i + 1; j < anchor.length; j++) if (anchor[j] != null) { hi = anchor[j]!; break }
      return x.cands.find(c => c.from > lo && c.from < hi) ?? x.cands[0]
    })
    // 3) 문단 첫 단어를 PDF 글에서 직접 찾아 정확한 시작 위치로
    //    (PDF 문장 나누기는 앞 문단 끝 문장·쪽 번호와 붙기도 해서, 맞춘 문장 시작이 곧 문단 시작은 아니다)
    const spots = new Map<number, { from: number; to: number }>()
    paras.forEach((p, i) => {
      const x = picks[i]
      const hit = chosen[i]
      if (!x || !hit) return
      const head = firstWordsRe(p.sentences[0].key)
      let from = -1
      if (head) {
        // 첫 문장으로 맞췄으면 그 문장 안에서 처음, 뒤 문장으로 맞췄으면 그 앞쪽(최대 1500자)에서 마지막
        const start = x.k === 0 ? hit.from : Math.max(0, hit.from - 1500)
        const win = index.text.slice(start, x.k === 0 ? hit.to : hit.from)
        head.lastIndex = 0
        let m: RegExpExecArray | null
        while ((m = head.exec(win))) {
          from = start + m.index
          if (x.k === 0) break
          if (m[0].length === 0) head.lastIndex++
        }
      }
      if (from < 0) {
        const lead = index.text.slice(hit.from, hit.to).search(/[A-Za-z가-힣]/)
        from = hit.from + Math.max(0, lead)
      }
      spots.set(numbered[i].n, { from, to: Math.max(hit.to, from + 1) })
    })
    this.spotCache = { index, key, total: paras.length, spots }
    return spots
  }

  /** 쪽의 글 단 경계: 두 단이면 왼쪽 단 왼끝·오른쪽 단 오른끝 (번호를 바깥 여백에 두려고) */
  columnsOf(page: HTMLDivElement) {
    const textLayer = page.querySelector('.textLayer')
    if (!textLayer) return null
    const cached = columnCache.get(textLayer)
    const base = page.getBoundingClientRect()
    // 글 층이 다 그려지기 전에 잰 값은 쓰지 않는다 (span 수가 바뀌면 다시 잰다)
    const count = textLayer.querySelectorAll('span').length
    if (cached && cached.width === Math.round(base.width) && cached.count === count) return cached
    const mid = base.width / 2
    let left = Infinity
    let right = -Infinity
    let inLeft = 0
    let inRight = 0
    // 한글 PDF 는 글자마다 span 이 따로라 한 글자 span 도 센다 (예전엔 두 글자 미만을 빼서 여백을 못 찾았다)
    // 두 단 판정: 가운데 좁은 띠에 글자가 걸치는 줄이 적으면 두 단 (한 단이면 거의 모든 줄이 걸친다)
    const rows = new Set<number>()
    const crossRows = new Set<number>()
    for (const span of spansOf(textLayer)) {
      if (!span.textContent || !span.textContent.trim()) continue
      const r = span.getBoundingClientRect()
      if (r.width < 1) continue
      const l = r.left - base.left
      const rr = r.right - base.left
      left = Math.min(left, l)
      right = Math.max(right, rr)
      if (rr < mid) inLeft++
      else if (l > mid) inRight++
      const row = Math.round((r.top - base.top) / 4)
      rows.add(row)
      if (l < mid + 6 && rr > mid - 6) crossRows.add(row)
    }
    if (!isFinite(left)) return null
    const twoColumn = inLeft > 20 && inRight > 20 && crossRows.size < rows.size * 0.3
    const out = { width: Math.round(base.width), mid, left, right, twoColumn, count }
    columnCache.set(textLayer, out)
    return out
  }

  setStatus(s: NumberStatus) {
    const a = JSON.stringify(this.status)
    this.status = s
    if (JSON.stringify(s) !== a) this.onStatus(s)
  }

  /** 문단 첫 줄 높이의 바깥 여백에 작은 "P3" (왼쪽 단·한 단은 왼쪽 여백, 오른쪽 단은 오른쪽 여백) */
  paintNumbers() {
    const c = this.wrapper.container
    c.querySelectorAll('.paper-pnum-layer').forEach(el => el.remove())
    const spots = this.paragraphSpots()
    const view = editorBridge.getView()
    if (spots && view) {
      this.setStatus({
        phase: 'ready',
        whole: numberingReady(),
        file: editorBridge.getDocName(),
        found: spots.size,
        total: this.spotCache?.total ?? spots.size,
      })
    } else if (this.index && !view) {
      // PDF 는 읽었지만 편집기에 열린 파일이 없다
      this.setStatus({ phase: 'ready', whole: false, file: null, found: 0, total: 0 })
    }
    if (!paragraphNumbersShown()) return
    if (!spots) return
    const layers = new Map<HTMLDivElement, HTMLDivElement>()
    for (const [n, spot] of spots) {
      const first = this.rectsOf(spot.from, spot.from + 1)[0]
      const rect = first?.rects[0]
      if (!rect) continue
      let layer = layers.get(first.page)
      if (!layer) {
        layer = document.createElement('div')
        layer.className = 'paper-pnum-layer'
        first.page.append(layer)
        layers.set(first.page, layer)
      }
      const h = rect.bottom - rect.top
      const label = document.createElement('div')
      label.className = 'paper-pnum-pdf'
      label.textContent = `P${n}`
      label.title = `문단 ${n} — 누르면 편집기에서 이 문단으로`
      label.style.fontSize = `${Math.max(7, Math.min(13, h * 0.62))}px`
      label.style.top = `${rect.top + h * 0.08}px`
      const cols = this.columnsOf(first.page)
      const gap = Math.max(3, h * 0.35)
      if (cols && cols.twoColumn && rect.left > cols.mid - 2) {
        // 오른쪽 단: 오른쪽 바깥 여백
        label.style.left = `${cols.right + gap}px`
      } else {
        // 왼쪽 단·한 단: 왼쪽 바깥 여백 (오른끝을 글 왼끝 바로 앞에)
        // (여백을 못 재면 글 위에 겹치지 않게 쪽 왼끝에)
        if (cols) label.style.right = `calc(100% - ${Math.max(cols.left - gap, 2)}px)`
        else label.style.left = '2px'
      }
      label.addEventListener('mousedown', e => e.stopPropagation())
      label.addEventListener('click', e => {
        e.preventDefault()
        e.stopPropagation()
        this.flash(spot)
        gotoParagraph(n, 'pdf')
      })
      layer.append(label)
    }
  }

  pendingGoto: { from: number; to: number; tries: number } | null = null

  onParaGoto = (e: Event) => {
    const { n, origin } = (e as CustomEvent<ParaGotoDetail>).detail
    if (origin === 'pdf') return
    const spot = this.paragraphSpots()?.get(n)
    if (spot) this.reveal({ ...spot, tries: 0 })
  }

  // ---- 편집기 선택 → PDF 같은 문장으로 ----
  followTimer: number | null = null
  followed: string | null = null

  onEditorSelect = (e: Event) => {
    const { pos } = (e as CustomEvent<EditorSelectDetail>).detail
    if (this.followTimer != null) window.clearTimeout(this.followTimer)
    // 끌어서 고르거나 화살표를 누르는 동안은 기다렸다가 멈춘 곳으로
    this.followTimer = window.setTimeout(() => {
      this.followTimer = null
      this.follow(pos)
    }, 250)
  }

  /** 편집기 위치의 문장을 PDF 에서 찾아 한가운데로 옮기고 칠한다 */
  follow(pos: number) {
    const view = editorBridge.getView()
    const index = this.index
    if (!view || !index || this.wrapper.container.offsetParent === null) return
    const paras = sourceParagraphs(view.state.doc)
    const n = paras.findIndex(p => pos >= p.from && pos <= p.to)
    if (n < 0) return
    const para = paras[n]
    const sentence =
      para.sentences.find(s => pos >= s.from && pos <= s.to) ??
      para.sentences.find(s => s.from >= pos) ??
      para.sentences[para.sentences.length - 1]
    if (!sentence) return
    // 같은 문장 안에서 커서만 움직이면 그대로 둔다
    const id = `${view.state.doc.length}:${sentence.from}:${sentence.key}`
    if (id === this.followed) return
    this.followed = id
    // 문단 자리는 논문 전체 번호(P)로 찾는다 (열린 파일 안 순서 n+1 이 아니다: 장절 파일이면 엉뚱한 문단이 된다)
    const pn = numberInOpenFile(n)
    const spot = pn ? this.paragraphSpots()?.get(pn) ?? null : null
    const cands = pdfCandidates(index.sentences, sentence.key, pairsCache(index.sentences))
    // 비슷한 문장이 여럿이면 그 문단 자리(같은 문단이면 뒤쪽)와 가장 가까운 것
    let target: { from: number; to: number } | null = cands[0] ?? null
    if (spot && cands.length > 1) {
      const dist = (c: PdfSentence) => (c.from >= spot.from ? c.from - spot.from : (spot.from - c.from) * 4)
      target = cands.reduce((a, b) => (dist(b) < dist(a) ? b : a))
    }
    // PDF 에서 문장을 못 찾았으면: 그 문단 자리에서 같은 순서(문단 안 k째)의 PDF 문장
    if (!target && spot) {
      const k = para.sentences.indexOf(sentence)
      const first = index.sentences.findIndex(x => x.to > spot.from)
      const guess = first >= 0 ? index.sentences[first + Math.max(0, k)] : null
      target = guess ?? spot
    }
    if (target) this.reveal({ from: target.from, to: target.to, tries: 0 })
  }

  /** PDF 를 그 위치로 옮기고 잠깐 칠한다 (쪽이 아직 안 그려졌으면 그 쪽으로 간 뒤 다시) */
  reveal(target: { from: number; to: number; tries: number }) {
    this.pendingGoto = null
    const index = this.index
    if (!index) return
    const c = this.wrapper.container
    const first = this.rectsOf(target.from, target.to)[0]
    if (first?.rects[0]) {
      // 그 문장(첫 쪽에 걸친 줄들)이 화면 한가운데 오도록. 화면보다 길면 앞머리를 위쪽 1/5 에
      const base = first.page.getBoundingClientRect()
      const box = c.getBoundingClientRect()
      const top = Math.min(...first.rects.map(r => r.top))
      const bottom = Math.max(...first.rects.map(r => r.bottom))
      const left = Math.min(...first.rects.map(r => r.left))
      const right = Math.max(...first.rects.map(r => r.right))
      const h = bottom - top
      const offset = h > box.height * 0.6 ? box.height * 0.2 : (box.height - h) / 2
      c.scrollTop += base.top + top - box.top - offset
      // 확대해서 옆으로도 넘치면 가로도 가운데로
      if (c.scrollWidth > c.clientWidth + 1) {
        c.scrollLeft += base.left + (left + right) / 2 - box.left - box.width / 2
      }
      this.flash(target)
      return
    }
    if (target.tries >= 3) return
    let page = 0
    for (let p = 0; p < index.pages.length; p++) {
      if (index.pages[p].length && index.pages[p][0] <= target.from) page = p
    }
    const div = this.wrapper.viewer.getPageView(page)?.div
    if (!div) return
    const base = div.getBoundingClientRect()
    const box = c.getBoundingClientRect()
    c.scrollTop += base.top - box.top
    // 그 쪽 글 레이어가 그려지면(textlayerrendered) 다시 맞춘다
    this.pendingGoto = { ...target, tries: target.tries + 1 }
  }

  flash(range: { from: number; to: number }) {
    const c = this.wrapper.container
    c.querySelectorAll('.paper-flash-layer').forEach(el => el.remove())
    for (const { page, rects } of this.rectsOf(range.from, range.to)) {
      const layer = document.createElement('div')
      layer.className = 'paper-flash-layer'
      for (const r of rects) {
        const hl = document.createElement('div')
        hl.className = 'paper-flash-hl'
        place(hl, r)
        layer.append(hl)
      }
      page.append(layer)
      window.setTimeout(() => layer.remove(), 1800)
    }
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
    // 코멘트 칠을 누르면 편집기에서 그 코멘트를 연다
    const hitComment = this.commentAt(e.clientX, e.clientY)
    if (hitComment) {
      // 코멘트만 연다 (문장 해석까지 하면 편집기 커서가 문장 앞으로 옮겨져 코멘트 선택이 풀린다)
      window.dispatchEvent(new CustomEvent<OpenCommentDetail>(OPEN_COMMENT_EVENT, { detail: hitComment }))
      return
    }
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
    // 장절 제목을 누르면 아래 패널에 그 장절 구조(문단별 요약)를 보인다
    if (this.index && this.selectHeading(global)) return
    const sentence = this.index ? sentenceAt(this.index, global) : null
    // 같은 문장을 다시 누르면 닫는다
    if (sentence && this.open && sentence.from === this.open.from) {
      this.close()
      return
    }
    const match = this.sourceAt(global)
    // 열린 파일에 없는 문장: 그 문장이 든 장절 파일을 열고, 열리면 다시 고른다
    if (!match && this.openOtherFile(global)) {
      this.open = sentence
      this.trKey = null
      this.paint()
      return
    }
    this.pendingSelect = null
    this.open = sentence
    this.trKey = match?.sentence.key ?? null
    setSelectedSentence(this.trKey)
    this.paint()
    this.commentButtonAtOpen()
    window.dispatchEvent(
      new CustomEvent<ReadEventDetail>(READ_EVENT, {
        detail: { paragraph: match?.paragraph ?? null, sentence: match?.sentence ?? null },
      })
    )
  }

  /** 누른 줄이 원고의 장절 제목이면 장절 구조 보기를 알린다 */
  selectHeading(global: number) {
    const view = editorBridge.getView()
    if (!view || !this.index) return false
    const text = this.index.text
    const a = text.lastIndexOf('\n', global - 1) + 1
    const b = text.indexOf('\n', global)
    const line = text.slice(a, b < 0 ? text.length : b)
    if (line.length > 160) return false
    const head = headingForPdfText(view.state.doc, line)
    if (!head) return false
    if (this.open) this.close()
    window.dispatchEvent(new CustomEvent<SectionEventDetail>(SECTION_EVENT, { detail: { pos: head.from } }))
    return true
  }

  /** 누른 곳 앞뒤 PDF 글 (그 문장 안에서 앞뒤 120자) */
  aroundAt(global: number) {
    if (!this.index) return ''
    const s = sentenceAt(this.index, global)
    const text = this.index.text
    const from = Math.max(s ? s.from : 0, global - 120)
    const to = Math.min(s ? s.to : text.length, global + 120)
    return text.slice(from, to)
  }

  /** PDF 의 위치에 맞는 원고 문장 (누른 곳 앞뒤 단어로 찾는다) */
  sourceAt(global: number) {
    const view = editorBridge.getView()
    if (!view || !this.index) return null
    const around = this.aroundAt(global)
    const m = matchSource(sourceParagraphs(view.state.doc), around)
    // 열린 파일의 비슷한 문장(단어 몇 개만 겹침)보다 다른 원고 파일의 문장이 더 잘 맞으면 그 파일을 연다
    if (m) {
      const other = matchOtherFile(around)
      if (other && other.score > m.score) return null
    }
    return m
  }

  /** 다른 원고 파일에서 그 문장을 찾으면 그 파일을 그 줄에서 연다 */
  openOtherFile(global: number) {
    const other = matchOtherFile(this.aroundAt(global))
    if (!other || !openFileAt(other.file, other.line)) return false
    this.pendingSelect = { global, file: other.file, until: Date.now() + 8000 }
    return true
  }

  /** 열던 파일이 편집기에 열렸으면 눌렀던 문장을 다시 고른다 (해석 패널·편집기 위치) */
  resumeSelect() {
    const p = this.pendingSelect
    if (!p) return
    if (Date.now() > p.until) {
      this.pendingSelect = null
      return
    }
    const name = editorBridge.getDocName()
    if (getOpenPath() !== p.file || name !== p.file.slice(p.file.lastIndexOf('/') + 1)) return
    this.pendingSelect = null
    // 편집기가 새 글을 다 받은 뒤에
    window.setTimeout(() => {
      this.open = null
      this.select(p.global)
    }, 50)
  }

  trKey: string | null = null

  // ---- 💬 코멘트 단추: PDF 에서 글을 끌어 고르거나 문장을 누르면 그 끝에 ----

  commentButton: HTMLButtonElement | null = null

  showCommentButton(x: number, y: number) {
    let btn = this.commentButton
    if (!btn) {
      btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'paper-pdf-comment-btn'
      btn.textContent = '💬 코멘트'
      btn.title = '이 글에 코멘트 달기 (Ctrl+Alt+M). 원고(LaTeX)의 같은 곳에 코멘트가 붙습니다'
      // 누를 때 PDF 에서 고른 글이 풀리지 않게
      btn.addEventListener('mousedown', e => {
        e.preventDefault()
        e.stopPropagation()
      })
      btn.addEventListener('click', e => {
        e.preventDefault()
        e.stopPropagation()
        window.dispatchEvent(new Event(PDF_COMMENT_EVENT))
        this.hideCommentButton()
      })
      document.body.append(btn)
      this.commentButton = btn
    }
    btn.style.left = `${Math.min(x, window.innerWidth - 110)}px`
    btn.style.top = `${Math.min(y + 6, window.innerHeight - 40)}px`
    btn.style.display = 'block'
  }

  hideCommentButton = () => {
    if (this.commentButton) this.commentButton.style.display = 'none'
  }

  /** PDF 에서 글을 끌어 고르면 그 끝에 💬 단추 */
  onMouseUp = (e: MouseEvent) => {
    if (e.button !== 0) return
    window.setTimeout(() => {
      const sel = window.getSelection()
      if (!sel || sel.isCollapsed || !sel.rangeCount) return
      const r = sel.getRangeAt(0)
      if (!this.wrapper.container.contains(r.commonAncestorContainer)) return
      const rects = Array.from(r.getClientRects()).filter(x => x.width > 0.5)
      const last = rects[rects.length - 1]
      if (last) this.showCommentButton(last.right - 40, last.bottom)
    })
  }

  /** 눌러 칠한 문장의 끝에 💬 단추 */
  commentButtonAtOpen() {
    const open = this.open
    if (!open) return this.hideCommentButton()
    const pages = this.rectsOf(open.from, open.to)
    const lastPage = pages[pages.length - 1]
    const r = lastPage?.rects[lastPage.rects.length - 1]
    if (!r) return this.hideCommentButton()
    const base = lastPage.page.getBoundingClientRect()
    this.showCommentButton(base.left + r.right - 40, base.top + r.bottom)
  }

  close() {
    this.hideCommentButton()
    this.open = null
    if (this.trKey) setSelectedSentence(null)
    this.trKey = null
    this.wrapper.container.querySelectorAll('.paper-read-layer').forEach(el => el.remove())
  }

  /** 고른 문장을 칠한다 */
  paint() {
    this.wrapper.container.querySelectorAll('.paper-read-layer').forEach(el => el.remove())
    const open = this.open
    if (!open) return
    const pages = this.rectsOf(open.from, open.to)
    pages.forEach(({ page, rects }) => {
      const layer = document.createElement('div')
      layer.className = 'paper-read-layer'
      for (const r of rects) {
        const hl = document.createElement('div')
        hl.className = 'paper-read-hl'
        place(hl, r)
        layer.append(hl)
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

// ---- 글 조각 안 글자 위치 (PDF 글꼴로) ----

let measureCtx: CanvasRenderingContext2D | null = null
const widthCache = new Map<string, number>()

function measure(font: string, s: string) {
  const key = `${font}|${s}`
  let w = widthCache.get(key)
  if (w == null) {
    measureCtx ??= document.createElement('canvas').getContext('2d')
    if (!measureCtx) return NaN
    measureCtx.font = font
    w = measureCtx.measureText(s).width
    if (widthCache.size > 20000) widthCache.clear()
    widthCache.set(key, w)
  }
  return w
}

/**
 * 글 조각(span)의 [a, b) 글자가 화면에서 차지하는 상자. PDF 글꼴이 브라우저에 올라와 있으면
 * 그 글꼴의 글자 폭으로 재고, 양쪽 맞춤으로 늘어난 폭은 띄어쓰기마다 똑같이 나눈다
 * (TeX 은 한 줄의 띄어쓰기를 똑같이 늘린다). 잴 수 없거나 값이 이상하면 null (대신 글꼴로 잰다)
 */
function spanSlice(span: HTMLElement, str: string, a: number, b: number, fontName?: string) {
  if (!fontName || !str) return null
  if (/rotate/.test(span.style.transform || '')) return null // 세로 글은 그대로
  const font = `100px "${fontName}"`
  try {
    if (!document.fonts.check(font, str)) return null
  } catch {
    return null
  }
  const box = span.getBoundingClientRect()
  if (box.width < 1) return null
  // 띄어쓰기가 아닌 글자 폭 (100px 기준) 의 앞에서부터 합과 띄어쓰기 수
  const words = str.split(/(\s+)/)
  let nonSpace = 0
  let spaces = 0
  for (const w of words) {
    if (!w) continue
    if (/^\s+$/.test(w)) spaces += w.length
    else nonSpace += measure(font, w)
  }
  if (!(nonSpace > 0)) return null
  const scaleOf = (total: number) => box.width / total
  // 글꼴 크기는 모르므로, 띄어쓰기 폭을 보통 폭(글꼴의 공백 폭)이라 두고 나머지를 비율로 맞춘다
  const spaceW = measure(font, ' ')
  let k = scaleOf(nonSpace + spaces * spaceW) // 100px → 화면 배율
  let gap = spaceW * k // 화면에서 띄어쓰기 하나의 폭
  // 양쪽 맞춤: 글자 폭은 글꼴 크기로 정해지고 남는 폭이 띄어쓰기로 간다.
  // 글꼴 크기를 글 조각 높이로 어림해 글자 배율을 잡고, 남은 폭을 띄어쓰기에 나눈다
  const fontPx = parseFloat(getComputedStyle(span).fontSize)
  const zoom = span.offsetHeight > 0 ? box.height / span.offsetHeight : 1
  if (fontPx > 0 && spaces > 0) {
    const kf = (fontPx / 100) * zoom
    const rest = box.width - nonSpace * kf
    const g = rest / spaces
    if (g > 0 && g < fontPx * zoom * 1.5) {
      k = kf
      gap = g
    }
  }
  const xAt = (pos: number) => {
    let x = 0
    let i = 0
    for (const w of words) {
      if (!w) continue
      if (i + w.length <= pos) {
        x += /^\s+$/.test(w) ? w.length * gap : measure(font, w) * k
        i += w.length
        continue
      }
      const part = w.slice(0, pos - i)
      x += /^\s+$/.test(w) ? part.length * gap : measure(font, part) * k
      break
    }
    return x
  }
  const total = xAt(str.length)
  // 잰 폭이 실제 조각 폭과 많이 다르면 글꼴 정보가 맞지 않는 것
  if (!(Math.abs(total - box.width) <= box.width * 0.06 + 2)) return null
  const fix = box.width / total
  return {
    left: box.left + xAt(a) * fix,
    right: box.left + xAt(b) * fix,
    top: box.top,
    bottom: box.bottom,
  }
}

// ---- PDF 그림(캔버스)의 잉크로 단어 경계 맞추기 ----

/**
 * 화면 좌표 x 근처(앞뒤 1.5em)에서 단어 경계를 찾는다: 'start' 는 빈칸 뒤 잉크가 시작하는 곳,
 * 'end' 는 잉크가 끝나고 빈칸이 이어지는 곳. 빈칸은 0.15em 이상 비어 있는 세로줄들.
 * 못 찾으면 null (계산한 위치를 그대로 쓴다)
 */
function snapInk(
  canvas: HTMLCanvasElement,
  box: { top: number; bottom: number },
  x: number,
  em: number,
  kind: 'start' | 'end'
): number | null {
  const cr = canvas.getBoundingClientRect()
  if (cr.width < 1 || !canvas.width) return null
  const sx = canvas.width / cr.width
  const sy = canvas.height / cr.height
  const h = box.bottom - box.top
  // 줄 높이의 가운데 60% 만 본다 (윗줄·아랫줄 글자가 섞이지 않게)
  const y0 = Math.max(0, Math.floor((box.top + h * 0.2 - cr.top) * sy))
  const y1 = Math.min(canvas.height, Math.ceil((box.bottom - h * 0.2 - cr.top) * sy))
  const win = 1.5 * em
  const x0 = Math.max(0, Math.floor((x - win - cr.left) * sx))
  const x1 = Math.min(canvas.width, Math.ceil((x + win - cr.left) * sx))
  if (y1 <= y0 || x1 - x0 < 3) return null
  let img: ImageData
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    img = ctx.getImageData(x0, y0, x1 - x0, y1 - y0)
  } catch {
    return null
  }
  const w = x1 - x0
  const ink: boolean[] = []
  for (let cx = 0; cx < w; cx++) {
    let dark = false
    for (let cy = 0; cy < y1 - y0 && !dark; cy++) {
      const o = (cy * w + cx) * 4
      const lum = 0.3 * img.data[o] + 0.59 * img.data[o + 1] + 0.11 * img.data[o + 2]
      if (img.data[o + 3] > 40 && lum < 160) dark = true
    }
    ink.push(dark)
  }
  const minGap = Math.max(2, Math.round(0.15 * em * sx))
  const target = (x - cr.left) * sx - x0
  let best: number | null = null
  for (let cx = 1; cx < w; cx++) {
    if (kind === 'start' && ink[cx] && !ink[cx - 1]) {
      let gap = 0
      for (let k = cx - 1; k >= 0 && !ink[k]; k--) gap++
      if (gap >= minGap || cx - gap === 0) {
        if (best == null || Math.abs(cx - target) < Math.abs(best - target)) best = cx
      }
    }
    if (kind === 'end' && !ink[cx] && ink[cx - 1]) {
      let gap = 0
      for (let k = cx; k < w && !ink[k]; k++) gap++
      if (gap >= minGap || cx + gap === w) {
        if (best == null || Math.abs(cx - target) < Math.abs(best - target)) best = cx
      }
    }
  }
  if (best == null) return null
  // 잉크 가장자리에서 1px 여유
  const px = kind === 'start' ? best - 1 : best + 1
  return cr.left + (x0 + px) / sx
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

// ---- 코멘트 위치 맞추기 ----

function pairsOf(words: string[]) {
  const out = new Set<string>()
  for (let i = 0; i + 1 < words.length; i++) out.add(`${words[i]} ${words[i + 1]}`)
  if (words.length === 1) out.add(words[0])
  return out
}

const columnCache = new WeakMap<
  Element,
  { width: number; mid: number; left: number; right: number; twoColumn: boolean; count: number }
>()

/** 문단 첫 단어 세 개를 PDF 글에서 찾는 정규식 (사이의 수식·기호·줄끝 하이픈은 건너뛴다) */
function firstWordsRe(key: string) {
  const words = wordsOf(key).filter(w => /^[a-z가-힣]/i.test(w)).slice(0, 3)
  if (words.length < 2) return null
  // 영어는 줄끝 하이픈을, 한글은 어절 가운데 줄바꿈을 건너뛴다.
  // \b 는 한글을 글자로 보지 않으므로 한글 어절의 경계는 앞뒤가 한글이 아닌 것으로 본다
  const hangul = (w: string) => /^[가-힣]/.test(w)
  const esc = (w: string) =>
    w
      .split('')
      .map(ch => ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join(hangul(w) ? '\\s?' : '(?:-\\s*\\n\\s*)?')
  const open = (w: string) => (hangul(w) ? '(?<![가-힣])' : '\\b')
  const close = (w: string) => (hangul(w) ? '' : '\\b')
  const body = words.map((w, i) => (i ? '[\\s\\S]{1,40}?' + open(w) : '') + esc(w) + close(w)).join('')
  return new RegExp(open(words[0]) + body, 'gi')
}

const pdfPairCache = new WeakMap<PdfSentence[], Set<string>[]>()
function pairsCache(sentences: PdfSentence[]) {
  let list = pdfPairCache.get(sentences)
  if (!list) {
    list = sentences.map(s => pairsOf(wordsOf(s.key)))
    pdfPairCache.set(sentences, list)
  }
  return list
}

/** 원고 문장과 단어 짝이 가장 많이 겹치는 PDF 문장 */
function bestPdfSentence(sentences: PdfSentence[], sourceKey: string, pairs?: Set<string>[]) {
  return pdfCandidates(sentences, sourceKey, pairs)[0] ?? null
}

/**
 * 원고 문장과 맞는 PDF 문장 후보: 가장 잘 맞는 것과 거의 같은(80% 이상) 것들을 PDF 순서로.
 * 하나면 확실하고, 여럿이면 같은 문장이 반복되는 글이다
 */
function pdfCandidates(sentences: PdfSentence[], sourceKey: string, pairs?: Set<string>[]) {
  const want = pairsOf(wordsOf(sourceKey))
  if (!want.size) return []
  const scored: { s: PdfSentence; score: number }[] = []
  let bestScore = 0
  for (let i = 0; i < sentences.length; i++) {
    const s = sentences[i]
    const have = pairs ? pairs[i] : pairsOf(wordsOf(s.key))
    let hit = 0
    for (const p of want) if (have.has(p)) hit++
    if (hit < Math.min(2, want.size)) continue
    const score = hit / Math.max(want.size, have.size)
    if (score < 0.3) continue
    scored.push({ s, score })
    bestScore = Math.max(bestScore, score)
  }
  const near = scored.filter(x => x.score >= bestScore * 0.8)
  // 가장 잘 맞는 것을 맨 앞에 (bestPdfSentence 가 쓴다), 나머지는 PDF 순서
  near.sort((a, b) => (a.score === bestScore ? -1 : 0) - (b.score === bestScore ? -1 : 0) || a.s.from - b.s.from)
  return near.map(x => x.s)
}

/** 코멘트가 달린 LaTeX 글에서 PDF 에 보이는 글만 (명령·수식·중괄호 빼기) */
function plainOf(latex: string) {
  return latex
    .replace(/\$[^$]*\$/g, ' ')
    .replace(/\\(cite|ref|eqref|label)\{[^}]*\}/g, ' ')
    .replace(/\\[A-Za-z@]+\*?/g, ' ')
    .replace(/[{}~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * hay 에서 needle 이 나오는 곳 모두: 글자 사이 공백·줄바꿈·하이픈을 무시한다
 * (작은 대문자 제목은 PDF 글에서 "R ELATED W ORK" 처럼 쪼개진다). 너무 짧은 글(4자 미만)은 찾지 않는다
 */
function findAllSpaced(hay: string, needle: string) {
  const chars = needle.replace(/\s+/g, '').split('')
  if (chars.length < 4 || chars.length > 400) return []
  const re = new RegExp(
    chars.map(ch => ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(?:\\s|-\\s*\\n)*'),
    'gi'
  )
  const out: { from: number; to: number }[] = []
  let m: RegExpExecArray | null
  while ((m = re.exec(hay))) {
    out.push({ from: m.index, to: m.index + m[0].length })
    if (out.length > 50) break
  }
  return out
}

/** hay 에서 needle 을 찾는다: 공백·줄바꿈·줄 끝 하이픈 차이는 무시. 단어가 둘 미만이면 찾지 않는다 */
function findLoose(hay: string, needle: string) {
  const words = needle.split(/\s+/).filter(Boolean)
  if (!words.length || (words.length < 2 && words[0].length < 4)) return null
  const esc = (w: string) =>
    w
      .split('')
      .map(ch => ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('(?:-\\s*\\n\\s*)?')
  const re = new RegExp(words.map(esc).join('\\s+'), 'i')
  const m = re.exec(hay)
  return m ? { from: m.index, to: m.index + m[0].length } : null
}
