// 원고의 장절 번호(3.2)·문단 번호(P1, P2…)를 서버에서 계산한다 (MCP 의 get_outline·read_paragraph 가 쓴다).
//  - 문단 나누기는 편집기(frontend/js/util/prep-text.ts paragraphsOf)와 똑같다: 편집기 왼쪽의 P 번호와 맞는다.
//    두 구현이 어긋나지 않는지 test/unit/src/PaperOutline.test.mjs 가 같은 글로 비교한다.
//  - P 번호는 논문 전체에서 이어 센다: 루트 문서에서 \input·\include 를 따라가며 컴파일 순서대로 (편집기·PDF 의 P 와 같다).
//    파일 안 순서는 fileP. 절 번호도 같은 순서로 이어 센다.

// ---- 문장·문단 (prep-text.ts 와 같은 규칙) ----

// 영어 단어(2자 이상)와 한글 어절: 한글 원고도 문단·문장을 같은 규칙으로 맞춘다
const WORD_RE = /[A-Za-z]{2,}|[\uAC00-\uD7A3]+/g

const ABBREVIATIONS = new Set([
  'e.g', 'i.e', 'al', 'etc', 'vs', 'fig', 'figs', 'eq', 'eqs', 'sec', 'secs', 'cf', 'approx', 'resp', 'ref',
  'refs', 'no', 'dr', 'mr', 'ms', 'prof',
])

const NUMBERED =
  /^(tables?|figs?|figures?|sections?|secs?|appendix|appendices|algorithms?|eqs?|equations?|theorems?|lemmas?|cases?|parts?|chapters?|stages?|phases?|steps?|types?|class|classes|levels?|groups?|scenarios?|modes?|problems?|assumptions?|definitions?)$/i

export function normalizeSentence(s) {
  return s.replace(/\s+/g, ' ').trim()
}

export function splitSentences(text) {
  const out = []
  let start = 0
  const re = /[.?!]+["')\]]*(?=\s|$)/g
  let m
  const push = (from, to) => {
    const raw = text.slice(from, to)
    const lead = raw.length - raw.trimStart().length
    const t = raw.trim()
    if (t) out.push({ from: from + lead, to: from + lead + t.length, text: t })
  }
  while ((m = re.exec(text))) {
    const end = m.index + m[0].length
    const dollars = (text.slice(start, m.index).match(/(?<!\\)\$/g) || []).length
    if (dollars % 2 === 1) continue
    const before = text.slice(start, m.index).match(/([A-Za-z.]+)$/)
    if (m[0].startsWith('.') && before) {
      const token = before[1].toLowerCase().replace(/\.$/, '')
      if (ABBREVIATIONS.has(token)) continue
      if (/^[a-z]$/i.test(token)) {
        const prev = text.slice(start, m.index - before[1].length).match(/([A-Za-z]+)[\s~]*$/)
        if (!(prev && NUMBERED.test(prev[1]))) continue
      }
    }
    const next = text.slice(end).match(/^\s*(\S)/)
    if (next && /[a-z]/.test(next[1])) continue
    push(start, end)
    start = end
  }
  push(start, text.length)
  return out
}

export function wordsOf(text) {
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

function isProse(block) {
  const first = block.trimStart()
  if (/^(#|\||<|```|~~~|---|\.\.\.|!\[|\$\$|%)/.test(first)) return false
  if (/&/.test(block) && /\\\\\s*$/m.test(block)) return false
  return wordsOf(block).length >= 3
}

function frontMatterEnd(lines) {
  if (lines[0]?.trim() !== '---') return 0
  for (let i = 1; i < lines.length; i++) {
    if (/^(---|\.\.\.)\s*$/.test(lines[i])) return i + 1
  }
  return 0
}

/** 문단 안에 놓이는 수식 블록의 첫 줄 */
const DISPLAY_MATH =
  /^\s*(\\begin\{((?:equation|align|alignat|gather|multline|eqnarray|flalign|displaymath|dmath|IEEEeqnarray)\*?)\}|\\\[|\$\$)/

/** 본문 문단과 문장 (글 안 위치 포함) — prep-text.ts paragraphsOf 와 같다 */
export function paragraphsOf(doc) {
  const lines = doc.split('\n')
  const starts = []
  let pos = 0
  for (const line of lines) {
    starts.push(pos)
    pos += line.length + 1
  }
  const out = []
  let first = -1
  let last = -1
  let skip = 0
  let inFence = false
  let inComment = false
  let floatEnd = null // 그림·표 안: 끝날 때까지 문장으로 보지 않는다
  // LaTeX 문단은 빈 줄로만 끝난다. 문단 안의 수식 블록·주석 줄은 문단을 끊지 않고
  // 문장을 고르는 구간만 나눈다 (구간 = [첫 줄, 끝 줄, 첫 줄에서 건너뛸 글자 수])
  let segs = []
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
    const sentences = []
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
    const float = line.match(
      /^\s*\\begin\{(figure\*?|table\*?|sidewaysfigure|sidewaystable|wrapfigure|wraptable|tabular\*?|tabularx|tikzpicture|algorithm\*?|algorithmic|algorithm2e|lstlisting|verbatim\*?|minted)\}/
    )
    if (float) {
      flush()
      const name = float[1].replace('*', '\\*')
      const endRe = new RegExp(`\\\\end\\{${name}\\}`)
      if (!endRe.test(line.slice(float[0].length))) floatEnd = endRe
      continue
    }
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
    if (
      /^\s*%/.test(line) ||
      /^\s*\\(begin|end|section|subsection|subsubsection|paragraph|chapter|label|caption|maketitle|title|author|appendix|setlength|addtolength|setcounter|renewcommand|newcommand|Needspace|needspace|vspace|interlinepenalty|clearpage|newpage)\b/.test(
        line
      )
    ) {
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

// ---- 장절 제목 (section-outline.ts headingOfLine 과 같은 규칙, 번호는 여기서 매긴다) ----

const LEVELS = { part: 0, chapter: 1, section: 2, subsection: 3, subsubsection: 4, paragraph: 5 }
const LATEX_HEAD = /^\s*\\(part|chapter|section|subsection|subsubsection|paragraph)(\*?)\s*(?:\[[^\]]*\])?\s*\{(.*)\}/
const MD_HEAD = /^(#{1,6})\s+(.+?)\s*#*\s*$/

function cleanTitle(t) {
  return t
    .replace(/\\label\{[^}]*\}/g, '')
    .replace(/\\[A-Za-z]+\*?\s*/g, '')
    .replace(/[{}]/g, '')
    .replace(/~/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function headingOfLine(text, markdown) {
  const m = text.match(LATEX_HEAD)
  if (m) {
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
    return title ? { level: LEVELS[m[1]], title, starred: m[2] === '*' } : null
  }
  if (markdown) {
    const h = text.match(MD_HEAD)
    if (h) return { level: h[1].length + 1, title: cleanTitle(h[2]), starred: false }
  }
  return null
}

export function isMarkdownText(text) {
  return !/\\begin\{document\}|\\documentclass/.test(text.slice(0, 20000))
}

// \input{x} \include{x} \subfile{x} (주석 줄 제외)
const INPUT_RE = /\\(input|include|subfile)\s*\{([^}]+)\}/g

/** 줄 번호(1부터) → 그 줄 시작 위치 표 */
function lineStarts(text) {
  const starts = [0]
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1)
  return starts
}

function lineOf(starts, pos) {
  let lo = 0
  let hi = starts.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (starts[mid] <= pos) lo = mid
    else hi = mid - 1
  }
  return lo + 1
}

/** \input 이름 → 프로젝트 안 경로 ("/sections/intro.tex") */
export function resolveInput(name, fromPath, docs) {
  const clean = name.trim().replace(/^\.\//, '')
  const dir = fromPath.slice(0, fromPath.lastIndexOf('/') + 1)
  const tries = []
  for (const base of [`/${clean}`, `${dir}${clean}`]) {
    tries.push(base, `${base}.tex`)
  }
  return tries.find(p => docs[p] != null) ?? null
}

/**
 * 프로젝트 전체 개요.
 * @param docs {"/main.tex": "글", ...}
 * @param rootPath 루트 문서 경로 ("/main.tex")
 * @returns {{ files: string[], sections: Section[], paragraphs: Para[] }}
 *   Section = { number: "3.2"|null, level, title, file, line, endFile, endLine }
 *   Para    = { file, p (논문 전체 번호, 편집기·PDF 의 P 와 같다), fileP (파일 안 순서), section: "3.2"|null, sectionTitle, local (절 안 번호),
 *               startLine, endLine, from, to, text, sentences }
 */
export function buildOutline(docs, rootPath) {
  const files = []
  const sections = []
  const paragraphs = []
  const counters = [0, 0, 0, 0, 0, 0]
  let appendix = false
  let usesChapters = false
  let current = null // 지금 절
  let localCount = 0
  const seen = new Set()

  const allText = Object.values(docs).join('\n')
  usesChapters = /^\s*\\chapter\*?\s*[[{]/m.test(allText)

  const numberFor = level => {
    // 문서 맨 위 단계: chapter 가 있으면 chapter, 없으면 section (markdown 은 ## 부터 번호; # 은 제목)
    const top = usesChapters ? 1 : 2
    if (level < top || level > 4) return null
    counters[level]++
    for (let l = level + 1; l < counters.length; l++) counters[l] = 0
    const parts = []
    for (let l = top; l <= level; l++) {
      const n = counters[l]
      parts.push(l === top && appendix ? String.fromCharCode(64 + n) : String(n))
    }
    return parts.join('.')
  }

  const visit = (path, depth) => {
    if (depth > 10 || seen.has(path)) return
    seen.add(path)
    const text = docs[path]
    if (text == null) return
    files.push(path)
    const md = !/\.tex$/i.test(path) && isMarkdownText(text)
    const starts = lineStarts(text)
    const lines = text.split('\n')
    const paras = paragraphsOf(text)
    // 사건: 제목·\appendix·\input (줄 순서) 과 문단 (시작 줄)
    const events = []
    let inFence = false
    lines.forEach((line, i) => {
      if (md && /^\s*(```|~~~)/.test(line)) inFence = !inFence
      if (inFence || /^\s*%/.test(line)) return
      const code = line.replace(/(?<!\\)%.*$/, '')
      if (/^\s*\\appendix\b/.test(code)) events.push({ kind: 'appendix', line: i + 1, order: 0 })
      const h = headingOfLine(code, md)
      if (h) events.push({ kind: 'heading', line: i + 1, order: 0, h })
      for (const m of code.matchAll(INPUT_RE)) {
        const target = resolveInput(m[2], path, docs)
        if (target) events.push({ kind: 'input', line: i + 1, order: 2, target })
      }
    })
    paras.forEach((p, k) => events.push({ kind: 'para', line: lineOf(starts, p.from), order: 1, p, n: k + 1 }))
    events.sort((a, b) => a.line - b.line || a.order - b.order)
    for (const ev of events) {
      if (ev.kind === 'appendix') {
        appendix = true
        for (let l = 1; l < counters.length; l++) counters[l] = 0
      } else if (ev.kind === 'heading') {
        const number = ev.h.starred ? null : numberFor(ev.h.level)
        current = { number, level: ev.h.level, title: ev.h.title, file: path, line: ev.line }
        sections.push(current)
        localCount = 0
      } else if (ev.kind === 'input') {
        visit(ev.target, depth + 1)
      } else {
        localCount++
        const { p } = ev
        paragraphs.push({
          file: path,
          p: paragraphs.length + 1,
          fileP: ev.n,
          section: current?.number ?? null,
          sectionTitle: current?.title ?? null,
          sectionIndex: current ? sections.indexOf(current) : -1,
          local: localCount,
          startLine: lineOf(starts, p.from),
          endLine: lineOf(starts, p.to),
          from: p.from,
          to: p.to,
          text: text.slice(p.from, p.to),
          sentences: p.sentences.length,
        })
      }
    }
  }

  if (rootPath && docs[rootPath] != null) visit(rootPath, 0)
  // 루트에서 닿지 않는 글 문서(.tex .md)도 뒤에 붙인다 (절 번호 없이, P 번호는 이어서)
  for (const path of Object.keys(docs).sort()) {
    if (!seen.has(path) && /\.(tex|md|markdown)$/i.test(path) && path !== '/reading.md') {
      current = null
      localCount = 0
      visit(path, 0)
    }
  }
  return { files, sections, paragraphs }
}

/** 절 안의 문단 (하위 절 포함): 그 절 다음의 같거나 높은 단계 절 전까지 */
export function paragraphsInSection(outline, sectionIndex) {
  const sec = outline.sections[sectionIndex]
  if (!sec) return []
  let stop = outline.sections.length
  for (let i = sectionIndex + 1; i < outline.sections.length; i++) {
    if (outline.sections[i].level <= sec.level) {
      stop = i
      break
    }
  }
  return outline.paragraphs.filter(p => p.sectionIndex >= sectionIndex && p.sectionIndex < stop)
}

/** "3.2", "3.2절", "Section 3.2", "IV-B" 같은 말 → 절 번호 글 */
export function normalizeSectionRef(ref) {
  return String(ref ?? '')
    .trim()
    .replace(/^(section|sec\.?|chapter|appendix)\s*/i, '')
    .replace(/\s*(절|장)$/, '')
    .replace(/\.$/, '')
}
