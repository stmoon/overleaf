// PDF 미리보기 글을 문장으로 나눈다 (PaperReviewer 원문 PDF 읽기와 같은 쓰임).
// pdf.js 가 화면에 깔아 두는 글 레이어(.textLayer)의 글 조각(span)은 getTextContent 의 글 조각과
// 순서가 같다(뷰어와 같은 옵션으로 받는다. 빈 조각은 span 이 없다). 그래서 "몇 쪽 몇 번째 조각의 몇 번째 글자"를
// 문서 전체 글의 위치로 바꿔 그 위치가 든 문장을 찾는다.
import { splitSentences, wordsOf } from './prep-text'

type TextItem = { str?: string; hasEOL?: boolean }
type PdfPage = {
  getTextContent(opts: object): Promise<{ items: TextItem[] }>
}
export type PdfDoc = {
  numPages: number
  fingerprints?: (string | null)[]
  getPage(n: number): Promise<PdfPage>
}

export type PdfSentence = { from: number; to: number; key: string }

export type PdfIndex = {
  text: string
  /** pages[쪽-1][조각 번호] = 그 조각이 문서 글에서 시작하는 위치 */
  pages: number[][]
  sentences: PdfSentence[]
  words: string[]
}

const VIEWER_TEXT_OPTIONS = { includeMarkedContent: true, disableNormalization: true }
const HANGUL = /[가-힣]/g

/** 문장 키: 줄 끝에서 나뉜 단어(regis-\ntration)를 잇고 공백을 한 칸으로 */
export function sentenceKey(s: string) {
  return s
    .replace(/([A-Za-z])-\s*\n\s*([a-z])/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 번역할 만한 문장인가: 영어 단어가 충분하고 한글 문장이 아니다 */
function isReadable(key: string) {
  if (key.length < 10 || key.length > 1000) return false
  const letters = (key.match(/\p{L}/gu) || []).length
  if (letters < key.length * 0.5) return false // 수식·표·숫자 위주
  if ((key.match(HANGUL) || []).length >= letters * 0.3) return false
  return wordsOf(key).length >= 3
}

export async function buildPdfIndex(doc: PdfDoc): Promise<PdfIndex> {
  let text = ''
  const pages: number[][] = []
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n)
    const content = await page.getTextContent(VIEWER_TEXT_OPTIONS)
    const starts: number[] = []
    for (const item of content.items) {
      if (item.str === undefined) continue // markedContent 표시 (글 조각이 아님)
      // 빈 조각은 화면에 span 을 만들지 않는다 (pdf.js TextLayer: hasText 일 때만 붙임)
      if (item.str !== '') starts.push(text.length)
      text += item.str
      if (item.hasEOL) text += '\n'
    }
    pages.push(starts)
    text += '\n\n'
  }

  // 참고문헌 뒤는 읽기 도움을 만들지 않는다 (PaperReviewer 도 본문만)
  const refs = [...text.matchAll(/\n\s*(?:\d+\s*)?(References|REFERENCES|Bibliography|참고\s*문헌)\s*\n/g)]
  const end = refs.length ? refs[refs.length - 1].index! : text.length

  const sentences: PdfSentence[] = []
  for (const s of splitSentences(text)) {
    const key = sentenceKey(s.text)
    if (s.from < end && isReadable(key)) sentences.push({ from: s.from, to: s.to, key })
  }
  const words = [...new Set(wordsOf(sentenceKey(text.slice(0, end))))]
  return { text, pages, sentences, words }
}

/** 문서 글의 위치가 든 문장 */
export function sentenceAt(index: PdfIndex, offset: number): PdfSentence | null {
  let lo = 0
  let hi = index.sentences.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const s = index.sentences[mid]
    if (offset < s.from) hi = mid - 1
    else if (offset >= s.to) lo = mid + 1
    else return s
  }
  return null
}
