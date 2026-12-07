// 단어 뜻 미리 준비(PaperReviewer prep)에 보낼 단어·문장을 원고에서 뽑는다.
// Ctrl+마우스 때도 같은 함수로 문장을 찾아야 미리 만든 "문장별 어려운 단어"와 맞는다.
//  - 문단 = 빈 줄로 나뉜 줄 묶음
//  - 문장 = 문단 안에서 . ? ! 뒤 (약어·수식 안은 나누지 않음), 공백은 한 칸으로 모은 글이 키

export const LETTER = /[A-Za-z]/ // PaperReviewer web/js/hover.js 와 같은 단어 규칙
const WORD_RE = /[A-Za-z]{2,}/g

const ABBREVIATIONS = new Set([
  'e.g',
  'i.e',
  'al',
  'etc',
  'vs',
  'fig',
  'figs',
  'eq',
  'eqs',
  'sec',
  'secs',
  'cf',
  'approx',
  'resp',
  'ref',
  'refs',
  'no',
  'dr',
  'mr',
  'ms',
  'prof',
])

export function normalizeSentence(s: string) {
  return s.replace(/\s+/g, ' ').trim()
}

export type Span = { from: number; to: number; text: string }

/** 문단 글을 문장으로 나눈다. from/to 는 문단 글 안의 위치 */
export function splitSentences(text: string): Span[] {
  const out: Span[] = []
  let start = 0
  const re = /[.?!]+["')\]]*(?=\s|$)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    const end = m.index + m[0].length
    // 수식 안($ 개수가 홀수)이면 나누지 않는다
    const dollars = (text.slice(start, m.index).match(/(?<!\\)\$/g) || []).length
    if (dollars % 2 === 1) continue
    // 약어 뒤(e.g. / et al. / Fig.)는 나누지 않는다
    const before = text.slice(start, m.index).match(/([A-Za-z.]+)$/)
    if (m[0].startsWith('.') && before) {
      const token = before[1].toLowerCase().replace(/\.$/, '')
      if (ABBREVIATIONS.has(token) || /^[a-z]$/i.test(token)) continue
    }
    // 다음 글자가 소문자면 문장이 이어지는 것으로 본다
    const next = text.slice(end).match(/^\s*(\S)/)
    if (next && /[a-z]/.test(next[1])) continue
    push(start, end)
    start = end
  }
  push(start, text.length)
  return out

  function push(from: number, to: number) {
    const raw = text.slice(from, to)
    const lead = raw.length - raw.trimStart().length
    const t = raw.trim()
    if (t) out.push({ from: from + lead, to: from + lead + t.length, text: t })
  }
}

/** 수식·명령·인용·주소를 빼고 영어 단어(2자 이상, 소문자)만 */
export function wordsOf(text: string): string[] {
  const plain = text
    .replace(/\$\$[\s\S]*?\$\$/g, ' ')
    .replace(/\$[^$]*\$/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\\[A-Za-z@]+\*?/g, ' ')
    .replace(/@[\w:.-]+/g, ' ')
    .replace(/\{#[^}]*\}/g, ' ')
  return (plain.match(WORD_RE) || []).map(w => w.toLowerCase())
}

function isProse(block: string) {
  const first = block.trimStart()
  if (/^(#|\||\\|<|```|~~~|---|\.\.\.|!\[|\$\$|%)/.test(first)) return false
  return (first.match(WORD_RE) || []).length >= 4
}

/** 앞부분 YAML(--- ... ---)이 끝나는 줄 번호(0부터). 없으면 0 */
export function frontMatterEnd(lines: string[]) {
  if (lines[0]?.trim() !== '---') return 0
  for (let i = 1; i < lines.length; i++) {
    if (/^(---|\.\.\.)\s*$/.test(lines[i])) return i + 1
  }
  return 0
}

/** 제목과 초록: 분야에 맞는 뜻을 받으려고 함께 보낸다 */
export function contextOf(doc: string) {
  const parts: string[] = []
  const title =
    doc.match(/^title:\s*"?(.+?)"?\s*$/m)?.[1] ||
    doc.match(/\\title(?:\[[^\]]*\])?\{([^}]*)\}/)?.[1]
  if (title) parts.push(`Title: ${title}`)
  const yamlAbstract = doc.match(/^abstract:\s*[|>]?-?\s*\n((?:[ \t]+.*\n?|\s*\n)+)/m)?.[1]
  const latexAbstract = doc.match(/\\begin\{abstract\}([\s\S]*?)\\end\{abstract\}/)?.[1]
  const abstract = normalizeSentence(yamlAbstract || latexAbstract || '')
  if (abstract) parts.push(`Abstract: ${abstract}`)
  return parts.join('\n').slice(0, 4000)
}

export type Extracted = { context: string; words: string[]; sentences: string[] }

export function extract(doc: string): Extracted {
  const lines = doc.split('\n')
  const words = new Set<string>()
  const sentences = new Set<string>()
  const fmEnd = frontMatterEnd(lines)
  for (const w of wordsOf(lines.slice(0, fmEnd).join('\n'))) words.add(w)

  let block: string[] = []
  let inFence = false
  let inComment = false
  const flush = () => {
    const text = block.join('\n')
    block = []
    for (const w of wordsOf(text)) words.add(w)
    if (!isProse(text)) return
    for (const s of splitSentences(text)) {
      const key = normalizeSentence(s.text)
      if (key.length >= 10 && wordsOf(key).length >= 2) sentences.add(key)
    }
  }
  for (let i = fmEnd; i < lines.length; i++) {
    const line = lines[i]
    if (/^\s*(```|~~~)/.test(line)) {
      flush()
      inFence = !inFence
      continue
    }
    if (inFence) continue
    if (inComment || /^\s*<!--/.test(line)) {
      flush()
      inComment = !line.includes('-->')
      continue
    }
    if (!line.trim()) flush()
    else block.push(line)
  }
  flush()
  return { context: contextOf(doc), words: [...words], sentences: [...sentences] }
}
