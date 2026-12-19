// 문단 번호 (P1, P2, …): 논문 전체에서 이어 센다 (\input 한 장절 파일 포함, util/paper-numbering.ts).
//  - 편집기·PDF·장절 구조 패널·MCP 가 모두 같은 번호를 쓴다
//  - 다른 파일의 문단 번호를 누르면 그 파일을 열어 그 문단으로 간다
//  - 번호를 누르면 편집기와 PDF 가 함께 그 문단으로 간다
//  - Ctrl+Alt+P 로 보이기·숨기기 (브라우저에 기억)
import { useEffect } from 'react'
import { EditorSelection, Text } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { editorBridge } from './editor-bridge'
import { sourceParagraphs } from './source-index'
import {
  isOpenFile,
  numberInOpenFile,
  onNumbering,
  openParagraphFile,
  paperParagraph,
} from './paper-numbering'

export const PARA_GOTO_EVENT = 'paper:goto-paragraph'
export type ParaGotoDetail = { n: number; origin: 'editor' | 'pdf' | 'panel' }

/** 문단 시작 위치 → 논문 번호 (본문 문단이 아니면 null) */
export function paragraphNumber(doc: Text, from: number) {
  const i = sourceParagraphs(doc).findIndex(p => p.from === from)
  return i < 0 ? null : numberInOpenFile(i)
}

/** 편집기에서 사람이 커서를 옮기거나 글을 고르면 (PDF 를 그 문장으로 옮긴다) */
export const EDITOR_SELECT_EVENT = 'paper:editor-select'
export type EditorSelectDetail = { pos: number }

/** 편집기를 그 범위가 화면 한가운데 오도록 (긴 범위는 앞머리가 가운데) */
export function centerOn(from: number, to: number = from) {
  const view = editorBridge.getView()
  const lines = view ? view.state.doc.lineAt(to).number - view.state.doc.lineAt(from).number : 0
  const range = lines > 6 ? EditorSelection.cursor(from) : EditorSelection.range(from, to)
  return EditorView.scrollIntoView(range, { y: 'center' })
}

/** 논문 번호 → 열린 파일 안의 문단 (다른 파일의 문단이면 null) */
export function paragraphByNumber(doc: Text, n: number) {
  const p = paperParagraph(n)
  if (!p || !isOpenFile(p.file)) return null
  return sourceParagraphs(doc)[p.local] ?? null
}

/** 번호로 가기: 누른 쪽이 아닌 편집기·PDF 를 그 문단으로 옮긴다 */
export function gotoParagraph(n: number, origin: ParaGotoDetail['origin']) {
  const view = editorBridge.getView()
  const target = paperParagraph(n)
  // 다른 파일의 문단이면 그 파일을 그 줄에서 연다. 열린 파일이면 그 문단을 고른다
  const opened = origin !== 'editor' && target != null && openParagraphFile(target)
  if (view && origin !== 'editor' && !opened) {
    const p = paragraphByNumber(view.state.doc, n)
    if (p) {
      view.dispatch({
        selection: { anchor: p.from },
        effects: centerOn(p.from, p.to),
      })
    }
  }
  window.dispatchEvent(new CustomEvent<ParaGotoDetail>(PARA_GOTO_EVENT, { detail: { n, origin } }))
}

// ---- 보이기·숨기기 ----

const KEY = 'paper-paragraph-numbers'
let shown = (() => {
  try {
    return localStorage.getItem(KEY) !== 'off'
  } catch {
    return true
  }
})()
const listeners = new Set<() => void>()

export const paragraphNumbersShown = () => shown

// 원고를 새로 받았거나 열린 파일이 바뀌면 번호가 달라지니 다시 그리게 한다
onNumbering(() => listeners.forEach(fn => fn()))

export function onParagraphNumbers(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

export function setParagraphNumbersShown(v: boolean) {
  shown = v
  try {
    localStorage.setItem(KEY, v ? 'on' : 'off')
  } catch {
    // 기억은 못 해도 이번 화면에는 적용
  }
  listeners.forEach(fn => fn())
}

/** Ctrl+Alt+P: 문단 번호 보이기·숨기기 */
export function useParagraphNumbersToggle() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'KeyP' || !e.ctrlKey || !e.altKey || e.shiftKey || e.metaKey) return
      e.preventDefault()
      e.stopPropagation()
      setParagraphNumbersShown(!shown)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
}
