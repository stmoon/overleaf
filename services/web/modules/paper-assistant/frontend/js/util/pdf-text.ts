// PDF 미리보기 글을 문장으로 나눈다 (PaperReviewer 원문 PDF 읽기와 같은 쓰임).
// pdf.js 가 화면에 깔아 두는 글 레이어(.textLayer)의 글 조각(span)은 getTextContent 의 글 조각과
// 순서가 같다(뷰어와 같은 옵션으로 받는다. 빈 조각은 span 이 없다). 그래서 "몇 쪽 몇 번째 조각의 몇 번째 글자"를
// 문서 전체 글의 위치로 바꿔 그 위치가 든 문장을 찾는다.
import { splitSentences, wordsOf } from './prep-text'

type TextItem = { str?: string; hasEOL?: boolean; fontName?: string; height?: number; transform?: number[] }
type PdfPage = {
  getTextContent(opts: object): Promise<{ items: TextItem[] }>
}
export type PdfDoc = {
  numPages: number
  fingerprints?: (string | null)[]
  getPage(n: number): Promise<PdfPage>
}

// ko: 한글 문장. 번역·문장 누르기에는 쓰지 않고 문단 번호 맞추기에만 쓴다
export type PdfSentence = { from: number; to: number; key: string; ko?: boolean }

export type PdfIndex = {
  text: string
  /** pages[쪽-1][조각 번호] = 그 조각이 문서 글에서 시작하는 위치 */
  pages: number[][]
  /** fonts[쪽-1][조각 번호] = 그 조각의 PDF 글꼴 이름 (pdf.js 가 같은 이름으로 브라우저에 올린다) */
  fonts: string[][]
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

/** 문장으로 쓸 만한가: 글자가 충분하다 (수식·표·숫자 위주는 뺀다) */
function isReadable(key: string) {
  if (key.length < 10 || key.length > 1000) return false
  const letters = (key.match(/\p{L}/gu) || []).length
  if (letters < key.length * 0.5) return false // 수식·표·숫자 위주
  return wordsOf(key).length >= 3
}

/** 한글 문장: 번역할 것이 아니다 */
function isKorean(key: string) {
  const letters = (key.match(/\p{L}/gu) || []).length
  return (key.match(HANGUL) || []).length >= letters * 0.3
}

export async function buildPdfIndex(doc: PdfDoc): Promise<PdfIndex> {
  let text = ''
  const pages: number[][] = []
  const fonts: string[][] = []
  // 줄마다 가장 많이 쓴 글꼴(이름+크기): 글꼴이나 크기가 바뀌는 줄(제목 → 본문)은 문장을 끊는다
  // (IEEE 처럼 제목과 초록이 같은 굵은 글꼴이면 크기로만 갈린다)
  const lines: { from: number; font: string }[] = []
  let line = { from: 0, fonts: new Map<string, number>() }
  const endLine = () => {
    let font = ''
    let most = 0
    for (const [f, n] of line.fonts) if (n > most) (font = f), (most = n)
    if (most) lines.push({ from: line.from, font })
    line = { from: text.length, fonts: new Map() }
  }
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n)
    const content = await page.getTextContent(VIEWER_TEXT_OPTIONS)
    const starts: number[] = []
    const pageFonts: string[] = []
    for (const item of content.items) {
      if (item.str === undefined) continue // markedContent 표시 (글 조각이 아님)
      // 빈 조각은 화면에 span 을 만들지 않는다 (pdf.js TextLayer: hasText 일 때만 붙임)
      if (item.str !== '') {
        starts.push(text.length)
        pageFonts.push(item.fontName || '')
      }
      text += item.str
      const letters = item.str.replace(/[^A-Za-z]/g, '').length
      if (letters && item.fontName) {
        const font = `${item.fontName}@${fontSize(item)}`
        line.fonts.set(font, (line.fonts.get(font) || 0) + letters)
      }
      if (item.hasEOL) {
        text += '\n'
        endLine()
      }
    }
    pages.push(starts)
    fonts.push(pageFonts)
    text += '\n\n'
    endLine()
  }
  const breaks: number[] = []
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].font !== lines[i - 1].font) breaks.push(lines[i].from)
  }

  // 참고문헌 뒤는 읽기 도움을 만들지 않는다 (PaperReviewer 도 본문만)
  const refs = [...text.matchAll(/\n\s*(?:\d+\s*)?(References|REFERENCES|Bibliography|참고\s*문헌)\s*\n/g)]
  const end = refs.length ? refs[refs.length - 1].index! : text.length

  const sentences: PdfSentence[] = []
  // PDF 글의 $ 는 수식 표시가 아니라 글자다($USER 등): 수식으로 보고 문장 나누기를 멈추면 안 된다
  for (const s of splitSentences(text, { dollarMath: false })) {
    for (const piece of cutAt(text, s.from, s.to, breaks)) {
      const key = sentenceKey(text.slice(piece.from, piece.to))
      if (piece.from < end && isReadable(key)) {
        sentences.push(isKorean(key) ? { ...piece, key, ko: true } : { ...piece, key })
      }
    }
  }
  const words = [...new Set(wordsOf(sentenceKey(text.slice(0, end))))]
  return { text, pages, fonts, sentences, words }
}

/** 글 조각의 글자 크기 (반 포인트 단위로 반올림: 같은 줄 안의 작은 흔들림은 같게) */
function fontSize(item: TextItem) {
  const t = item.transform
  const size = t ? Math.hypot(t[2], t[3]) : item.height || 0
  return Math.round(size * 2) / 2
}

/** [from, to) 를 끊는 위치(breaks)에서 나누고 앞뒤 공백을 뺀다 */
function cutAt(text: string, from: number, to: number, breaks: number[]) {
  const out: { from: number; to: number }[] = []
  let start = from
  const push = (a: number, b: number) => {
    while (a < b && /\s/.test(text[a])) a++
    while (b > a && /\s/.test(text[b - 1])) b--
    if (b > a) out.push({ from: a, to: b })
  }
  for (const b of breaks) {
    if (b > start && b < to) {
      push(start, b)
      start = b
    }
  }
  push(start, to)
  return out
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
    else return s.ko ? null : s
  }
  return null
}
