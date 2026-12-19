// 편집기(Code·Visual)에서 문장을 누르면 PDF 처럼 그 문장을 칠하고, 그 번역을 아래 패널 맨 위 한 줄에 보인다.
// 같은 문장을 다시 누르거나 Esc, 글을 고치면 사라진다.
import { Extension, StateEffect, StateField } from '@codemirror/state'
import { Decoration, DecorationSet, EditorView, ViewPlugin } from '@codemirror/view'
import { paragraphAt, SourceSentence } from '../util/prep-text'
import { sourceParagraphs } from '../util/source-index'
import { onSelectedSentence, setSelectedSentence } from '../util/selected-sentence'
import { READ_EVENT, ReadEventDetail } from '../util/pdf-reader'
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

// 키보드로 커서를 옮기면 칠한 문장도 커서가 있는 문장으로 (PDF 도 그 문장을 따라 칠한다).
// 마우스로 누른 것은 위 clicks 가 처리한다 (같은 문장을 다시 누르면 지우기)
const follow = ViewPlugin.define(view => ({
  update(u) {
    if (!u.selectionSet || u.docChanged) return
    if (!u.transactions.some(tr => tr.isUserEvent('select') && !tr.isUserEvent('select.pointer'))) return
    const sel = u.state.selection.main
    if (!sel.empty) return
    const pos = sel.head
    const cur = u.state.field(shown).sentence
    if (cur && pos >= cur.from && pos <= cur.to) return
    const p = paragraphAt(sourceParagraphs(u.state.doc), pos)
    const s = p?.sentences.find(x => pos >= x.from && pos <= x.to) || null
    window.setTimeout(() => view.dispatch({ effects: showEffect.of(s) }))
  },
}))

// 고른 문장을 아래 패널 맨 위 한 줄 번역에 알린다
const notify = ViewPlugin.define(() => ({
  update(u) {
    const before = u.startState.field(shown).sentence
    const after = u.state.field(shown).sentence
    if (before !== after) setSelectedSentence(after?.key ?? null)
  },
}))

// PDF 에서 누른 문장도 편집기(Code·Visual)에서 같은 보라색으로 칠한다. PDF 에서 닫으면 같이 지운다
const fromPdf = ViewPlugin.define(view => {
  const onRead = (e: Event) => {
    const { sentence } = (e as CustomEvent<ReadEventDetail>).detail
    // 다른 파일 편집기(닫힌 뷰)는 건드리지 않는다
    if (!view.dom.isConnected) return
    if (sentence && sentence.to > view.state.doc.length) return
    view.dispatch({ effects: showEffect.of(sentence ?? null) })
  }
  window.addEventListener(READ_EVENT, onRead)
  const off = onSelectedSentence(key => {
    if (key == null && view.state.field(shown).sentence) {
      window.setTimeout(() => view.dispatch({ effects: showEffect.of(null) }))
    }
  })
  return {
    destroy() {
      window.removeEventListener(READ_EVENT, onRead)
      off()
    },
  }
})

export const sentenceLine: Extension = [shown, theme, clicks, follow, notify, fromPdf]
