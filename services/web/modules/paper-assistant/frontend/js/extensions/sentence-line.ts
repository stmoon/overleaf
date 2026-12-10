// 편집기(Code·Visual)에서 문장을 누르면 PDF 처럼 그 문장을 칠하고, 그 번역을 아래 패널 맨 위 한 줄에 보인다.
// 같은 문장을 다시 누르거나 Esc, 글을 고치면 사라진다.
import { Extension, StateEffect, StateField } from '@codemirror/state'
import { Decoration, DecorationSet, EditorView, ViewPlugin } from '@codemirror/view'
import { paragraphAt, SourceSentence } from '../util/prep-text'
import { sourceParagraphs } from '../util/source-index'
import { setSelectedSentence } from '../util/selected-sentence'
import { headingAt, SECTION_EVENT, SectionEventDetail } from '../util/section-outline'

const showEffect = StateEffect.define<SourceSentence | null>()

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
            ? Decoration.set([mark.range(s.from, s.to)])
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
      // 장절 제목을 누르면 아래 패널에 그 장절 구조(문단별 요약)
      const head = headingAt(view.state.doc, pos)
      if (head) {
        if (view.state.field(shown).sentence) view.dispatch({ effects: showEffect.of(null) })
        window.dispatchEvent(new CustomEvent<SectionEventDetail>(SECTION_EVENT, { detail: { pos: head.from } }))
        return
      }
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

// 고른 문장을 아래 패널 맨 위 한 줄 번역에 알린다
const notify = ViewPlugin.define(() => ({
  update(u) {
    const before = u.startState.field(shown).sentence
    const after = u.state.field(shown).sentence
    if (before !== after) setSelectedSentence(after?.key ?? null)
  },
}))

export const sentenceLine: Extension = [shown, theme, clicks, notify]
