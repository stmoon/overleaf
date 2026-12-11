// CodeMirror 확장
//  - 현재 편집기를 editorBridge 에 등록 (AI·Git 패널이 선택 영역을 읽고 고치도록)
//  - Ctrl(⌘)+마우스: 단어 뜻 (PaperReviewer web/js/hover.js 방식, 미리 준비한 뜻을 바로 보여줌)
//  - Mod-Alt-e: 선택 문단을 AI 패널에서 수정
import { EditorView, keymap, ViewPlugin, ViewUpdate } from '@codemirror/view'
import { Extension, Prec } from '@codemirror/state'
import { editorBridge, openPaperRailTab } from '../util/editor-bridge'
import { syncPrep, wordMeaning } from '../util/prep-client'
import { paperVisual } from './paper-visual'
import { sentenceLine } from './sentence-line'
import { gitChanges } from './git-changes'
import { paragraphNumbers } from './paragraph-numbers'
import { EDITOR_SELECT_EVENT, EditorSelectDetail } from '../util/paragraph-numbers'
import { hideTip, showTip, tipShown } from '../util/hover-tip'
import { LETTER, paragraphAt } from '../util/prep-text'
import { sourceParagraphs } from '../util/source-index'

// ---- Ctrl(⌘)+마우스: 단어 뜻 ----
// PaperReviewer 와 같다.
//  - Ctrl 을 누른 채 단어 위로 가거나, 단어 위에서 Ctrl 을 누르면 단어 바로 아래 말풍선을 띄운다
//  - 그 문장의 어려운 단어 목록(미리 준비)을 먼저, 없으면 논문 단어 목록을 본다 → 서버에 묻지 않고 바로
//  - 둘 다 없을 때만 0.3초 머문 뒤 짧은 뜻을 실시간으로 묻는다
//  - Ctrl 을 떼거나, Ctrl 없이 움직이거나, 스크롤하면 숨긴다
// 맥은 ⌘ 도 된다. Ctrl(⌘)+클릭도 같은 말풍선을 띄운다(Overleaf 우클릭 메뉴 대신).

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
    sentence: sentenceAt(view, line.from + a),
    box,
  }
}

/** pos 가 든 문장 (prep-text paragraphsOf 와 같은 규칙 → 미리 준비한 문장 키와 같다) */
function sentenceAt(view: EditorView, pos: number): string | null {
  const p = paragraphAt(sourceParagraphs(view.state.doc), pos)
  return p?.sentences.find(s => pos >= s.from && pos < s.to)?.key ?? null
}

function showHit(hit: Hit | null) {
  if (!hit) return hideTip()
  showTip({
    key: `${hit.from}|${hit.word}|${Math.round(hit.box.left)}|${Math.round(hit.box.top)}`,
    word: hit.word,
    sentence: hit.sentence,
    box: hit.box,
    prepared: wordMeaning(hit.sentence, hit.word),
  })
}

const hoverController = ViewPlugin.fromClass(
  class {
    last: { x: number; y: number } | null = null
    syncTimer: number | null = null

    constructor(readonly view: EditorView) {
      window.addEventListener('keydown', this.onKeyDown, true)
      window.addEventListener('keyup', this.onKeyUp, true)
      window.addEventListener('mousemove', this.onWindowMove, true)
      window.addEventListener('blur', hideTip)
      window.addEventListener('scroll', hideTip, true)
      // 문서를 열면 아직 없는 단어·문장의 뜻을 미리 준비시킨다
      this.scheduleSync(500)
    }

    destroy() {
      window.removeEventListener('keydown', this.onKeyDown, true)
      window.removeEventListener('keyup', this.onKeyUp, true)
      window.removeEventListener('mousemove', this.onWindowMove, true)
      window.removeEventListener('blur', hideTip)
      window.removeEventListener('scroll', hideTip, true)
      if (this.syncTimer != null) window.clearTimeout(this.syncTimer)
      hideTip()
    }

    update(update: ViewUpdate) {
      if (update.docChanged) {
        hideTip()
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
      else if (tipShown()) hideTip()
    }

    onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return hideTip()
      // 편집기 밖(PDF 미리보기 등)에서는 그쪽이 맡는다
      if (
        (e.key === 'Control' || e.key === 'Meta') &&
        this.last &&
        this.inEditor(this.last.x, this.last.y)
      ) {
        this.show(this.last.x, this.last.y)
      }
    }

    onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Control' || e.key === 'Meta') hideTip()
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
        // 사람이 커서를 옮기거나 글을 고르면 PDF 도 그 문장으로 (프로그램이 옮긴 선택은 빼서 서로 되먹지 않게)
        if (update.selectionSet && !update.docChanged && update.transactions.some(tr => tr.isUserEvent('select'))) {
          window.dispatchEvent(
            new CustomEvent<EditorSelectDetail>(EDITOR_SELECT_EVENT, {
              detail: { pos: update.state.selection.main.head },
            })
          )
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
  paperVisual,
  sentenceLine,
  gitChanges,
  paragraphNumbers,
  bridgePlugin(options?.docName ?? null),
  // Overleaf 우클릭 메뉴(맥 Ctrl+클릭)보다 먼저 받도록 최우선
  Prec.highest(hoverController),
  rewriteKeymap,
]
