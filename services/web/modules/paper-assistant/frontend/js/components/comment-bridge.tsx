// 코멘트를 PDF 와 이어 준다 (편집기 안에 붙는 보이지 않는 부품: 검토 패널 정보를 읽을 수 있는 자리).
//  - Ctrl+Alt+M (맥 Ctrl+Option+M) 또는 PDF 위 💬 단추: 코멘트 추가 (PDF 의 글이 다른 장절 파일에 있으면 그 파일을 열어서)
//      PDF 에서 글을 끌어 골랐거나 문장을 눌러 두었으면 → 원고의 그 글(문장)에
//      편집기에서 글을 골랐으면 → 그 글에, 아니면 커서가 있는 문장에
//  - 열린 문서의 풀리지 않은 코멘트 위치를 PDF 쪽에 알려 노란색으로 칠하게 한다
//  - PDF 의 코멘트 칠을 누르면 왼쪽 검토 사이드바에서 그 코멘트를 연다.
//    PDF 만 보는 전체 화면이면 편집기 화면으로 넘기지 않고 원고·PDF 나란히 보기로 바꿔 PDF 를 계속 보이게 한다
import { useCallback, useEffect } from 'react'
import { useRangesContext } from '@/features/review-panel/context/ranges-context'
import { useThreadsContext } from '@/features/review-panel/context/threads-context'
import useReviewPanelLayout from '@/features/review-panel/hooks/use-review-panel-layout'
import { useReviewPanelViewActionsContext } from '@/features/review-panel/context/review-panel-view-context'
import { useLayoutContext } from '@/shared/context/layout-context'
import { editorBridge } from '../util/editor-bridge'
import { paragraphAt } from '../util/prep-text'
import { sourceParagraphs } from '../util/source-index'
import { getOpenPath, openFileAt } from '../util/paper-numbering'
import {
  OPEN_COMMENT_EVENT,
  OpenCommentDetail,
  PDF_COMMENT_EVENT,
  PdfPick,
  pickFromPdf,
  setComments,
} from '../util/comment-store'

function toast(text: string) {
  const el = document.createElement('div')
  el.textContent = text
  el.style.cssText =
    'position:fixed;left:50%;bottom:70px;transform:translateX(-50%);z-index:9999;padding:8px 14px;border-radius:6px;' +
    'background:#1b222c;color:#fff;font-size:13px;box-shadow:0 4px 14px rgba(0,0,0,.3)'
  document.body.append(el)
  window.setTimeout(() => el.remove(), 2600)
}

export default function CommentBridge() {
  const ranges = useRangesContext()
  const threads = useThreadsContext()
  const { openReviewPanel } = useReviewPanelLayout()
  const { setView } = useReviewPanelViewActionsContext()
  const { pdfLayout, view: layoutView, setView: setLayoutView, changeLayout } = useLayoutContext()

  // 풀리지 않은 코멘트 위치 → PDF
  useEffect(() => {
    const list = (ranges?.comments || [])
      .filter(c => !threads?.[c.op.t]?.resolved && !c.resolved)
      .map(c => ({ threadId: c.op.t, from: c.op.p, to: c.op.p + c.op.c.length, text: c.op.c }))
      .sort((a, b) => a.from - b.from)
    setComments(list)
  }, [ranges, threads])
  useEffect(() => () => setComments([]), [])

  // Ctrl+Alt+M (편집기·PDF 어디서든) 과 PDF 위 💬 단추
  useEffect(() => {
    let cancelWait: (() => void) | null = null

    const startComment = (range: { from: number; to: number } | null) => {
      const view = editorBridge.getView()
      if (!view) return
      // PDF 만 보는 전체 화면이면 편집기가 보여야 코멘트 칸이 뜬다
      if (pdfLayout === 'flat' && layoutView === 'pdf') setLayoutView('editor')
      if (range) {
        view.dispatch({ selection: { anchor: range.from, head: range.to }, scrollIntoView: true })
      }
      view.focus()
      // Overleaf 의 코멘트 추가(검토 패널 입력 칸)를 그대로 쓴다
      window.setTimeout(() => window.dispatchEvent(new Event('add-new-review-comment')), 30)
    }

    /** PDF 에서 고른 곳: 다른 원고 파일이면 그 파일을 열고, 열린 뒤 그 자리에 코멘트. 처리했으면 true */
    const fromPdf = (pick: PdfPick): boolean => {
      if (!pick) return false
      if (pick === 'missing') {
        toast('PDF 에서 고른 글을 원고에서 찾지 못했습니다 (그림·표 안 글이거나 아직 다시 컴파일하지 않았을 수 있습니다).')
        return true
      }
      if (!('file' in pick)) {
        startComment(pick)
        return true
      }
      if (!openFileAt(pick.file, pick.line)) {
        toast('그 글이 든 원고 파일을 열지 못했습니다.')
        return true
      }
      cancelWait?.()
      const name = pick.file.slice(pick.file.lastIndexOf('/') + 1)
      const until = Date.now() + 8000
      const check = () => {
        if (Date.now() > until) {
          cancelWait?.()
          return
        }
        if (getOpenPath() !== pick.file || editorBridge.getDocName() !== name) return
        cancelWait?.()
        window.setTimeout(() => {
          const again = pick.retry()
          if (again && typeof again === 'object' && !('file' in again)) startComment(again)
          else toast('열린 파일에서 그 글의 위치를 찾지 못했습니다.')
        }, 80)
      }
      const off = editorBridge.subscribe(check)
      const timer = window.setTimeout(() => cancelWait?.(), 8500)
      cancelWait = () => {
        off()
        window.clearTimeout(timer)
        cancelWait = null
      }
      return true
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'KeyM' || !e.ctrlKey || !e.altKey || e.shiftKey || e.metaKey) return
      e.preventDefault()
      e.stopPropagation()
      const view = editorBridge.getView()
      if (!view) return
      const main = view.state.selection.main
      const cursorSentence = () => {
        const pos = main.head
        const s = paragraphAt(sourceParagraphs(view.state.doc), pos)?.sentences.find(
          x => pos >= x.from && pos <= x.to
        )
        return s ? { from: s.from, to: s.to } : null
      }
      // 고르는 순서: 편집기에서 고른 글 → PDF 에서 고른 글 → (편집기를 쓰는 중이면) 커서 문장
      //             → PDF 에서 눌러 둔 문장 → 커서 문장
      if (!main.empty && view.hasFocus) return startComment({ from: main.from, to: main.to })
      if (fromPdf(pickFromPdf('selection'))) return
      if (view.hasFocus) return startComment(cursorSentence())
      if (fromPdf(pickFromPdf('open'))) return
      startComment(!main.empty ? { from: main.from, to: main.to } : cursorSentence())
    }

    const onPdfButton = () => {
      if (fromPdf(pickFromPdf('selection'))) return
      if (fromPdf(pickFromPdf('open'))) return
      toast('PDF 에서 글을 끌어 고르거나 문장을 눌러 주세요.')
    }

    window.addEventListener('keydown', onKey, true)
    window.addEventListener(PDF_COMMENT_EVENT, onPdfButton)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener(PDF_COMMENT_EVENT, onPdfButton)
      cancelWait?.()
    }
  }, [pdfLayout, layoutView, setLayoutView])

  // 왼쪽 검토 사이드바에서 그 코멘트를 연다.
  //  PDF 만 보는 전체 화면이면 원고·PDF 나란히 보기로 바꾼다 (PDF 는 그대로 보이고, 검토 사이드바는 원고 옆에 붙어 있다)
  const openInEditor = useCallback(
    ({ from, to }: { from: number; to: number }) => {
      const view = editorBridge.getView()
      if (!view) return
      if (pdfLayout === 'flat' && layoutView === 'pdf') changeLayout('sideBySide')
      openReviewPanel()
      setView('cur_file')
      view.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true })
      view.focus()
    },
    [openReviewPanel, setView, pdfLayout, layoutView, changeLayout]
  )

  // PDF 의 코멘트 칠을 눌렀을 때
  useEffect(() => {
    const onOpen = (e: Event) => openInEditor((e as CustomEvent<OpenCommentDetail>).detail)
    window.addEventListener(OPEN_COMMENT_EVENT, onOpen)
    return () => window.removeEventListener(OPEN_COMMENT_EVENT, onOpen)
  }, [openInEditor])

  return null
}


