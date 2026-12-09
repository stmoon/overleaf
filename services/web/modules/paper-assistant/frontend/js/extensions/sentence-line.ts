// 편집기(Code·Visual)에서 문장을 누르면 PDF 처럼 그 문장을 칠하고, 바로 아래에 작은 한 줄 번역을 단다
// (PaperReviewer 의 "문장을 클릭하면 줄 사이에 번역"). 같은 문장을 다시 누르거나 Esc, 글을 고치면 사라진다.
import { Extension, StateEffect, StateField } from '@codemirror/state'
import { Decoration, DecorationSet, EditorView, WidgetType } from '@codemirror/view'
import { paragraphAt, SourceSentence } from '../util/prep-text'
import { sourceParagraphs } from '../util/source-index'
import { translationOf } from '../util/prep-client'
import { setMathText } from '../util/math-text'

const showEffect = StateEffect.define<SourceSentence | null>()

class TranslationLine extends WidgetType {
  constructor(readonly key: string) {
    super()
  }

  eq(other: TranslationLine) {
    return other.key === this.key
  }

  toDOM() {
    const el = document.createElement('span')
    el.className = 'paper-sentence-tr'
    el.textContent = '…'
    translationOf(this.key).then(tr => setMathText(el, tr))
    return el
  }

  ignoreEvent() {
    return false
  }
}

const mark = Decoration.mark({ class: 'paper-sentence-hl' })

const shown = StateField.define<{ sentence: SourceSentence | null; deco: DecorationSet }>({
  create: () => ({ sentence: null, deco: Decoration.none }),
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(showEffect)) {
        const s = e.value
        return {
          sentence: s,
          deco: s
            ? Decoration.set([
                mark.range(s.from, s.to),
                Decoration.widget({ widget: new TranslationLine(s.key), side: 1 }).range(s.to),
              ])
            : Decoration.none,
        }
      }
    }
    // 글을 고치면 지운다 (번역이 맞지 않게 된다)
    if (tr.docChanged && value.sentence) return { sentence: null, deco: Decoration.none }
    return value
  },
  provide: f => EditorView.decorations.from(f, v => v.deco),
})

const theme = EditorView.baseTheme({
  '.paper-sentence-hl': {
    backgroundColor: 'rgba(124, 58, 237, .13)',
    borderBottom: '2px solid #7c3aed',
  },
  // 문장 바로 아래 한 줄: 줄 폭 전체를 차지하는 inline-block 으로 다음 글을 아래로 민다
  '.paper-sentence-tr': {
    display: 'inline-block',
    width: '100%',
    boxSizing: 'border-box',
    font: '13px/1.6 "Pretendard", "Noto Sans KR", sans-serif',
    color: '#5b21b6',
    background: '#f6f3ff',
    borderLeft: '3px solid #c4b5fd',
    borderRadius: '3px',
    padding: '1px 10px',
    margin: '2px 0 4px',
    whiteSpace: 'normal',
    textIndent: '0',
  },
  '&dark .paper-sentence-tr': { background: '#2e2650', color: '#ddd6fe' },
})

const clicks = EditorView.domEventHandlers({
  mouseup(event, view) {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
      return false
    }
    // 드래그로 글을 고른 경우는 두지 않는다
    window.setTimeout(() => {
      if (!view.state.selection.main.empty) return
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
      if (pos == null) return
      const p = paragraphAt(sourceParagraphs(view.state.doc), pos)
      const s = p?.sentences.find(x => pos >= x.from && pos <= x.to) || null
      const cur = view.state.field(shown).sentence
      const same = cur && s && cur.from === s.from && cur.to === s.to
      view.dispatch({ effects: showEffect.of(same ? null : s) })
    })
    return false
  },
  keydown(event, view) {
    if (event.key === 'Escape' && view.state.field(shown).sentence) {
      view.dispatch({ effects: showEffect.of(null) })
    }
    return false
  },
})

export const sentenceLine: Extension = [shown, theme, clicks]
