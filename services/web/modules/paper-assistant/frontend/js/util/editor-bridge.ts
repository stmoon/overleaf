// 편집기(CodeMirror)와 레일 패널(AI·Git)을 잇는 다리.
// CodeMirror 확장이 현재 EditorView 를 등록하고, 패널은 여기서 선택 영역을 읽고
// 수정 결과를 반영한다. 패널은 CodeMirror React 컨텍스트 밖에 있으므로 이 방식을 쓴다.
import { EditorView } from '@codemirror/view'
import { EditorSelection } from '@codemirror/state'

export type SelectionInfo = {
  from: number
  to: number
  text: string
}

type Listener = () => void

let activeView: EditorView | null = null
let activeDocName: string | null = null
let version = 0
const listeners = new Set<Listener>()

function notify() {
  version++
  for (const listener of listeners) {
    listener()
  }
}

export const editorBridge = {
  setView(view: EditorView, docName?: string | null) {
    activeView = view
    activeDocName = docName ?? null
    notify()
  },
  getDocName() {
    return activeDocName
  },
  clearView(view: EditorView) {
    if (activeView === view) {
      activeView = null
      notify()
    }
  },
  changed() {
    notify()
  },
  getView() {
    return activeView
  },
  subscribe(listener: Listener) {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
  getVersion() {
    return version
  },

  getSelection(): SelectionInfo | null {
    if (!activeView) return null
    const { from, to } = activeView.state.selection.main
    if (from === to) return null
    return { from, to, text: activeView.state.sliceDoc(from, to) }
  },

  getDocText(): string {
    return activeView ? activeView.state.doc.toString() : ''
  },

  /** 선택 영역 앞뒤 문맥 (AI 가 문체·용어를 맞추도록) */
  getContextAround(from: number, to: number, chars = 2000): string {
    if (!activeView) return ''
    const doc = activeView.state.doc
    return (
      doc.sliceString(Math.max(0, from - chars), from) +
      '\n[...선택 영역...]\n' +
      doc.sliceString(to, Math.min(doc.length, to + chars))
    )
  },

  /**
   * from~to 의 내용이 expected 와 같을 때만 바꾼다. 그 사이 문서가 바뀌어
   * 위치가 밀렸으면 expected 가 문서에 한 번만 나올 때 그 위치를 바꾼다.
   */
  replaceRange(
    from: number,
    to: number,
    expected: string,
    insert: string
  ): boolean {
    const view = activeView
    if (!view) return false
    let start = from
    let end = to
    if (view.state.sliceDoc(from, to) !== expected) {
      const text = view.state.doc.toString()
      const first = text.indexOf(expected)
      if (first === -1 || text.indexOf(expected, first + 1) !== -1) {
        return false
      }
      start = first
      end = first + expected.length
    }
    view.dispatch({
      changes: { from: start, to: end, insert },
      selection: EditorSelection.range(start, start + insert.length),
      scrollIntoView: true,
      userEvent: 'input.paper-ai',
    })
    view.focus()
    return true
  },

  insertAtCursor(insert: string): boolean {
    const view = activeView
    if (!view) return false
    const { from, to } = view.state.selection.main
    view.dispatch({
      changes: { from, to, insert },
      selection: EditorSelection.cursor(from + insert.length),
      scrollIntoView: true,
      userEvent: 'input.paper-ai',
    })
    view.focus()
    return true
  },

  /** 현재 문서 형식 (AI 에게 알려 주어 문법을 지키게 한다) */
  getFormat(): 'markdown' | 'latex' {
    return /\.(md|markdown)$/i.test(activeDocName || '') ? 'markdown' : 'latex'
  },
}

export function openPaperRailTab(tab: 'paper-ai' | 'paper-git') {
  window.dispatchEvent(
    new CustomEvent('ui:select-rail-tab', { detail: { tab, open: true } })
  )
}
