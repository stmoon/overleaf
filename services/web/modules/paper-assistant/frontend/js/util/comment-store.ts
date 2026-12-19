// 편집기의 코멘트(검토 패널) ↔ PDF 연결에 쓰는 공유 상태.
//  - 편집기 쪽(comment-bridge.tsx)이 열린 문서의 풀리지 않은 코멘트 위치를 넣는다
//  - PDF 쪽(pdf-reader.ts)이 그 위치를 PDF 글에서 찾아 노란색으로 칠한다
//  - Ctrl+Alt+M 은 PDF 에서 고른 문장/글을 알아야 하므로 지금 PDF 도우미를 여기 둔다
export type CommentSpot = { threadId: string; from: number; to: number; text: string }

let comments: CommentSpot[] = []
const listeners = new Set<() => void>()

export function setComments(list: CommentSpot[]) {
  const same =
    list.length === comments.length &&
    list.every((c, i) => c.threadId === comments[i].threadId && c.from === comments[i].from && c.to === comments[i].to)
  if (same) return
  comments = list
  listeners.forEach(fn => fn())
}

export function getComments() {
  return comments
}

export function onComments(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/** PDF 쪽에서 코멘트 칠을 누르면: 편집기에서 그 코멘트를 연다 */
export const OPEN_COMMENT_EVENT = 'paper:open-comment'
export type OpenCommentDetail = { threadId: string; from: number; to: number }

/**
 * PDF 에서 고른 곳의 원고 위치.
 *  - 'selection': PDF 에서 끌어 고른 글 / 'open': PDF 에서 눌러 칠해 둔 문장
 *  - null: 그런 것이 없음 / 'missing': 골랐지만 열린 원고 파일에서 못 찾음
 */
export type PdfPick =
  | { from: number; to: number }
  | 'missing'
  | null
  /** 다른 원고 파일의 글: 그 파일을 그 줄에서 열고, 열린 뒤 retry() 로 위치를 다시 구한다 */
  | { file: string; line: number; retry: () => PdfPick }
let pdfPicker: ((kind: 'selection' | 'open') => PdfPick) | null = null
export function setPdfPicker(fn: ((kind: 'selection' | 'open') => PdfPick) | null) {
  pdfPicker = fn
}
export function pickFromPdf(kind: 'selection' | 'open'): PdfPick {
  return pdfPicker ? pdfPicker(kind) : null
}

/** PDF 위 💬 단추: PDF 에서 고른 글(또는 눌러 둔 문장)에 코멘트를 단다 */
export const PDF_COMMENT_EVENT = 'paper:pdf-comment'
