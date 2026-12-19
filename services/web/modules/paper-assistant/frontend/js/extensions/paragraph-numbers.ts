// 편집기 문단 번호: 본문 문단 첫머리에 작은 "P3" 표시. 누르면 PDF 가 그 문단으로 간다.
// 글을 고치는 동안에는 위치만 따라 옮기고, 잠시 멈추면 번호를 다시 센다.
import { RangeSetBuilder, StateEffect } from '@codemirror/state'
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate, WidgetType } from '@codemirror/view'
import { sourceParagraphs } from '../util/source-index'
import { gotoParagraph, onParagraphNumbers, paragraphNumbersShown } from '../util/paragraph-numbers'
import { numberInOpenFile } from '../util/paper-numbering'

const RECOUNT_DELAY = 400
const recount = StateEffect.define<null>()

class NumberWidget extends WidgetType {
  constructor(readonly n: number) {
    super()
  }

  eq(other: NumberWidget) {
    return other.n === this.n
  }

  toDOM() {
    const el = document.createElement('span')
    el.className = 'paper-pnum'
    el.textContent = `P${this.n}`
    el.title = `문단 ${this.n} — 누르면 PDF 에서 이 문단으로`
    el.setAttribute('aria-hidden', 'true')
    el.addEventListener('mousedown', e => {
      e.preventDefault()
      e.stopPropagation()
      gotoParagraph(this.n, 'editor')
    })
    return el
  }

  ignoreEvent() {
    return true
  }
}

function build(view: EditorView): DecorationSet {
  if (!paragraphNumbersShown()) return Decoration.none
  const b = new RangeSetBuilder<Decoration>()
  sourceParagraphs(view.state.doc).forEach((p, i) => {
    b.add(p.from, p.from, Decoration.widget({ widget: new NumberWidget(numberInOpenFile(i)), side: -1 }))
  })
  return b.finish()
}

const plugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    timer: number | null = null
    off: () => void

    constructor(readonly view: EditorView) {
      this.decorations = build(view)
      this.off = onParagraphNumbers(() => view.dispatch({ effects: recount.of(null) }))
    }

    update(u: ViewUpdate) {
      if (u.transactions.some(t => t.effects.some(e => e.is(recount)))) {
        this.decorations = build(u.view)
        return
      }
      if (!u.docChanged) return
      this.decorations = this.decorations.map(u.changes)
      if (this.timer != null) window.clearTimeout(this.timer)
      this.timer = window.setTimeout(() => {
        this.timer = null
        this.view.dispatch({ effects: recount.of(null) })
      }, RECOUNT_DELAY)
    }

    destroy() {
      this.off()
      if (this.timer != null) window.clearTimeout(this.timer)
    }
  },
  { decorations: v => v.decorations }
)

const theme = EditorView.baseTheme({
  '.paper-pnum': {
    display: 'inline-block',
    marginRight: '4px',
    padding: '0 4px',
    borderRadius: '3px',
    fontFamily: 'system-ui, sans-serif',
    fontSize: '0.72em',
    fontWeight: '600',
    lineHeight: '1.45',
    verticalAlign: '0.12em',
    color: '#6d28d9',
    background: 'rgba(124, 58, 237, .12)',
    cursor: 'pointer',
    userSelect: 'none',
  },
  '.paper-pnum:hover': { background: 'rgba(124, 58, 237, .25)' },
  '&dark .paper-pnum': { color: '#c4b5fd', background: 'rgba(167, 139, 250, .18)' },
})

export const paragraphNumbers = [plugin, theme]
