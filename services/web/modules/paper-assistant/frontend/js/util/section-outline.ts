// 장절 구조 보기: 장절 제목을 누르면 그 장절의 문단마다 한 줄 한국어 개조식 요약을 보여 준다.
//  - 하위 절 제목은 원고에서 그대로 가져와 사이사이에 넣는다 (글의 구조가 보이게)
//  - 요약은 AI(Claude)에 한 번 묻고, 문단 글이 같으면 다시 묻지 않는다 (브라우저에 저장)
import { Text } from '@codemirror/state'
import { aiApi } from './api'
import { normalizeSentence, SourceParagraph } from './prep-text'
import { sourceParagraphs } from './source-index'
import { numberInOpenFile } from './paper-numbering'

export const SECTION_EVENT = 'paper:section-outline'
export type SectionEventDetail = { pos: number } // 제목 줄의 원고 위치

const LEVELS: Record<string, number> = {
  part: 0,
  chapter: 1,
  section: 2,
  subsection: 3,
  subsubsection: 4,
  paragraph: 5,
}
const LATEX_HEAD = /^\s*\\(part|chapter|section|subsection|subsubsection|paragraph)\*?\s*(?:\[[^\]]*\])?\s*\{(.*)\}/
const MD_HEAD = /^(#{1,6})\s+(.+?)\s*#*\s*$/
// 장절을 끝내는 줄
const STOP = /^\s*\\(appendix\b|bibliography\{|printbibliography|begin\{thebibliography\}|end\{document\})/

export type Heading = { from: number; to: number; level: number; title: string }

function cleanTitle(t: string) {
  return t
    .replace(/\\label\{[^}]*\}/g, '')
    .replace(/\\[A-Za-z]+\*?\s*/g, '')
    .replace(/[{}]/g, '')
    .replace(/~/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 줄 하나가 장절 제목이면 그 제목 */
export function headingOfLine(text: string, from: number, markdown: boolean): Heading | null {
  const m = text.match(LATEX_HEAD)
  if (m) {
    // 제목 중괄호가 줄 안에서 닫히는 곳까지
    let depth = 0
    let end = -1
    const open = text.indexOf('{', text.indexOf(m[1]))
    for (let i = open; i < text.length; i++) {
      if (text[i] === '{') depth++
      else if (text[i] === '}' && --depth === 0) {
        end = i
        break
      }
    }
    const title = cleanTitle(text.slice(open + 1, end < 0 ? text.length : end))
    return title ? { from, to: from + text.length, level: LEVELS[m[1]], title } : null
  }
  if (markdown) {
    const h = text.match(MD_HEAD)
    if (h) return { from, to: from + text.length, level: h[1].length + 1, title: cleanTitle(h[2]) }
  }
  return null
}

function isMarkdown(doc: Text) {
  return !/\\begin\{document\}|\\documentclass/.test(doc.sliceString(0, Math.min(doc.length, 20000)))
}

/** 문서의 모든 장절 제목 (주석·verbatim 은 무시) */
export function headingsOf(doc: Text): Heading[] {
  const md = isMarkdown(doc)
  const out: Heading[] = []
  let inFence = false
  for (let n = 1; n <= doc.lines; n++) {
    const line = doc.line(n)
    if (md && /^\s*(```|~~~)/.test(line.text)) inFence = !inFence
    if (inFence || /^\s*%/.test(line.text)) continue
    const h = headingOfLine(line.text, line.from, md)
    if (h) out.push(h)
  }
  return out
}

/** pos 가 장절 제목 줄 위면 그 제목 */
export function headingAt(doc: Text, pos: number): Heading | null {
  const line = doc.lineAt(pos)
  if (/^\s*%/.test(line.text)) return null
  return headingOfLine(line.text, line.from, isMarkdown(doc))
}

export type OutlineItem =
  | { kind: 'heading'; level: number; title: string; from: number }
  | { kind: 'para'; from: number; to: number; text: string; n: number } // n: 문단 번호 (P1, P2, …)

/** 제목 아래(같거나 높은 단계 제목 전까지)의 하위 제목과 문단 */
export function sectionOutline(doc: Text, head: Heading) {
  const all = headingsOf(doc)
  const next = all.find(h => h.from > head.from && h.level <= head.level)
  let end = next ? next.from : doc.length
  // \appendix, 참고문헌, \end{document} 에서도 끝난다
  for (let n = doc.lineAt(head.to).number + 1; n <= doc.lines; n++) {
    const line = doc.line(n)
    if (line.from >= end) break
    if (STOP.test(line.text)) {
      end = line.from
      break
    }
  }
  const items: OutlineItem[] = []
  const subs = all.filter(h => h.from > head.from && h.from < end)
  const all2 = sourceParagraphs(doc)
  const paras = all2.filter(
    (p: SourceParagraph) => p.from > head.to && p.from < end && p.sentences.length
  )
  let i = 0
  for (const p of paras) {
    while (i < subs.length && subs[i].from < p.from) {
      const s = subs[i++]
      items.push({ kind: 'heading', level: s.level, title: s.title, from: s.from })
    }
    items.push({
      kind: 'para',
      from: p.from,
      to: p.to,
      n: numberInOpenFile(all2.indexOf(p)),
      text: normalizeSentence(p.sentences.map(s => s.key).join(' ')),
    })
  }
  while (i < subs.length) {
    const s = subs[i++]
    items.push({ kind: 'heading', level: s.level, title: s.title, from: s.from })
  }
  return items
}

// ---- 요약 (AI) ----

// 요약 방식이 바뀌면 이름을 바꿔 예전 요약을 쓰지 않는다
const STORE_KEY = 'paper-outline-cache-v2'
const MAX_STORED = 400
const memory = new Map<string, string>()

function hash(s: string) {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0
  return (h >>> 0).toString(36) + s.length.toString(36)
}

function loadStore(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) || '{}')
  } catch {
    return {}
  }
}

function saveStore(add: Record<string, string>) {
  try {
    const all = { ...loadStore(), ...add }
    const keys = Object.keys(all)
    for (const k of keys.slice(0, Math.max(0, keys.length - MAX_STORED))) delete all[k]
    localStorage.setItem(STORE_KEY, JSON.stringify(all))
  } catch {
    // 저장이 안 돼도 이번 화면에서는 쓴다
  }
}

export function cachedSummary(text: string): string | undefined {
  const k = hash(text)
  return memory.get(k) ?? loadStore()[k]
}

/** 문단들을 한 줄씩 요약 (이미 한 문단은 묻지 않는다). 순서대로 돌려준다 */
export async function summarizeParagraphs(title: string, texts: string[]): Promise<string[]> {
  const out = texts.map(t => cachedSummary(t))
  const need = texts.map((t, i) => (out[i] === undefined ? i : -1)).filter(i => i >= 0)
  if (need.length) {
    const list = need.map((i, n) => `[${n + 1}] ${texts[i].slice(0, 3000)}`).join('\n\n')
    const prompt =
      `다음은 논문의 "${title}" 장절에 들어 있는 문단 ${need.length}개다 (LaTeX 원문).\n` +
      '글의 구조를 한눈에 보려고 한다. 각 문단이 글에서 맡은 역할을 아주 짧게 적어라. 내용을 요약하지 않는다.\n' +
      '- 역할 이름 위주로 20자 이내. 예: "연구 배경", "기존 방식의 문제", "해결 방안", "제안 방법 개요", ' +
      '"문제 정의", "가정", "기호 정의", "제약 조건", "실험 설정", "결과 비교", "한계", "향후 과제", "기여 요약"\n' +
      '- 무엇에 대한 것인지 꼭 필요하면 " — " 뒤에 두세 단어만 붙인다. 예: "가정 — 질점 모델", "기존 방식의 문제 — 거리장 재계산"\n' +
      '- 수식·인용 번호·LaTeX 명령·괄호는 쓰지 않는다\n' +
      `- 출력은 JSON 문자열 배열 하나만 (길이 ${need.length}, 문단 순서대로). 다른 글은 쓰지 않는다\n\n` +
      list
    const result = await aiApi.chat({ provider: 'anthropic', messages: [{ role: 'user', content: prompt }] })
    const parsed = parseList(result.text, need.length)
    const store: Record<string, string> = {}
    need.forEach((i, n) => {
      const s = parsed[n]
      if (!s) return
      out[i] = s
      const k = hash(texts[i])
      memory.set(k, s)
      store[k] = s
    })
    saveStore(store)
  }
  return out.map(s => s ?? '')
}

function parseList(text: string, n: number): string[] {
  const m = text.match(/\[[\s\S]*\]/)
  if (m) {
    try {
      const arr = JSON.parse(m[0])
      if (Array.isArray(arr)) return arr.map(x => String(x).trim())
    } catch {
      // 아래로
    }
  }
  // JSON 이 아니면 줄마다 (- 1. [1] 같은 머리 떼기)
  return text
    .split('\n')
    .map(l => l.replace(/^\s*(?:[-*•]|\[\d+\]|\d+[.)])\s*/, '').trim())
    .filter(Boolean)
    .slice(0, n)
}

/** PDF 에서 누른 글이 원고의 어떤 장절 제목인지 ("1 Introduction", "II. RELATED WORK", "A. Terrain …") */
export function headingForPdfText(doc: Text, pdfText: string): Heading | null {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/^\s*(?:[ivxlc]+|\d+(?:\.\d+)*|[a-z])[.)]?\s+/i, '')
      .replace(/[^a-z0-9가-힣]+/g, ' ')
      .trim()
  const t = norm(pdfText)
  if (!t) return null
  for (const h of headingsOf(doc)) {
    const n = norm(h.title)
    if (n && (t === n || (n.length >= 8 && t.startsWith(n) && t.length - n.length < 4))) return h
  }
  return null
}
