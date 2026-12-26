// 단어 뜻 미리 준비(PaperReviewer prep)에 보낼 단어·문장을 원고에서 뽑는다.
// Ctrl+마우스 때도 같은 함수로 문장을 찾아야 미리 만든 "문장별 어려운 단어"와 맞는다.
//  - 문단 = 빈 줄로 나뉜 줄 묶음
//  - 문장 = 문단 안에서 . ? ! 뒤 (약어·수식 안은 나누지 않음), 공백은 한 칸으로 모은 글이 키

export const LETTER = /[A-Za-z]/ // PaperReviewer web/js/hover.js 와 같은 단어 규칙
// 영어 단어(2자 이상)와 한글 어절: 한글 원고도 문단·문장을 같은 규칙으로 맞춘다
const WORD_RE = /[A-Za-z]{2,}|[\uAC00-\uD7A3]+/g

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

// 뒤에 번호(I, A, B …)가 오는 말
const NUMBERED =
  /^(tables?|figs?|figures?|sections?|secs?|appendix|appendices|algorithms?|eqs?|equations?|theorems?|lemmas?|cases?|parts?|chapters?|stages?|phases?|steps?|types?|class|classes|levels?|groups?|scenarios?|modes?|problems?|assumptions?|definitions?)$/i

export function normalizeSentence(s: string) {
  return s.replace(/\s+/g, ' ').trim()
}

export type Span = { from: number; to: number; text: string }

/** 문단 글을 문장으로 나눈다. from/to 는 문단 글 안의 위치 */
export function splitSentences(text: string, opts: { dollarMath?: boolean } = {}): Span[] {
  const dollarMath = opts.dollarMath !== false
  const out: Span[] = []
  let start = 0
  const re = /[.?!]+["')\]]*(?=\s|$)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    const end = m.index + m[0].length
    // 수식 안($ 개수가 홀수)이면 나누지 않는다
    const dollars = (text.slice(start, m.index).match(/(?<!\\)\$/g) || []).length
    if (dollarMath && dollars % 2 === 1) continue
    // 약어 뒤(e.g. / et al. / Fig.)는 나누지 않는다
    const before = text.slice(start, m.index).match(/([A-Za-z.]+)$/)
    if (m[0].startsWith('.') && before) {
      const token = before[1].toLowerCase().replace(/\.$/, '')
      if (ABBREVIATIONS.has(token)) continue
      // 한 글자는 이름 첫 글자(J. Smith)로 보아 나누지 않는다.
      // 다만 "Table I." "Fig. A." "Section B." 처럼 번호로 쓰인 글자 뒤는 문장 끝이다
      if (/^[a-z]$/i.test(token)) {
        const prev = text.slice(start, m.index - before[1].length).match(/([A-Za-z]+)[\s~]*$/)
        if (!(prev && NUMBERED.test(prev[1]))) continue
      }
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
  if (/^(#|\||<|```|~~~|---|\.\.\.|!\[|\$\$|%)/.test(first)) return false
  if (/&/.test(block) && /\\\\\s*$/m.test(block)) return false // LaTeX 표 줄
  // LaTeX 명령으로 시작해도(\textbf{...} We ...) 명령을 뺀 글이 문장이면 본문
  return wordsOf(block).length >= 3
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

export type SourceSentence = { from: number; to: number; key: string }
export type SourceParagraph = { from: number; to: number; sentences: SourceSentence[] }

/** 문단 안에 놓이는 수식 블록의 첫 줄 */
const DISPLAY_MATH =
  /^\s*(\\begin\{((?:equation|align|alignat|gather|multline|eqnarray|flalign|displaymath|dmath|IEEEeqnarray)\*?)\}|\\\[|\$\$)/

/**
 * 원고의 본문 문단과 문장 (문서 안 위치 포함). 준비(extract)·Ctrl+마우스·문단 해석 패널·PDF 문장 찾기가
 * 모두 이 규칙을 쓴다 → 같은 문장이 같은 키를 갖는다.
 */
export function paragraphsOf(doc: string): SourceParagraph[] {
  const lines = doc.split('\n')
  const starts: number[] = []
  let pos = 0
  for (const line of lines) {
    starts.push(pos)
    pos += line.length + 1
  }
  const out: SourceParagraph[] = []
  let first = -1
  let last = -1
  let skip = 0 // 문단 첫 줄에서 건너뛸 글자 수 (\item 같은 앞머리)
  let inFence = false
  let inComment = false
  let floatEnd: RegExp | null = null // 그림·표 안: 끝날 때까지 문장으로 보지 않는다
  // LaTeX 문단은 빈 줄로만 끝난다. 문단 안의 수식 블록·주석 줄은 문단을 끊지 않고
  // 문장을 고르는 구간만 나눈다 (구간 = [첫 줄, 끝 줄, 첫 줄에서 건너뛸 글자 수])
  let segs: [number, number, number][] = []
  const cut = () => {
    if (first >= 0) segs.push([first, last, skip])
    first = -1
    skip = 0
  }
  const flush = () => {
    cut()
    if (!segs.length) return
    const from = starts[segs[0][0]] + segs[0][2]
    const tail = segs[segs.length - 1][1]
    const to = starts[tail] + lines[tail].length
    const sentences: SourceSentence[] = []
    for (const [a, b, sk] of segs) {
      const segFrom = starts[a] + sk
      const text = doc.slice(segFrom, starts[b] + lines[b].length)
      if (!isProse(text)) continue
      for (const s of splitSentences(text)) {
        const key = normalizeSentence(s.text)
        if (key.length >= 10 && wordsOf(key).length >= 2) {
          sentences.push({ from: segFrom + s.from, to: segFrom + s.to, key })
        }
      }
    }
    segs = []
    if (sentences.length) out.push({ from, to, sentences })
  }
  // LaTeX 는 \begin{document} 와 \end{document} 사이만 본문이다 (앞부분 설정은 문장이 아니다)
  let start = frontMatterEnd(lines)
  let end = lines.length
  const begin = lines.findIndex(l => /^\s*\\begin\{document\}/.test(l))
  if (begin >= 0) {
    start = begin + 1
    const stop = lines.findIndex((l, i) => i > begin && /^\s*\\end\{document\}/.test(l))
    if (stop >= 0) end = stop
  }
  for (let i = start; i < end; i++) {
    const line = lines[i]
    if (/^\s*(```|~~~)/.test(line)) {
      flush()
      inFence = !inFence
      continue
    }
    if (inFence) continue
    if (floatEnd) {
      if (floatEnd.test(line)) floatEnd = null
      continue
    }
    const float = line.match(/^\s*\\begin\{(figure\*?|table\*?|sidewaysfigure|sidewaystable|wrapfigure|wraptable|tabular\*?|tabularx|tikzpicture|algorithm\*?|algorithmic|algorithm2e|lstlisting|verbatim\*?|minted)\}/)
    if (float) {
      flush()
      const name = float[1].replace('*', '\\*')
      const endRe = new RegExp(`\\\\end\\{${name}\\}`)
      if (!endRe.test(line.slice(float[0].length))) floatEnd = endRe
      continue
    }
    // \paperfigure{그림.pdf}{캡션}{..} 같은 그림 명령은 그림이다 (중괄호가 닫힐 때까지 건너뛴다)
    if (/^\s*\\[A-Za-z@]+\*?\s*(\[[^\]]*\]\s*)?\{[\w./-]+\.(pdf|png|jpe?g|eps|svg)\}/i.test(line)) {
      flush()
      let depth = 0
      for (let j = i; j < end; j++) {
        for (const ch of lines[j].replace(/\\[{}]/g, '')) depth += ch === '{' ? 1 : ch === '}' ? -1 : 0
        i = j
        if (depth <= 0) break
      }
      continue
    }
    // \item 뒤의 글은 그 항목의 문단이다 (목록 안 문장도 해석·번역한다)
    const item = line.match(/^\s*\\item\b(\[[^\]]*\])?\s*/)
    if (item) {
      flush()
      if (line.slice(item[0].length).trim()) {
        first = i
        last = i
        skip = item[0].length
      }
      continue
    }
    if (inComment || /^\s*<!--/.test(line)) {
      flush()
      inComment = !line.includes('-->')
      continue
    }
    // 문단 안의 수식 블록(빈 줄 없이 이어진 equation·align·\[ \] 따위)은 문단을 끊지 않는다
    const disp = DISPLAY_MATH.exec(line)
    if (disp) {
      cut()
      const env = disp[2]
      const endRe = env
        ? new RegExp(`\\\\end\\{${env.replace('*', '\\*')}\\}`)
        : disp[1].startsWith('$$')
          ? /\$\$/
          : /\\\]/
      const rest = line.slice(disp.index + disp[0].length)
      if (!endRe.test(rest)) {
        while (i + 1 < end && !endRe.test(lines[i + 1])) i++
        i++
      }
      continue
    }
    // 주석 줄·\label 줄도 LaTeX 에서는 문단을 끊지 않는다
    if (/^\s*%/.test(line) || /^\s*\\label\b/.test(line)) {
      cut()
      continue
    }
    // LaTeX 주석 줄과 \begin / \end / \section 같은 명령 줄은 문단을 끊는다
    if (/^\s*%/.test(line) || /^\s*\\(begin|end|section|subsection|subsubsection|paragraph|chapter|label|caption|maketitle|title|author|appendix|setlength|addtolength|setcounter|renewcommand|newcommand|Needspace|needspace|vspace|interlinepenalty|clearpage|newpage)\b/.test(line)) {
      flush()
      continue
    }
    if (!line.trim()) flush()
    else {
      if (first < 0) first = i
      last = i
    }
  }
  flush()
  return out
}

/**
 * 즉석 번역의 문맥: 문장(key)이 든 문단 전체와 바로 앞 문단의 끝 두 문장 (못 찾으면 '')
 */
export function paragraphContext(paragraphs: SourceParagraph[], key: string): string {
  const i = paragraphs.findIndex(p => p.sentences.some(s => s.key === key))
  if (i < 0) return ''
  const before = i > 0 ? paragraphs[i - 1].sentences.slice(-2).map(s => s.key) : []
  const here = paragraphs[i].sentences.map(s => s.key)
  return [...before, ...(before.length ? [''] : []), ...here].join('\n')
}

/** 위치가 든 문단 (없으면 null) */
export function paragraphAt(paragraphs: SourceParagraph[], pos: number) {
  return paragraphs.find(p => pos >= p.from && pos <= p.to) || null
}

// paragraphs: 원고 순서의 문단별 문장 키 (번역할 때 앞뒤 문장을 문맥으로 함께 보낸다)
export type Extracted = {
  context: string
  words: string[]
  sentences: string[]
  paragraphs: string[][]
}

export function extract(doc: string): Extracted {
  const lines = doc.split('\n')
  const words = new Set<string>()
  const fmEnd = frontMatterEnd(lines)
  // 단어: 코드 블록·주석을 뺀 모든 글 (앞부분 YAML 의 제목·초록 포함)
  let inFence = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (i >= fmEnd && /^\s*(```|~~~)/.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence || /^\s*(%|<!--)/.test(line)) continue
    for (const w of wordsOf(line)) words.add(w)
  }
  const sentences = new Set<string>()
  const paragraphs: string[][] = []
  for (const p of paragraphsOf(doc)) {
    paragraphs.push(p.sentences.map(s => s.key))
    for (const s of p.sentences) sentences.add(s.key)
  }
  return { context: contextOf(doc), words: [...words], sentences: [...sentences], paragraphs }
}
