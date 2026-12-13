// 변경 표시 PDF: 기준 커밋 이후 바뀐 문장을 칠하고, 풀리지 않은 코멘트를 옆 여백에 적은 원고 사본을 만든다.
//  - 바뀐 곳 찾기는 편집기(frontend/js/extensions/git-changes.ts computeChanges)와 같은 규칙:
//    단어·문장부호 단위로 비교하고, 바뀐 자리를 그 자리를 품은 문장으로 넓힌다. 띄어쓰기·줄바꿈 차이는 무시
//  - 칠하기는 soul 의 \hl. soul 은 인자 안의 명령·수식을 못 다루므로 \cite·$..$ 같은 것은 \mbox 로 싸고,
//    각주·라벨·글꼴 선언처럼 상자에 넣으면 안 되는 것은 칠하는 덩어리 밖으로 뺀다 (hlSource)
//  - 코멘트는 todonotes 의 \todo. 그림·표·수식·각주 안에서는 쓸 수 없으므로 가장 가까운 안전한 본문 자리로 옮긴다
//  - 쪽을 양옆으로 넓혀(본문 자리는 그대로) 코멘트가 들어갈 여백을 만든다
import { paragraphsOf } from './PaperOutline.mjs'

// ---- 바뀐 문장 ----

export function tokenize(text) {
  const out = []
  const re = /[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu
  let m
  while ((m = re.exec(text))) out.push({ text: m[0], from: m.index, to: m.index + m[0].length })
  return out
}

const MAX_TOKENS = 200000
// 이보다 작은 구간은 LCS 표로 정확히, 큰 구간은 양쪽에 한 번씩만 나오는 단어를 기준점으로 나눈다
const MAX_CELLS = 4_000_000

/**
 * 조각 배열 비교 (웹 서버에는 diff 패키지가 없어 직접 한다).
 * @returns {{ added: [number, number][], removedAt: number[] }} added: 지금 글에서 넣은 조각 [i, j) / removedAt: 지운 곳 (지금 조각 번호, 그 앞)
 */
export function diffTokens(a, b) {
  const added = []
  const removedAt = []
  const lcs = (aLo, aHi, bLo, bHi) => {
    const n = aHi - aLo
    const m = bHi - bLo
    const w = m + 1
    const t = new Int32Array((n + 1) * w)
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        t[i * w + j] = a[aLo + i] === b[bLo + j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1])
      }
    }
    let i = 0
    let j = 0
    let addStart = -1
    const closeAdd = () => {
      if (addStart >= 0) added.push([bLo + addStart, bLo + j])
      addStart = -1
    }
    while (i < n || j < m) {
      if (i < n && j < m && a[aLo + i] === b[bLo + j]) {
        closeAdd()
        i++
        j++
      } else if (j < m && (i === n || t[i * w + j + 1] >= t[(i + 1) * w + j])) {
        if (addStart < 0) addStart = j
        j++
      } else {
        closeAdd()
        removedAt.push(bLo + j)
        i++
      }
    }
    closeAdd()
  }
  const range = (aLo, aHi, bLo, bHi) => {
    while (aLo < aHi && bLo < bHi && a[aLo] === b[bLo]) {
      aLo++
      bLo++
    }
    while (aLo < aHi && bLo < bHi && a[aHi - 1] === b[bHi - 1]) {
      aHi--
      bHi--
    }
    if (aLo === aHi && bLo === bHi) return
    if (aLo === aHi) return void added.push([bLo, bHi])
    if (bLo === bHi) return void removedAt.push(bLo)
    if ((aHi - aLo + 1) * (bHi - bLo + 1) <= MAX_CELLS) return lcs(aLo, aHi, bLo, bHi)
    // 기준점: 양쪽 구간에 꼭 한 번씩 나오는 조각, 순서가 맞는 가장 긴 줄 (patience)
    const count = new Map()
    for (let i = aLo; i < aHi; i++) {
      const c = count.get(a[i]) || { a: 0, b: 0, ai: i, bi: -1 }
      c.a++
      c.ai = i
      count.set(a[i], c)
    }
    for (let j = bLo; j < bHi; j++) {
      const c = count.get(b[j])
      if (c) {
        c.b++
        c.bi = j
      }
    }
    const pairs = [...count.values()].filter(c => c.a === 1 && c.b === 1).sort((x, y) => x.ai - y.ai)
    // b 순서의 가장 긴 증가 부분열
    const tails = []
    const prev = new Array(pairs.length)
    for (let k = 0; k < pairs.length; k++) {
      let lo = 0
      let hi = tails.length
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (pairs[tails[mid]].bi < pairs[k].bi) lo = mid + 1
        else hi = mid
      }
      prev[k] = lo > 0 ? tails[lo - 1] : -1
      tails[lo] = k
    }
    if (!tails.length) {
      removedAt.push(bLo)
      added.push([bLo, bHi])
      return
    }
    const chain = []
    for (let k = tails[tails.length - 1]; k >= 0; k = prev[k]) chain.unshift(pairs[k])
    let pa = aLo
    let pb = bLo
    for (const c of chain) {
      range(pa, c.ai, pb, c.bi)
      pa = c.ai + 1
      pb = c.bi + 1
    }
    range(pa, aHi, pb, bHi)
  }
  range(0, a.length, 0, b.length)
  // 같은 비교 결과라도 넣은 덩어리가 앞 문장의 문장부호로 시작하면 (". A new …") 한 칸씩 뒤로 민다:
  // 그대로 두면 바뀌지 않은 앞 문장까지 칠해진다
  for (const r of added) {
    while (r[1] < b.length && b[r[0]] === b[r[1]] && /^[^\p{L}\p{N}_]/u.test(b[r[0]])) {
      r[0]++
      r[1]++
    }
  }
  return { added, removedAt }
}

/** 줄 주석(이스케이프 안 된 % 부터 줄 끝)을 같은 길이의 공백으로 */
export function blankComments(text) {
  return text.replace(/(^|[^\\])(%[^\n]*)/g, (_, pre, c) => pre + ' '.repeat(c.length))
}

function lineBounds(text, pos) {
  const from = text.lastIndexOf('\n', pos - 1) + 1
  let to = text.indexOf('\n', pos)
  if (to < 0) to = text.length
  return { from, to }
}

/**
 * 기준 글과 지금 글을 비교한다.
 * @returns {{ ranges: {from:number,to:number}[], outside: {from:number,to:number}[] } | null}
 *   ranges: 칠할 문장 (지금 글 위치, 겹치지 않고 정렬) / outside: 본문 문장 밖에서 바뀐 줄 (수식·그림·표 등)
 */
export function changedSentences(nowText, baseText, paragraphs = paragraphsOf(nowText)) {
  // 주석(%…)은 PDF 에 나오지 않으므로 비교에서 뺀다 (위치는 그대로 두고 공백으로)
  const oldTok = tokenize(blankComments(baseText))
  const newTok = tokenize(blankComments(nowText))
  if (oldTok.length > MAX_TOKENS || newTok.length > MAX_TOKENS) return null
  const { added, removedAt } = diffTokens(
    oldTok.map(t => t.text),
    newTok.map(t => t.text)
  )
  const spots = added.map(([i, j]) => ({ from: newTok[i].from, to: newTok[j - 1].to }))
  for (const k of removedAt) {
    const at = k > 0 ? newTok[k - 1].to : newTok.length ? newTok[0].from : 0
    spots.push({ from: at, to: at })
  }
  const sentences = paragraphs.flatMap(p => p.sentences)
  const raw = []
  const outsideRaw = []
  spots.sort((a, b) => a.from - b.from)
  let si = 0
  for (const s of spots) {
    while (si < sentences.length && sentences[si].to < s.from) si++
    const hits = []
    for (let k = si; k < sentences.length && sentences[k].from <= s.to; k++) {
      if (s.from <= sentences[k].to) hits.push(sentences[k])
    }
    // 문장에 걸치면 그 문장들을 칠한다 (문장 밖으로 삐져나온 부분은 본문이 아닐 수 있어 칠하지 않는다)
    if (hits.length) for (const h of hits) raw.push({ from: h.from, to: h.to })
    else {
      const a = lineBounds(nowText, s.from)
      const b = lineBounds(nowText, s.to)
      outsideRaw.push({ from: a.from, to: b.to })
    }
  }
  // 띄어쓰기·줄바꿈 하나로만 떨어진 이웃 문장은 한 덩어리로 칠한다 (빈 줄·주석은 넘지 않는다)
  const ranges = []
  for (const r of mergeRanges(raw)) {
    const last = ranges[ranges.length - 1]
    if (last && /^[ \t]*\n?[ \t]*$/.test(nowText.slice(last.to, r.from))) last.to = r.to
    else ranges.push(r)
  }
  return { ranges, outside: mergeRanges(outsideRaw, 1) }
}

function mergeRanges(list, gap = 0) {
  const sorted = [...list].sort((a, b) => a.from - b.from)
  const out = []
  for (const r of sorted) {
    const last = out[out.length - 1]
    if (last && r.from <= last.to + gap) last.to = Math.max(last.to, r.to)
    else out.push({ ...r })
  }
  return out
}

// ---- soul 로 칠하기 ----

// 상자(\mbox)에 넣으면 안 되거나 \hl 인자에 들어가면 깨지는 명령: 칠하는 덩어리를 끊고 그대로 둔다
const BREAK_CMDS = new Set([
  'footnote', 'footnotemark', 'footnotetext', 'label', 'index', 'marginpar', 'todo', 'begin', 'end',
  'item', 'newline', 'linebreak', 'nolinebreak', 'par', 'section', 'subsection', 'subsubsection',
  'paragraph', 'subparagraph', 'chapter', 'part', 'caption', 'includegraphics', 'input', 'include',
  'phantomsection', 'noindent', 'indent', 'centering', 'raggedright', 'raggedleft', 'bf', 'it', 'em',
  'rm', 'sf', 'tt', 'sc', 'sl', 'bfseries', 'itshape', 'mdseries', 'upshape', 'scshape', 'slshape',
  'normalfont', 'color', 'tiny', 'scriptsize', 'footnotesize', 'small', 'normalsize', 'large',
  'Large', 'LARGE', 'huge', 'Huge', 'selectfont', 'fontsize', 'vspace', 'pagebreak', 'newpage',
  'clearpage', 'smallskip', 'medskip', 'bigskip', 'vfill', 'protect', 'verb', 'url', 'href',
  'nolinkurl', 'hyperref', 'hypertarget', 'pdfbookmark', 'addcontentsline', 'enlargethispage',
  'paperChg', 'paperCmtHl', 'paperCmt', 'paperNote', 'hl', 'ul', 'st', 'so', 'textcolor', 'cr',
])
// 글자 모양만 바꾸는 명령: 인자가 길면 인자 안에서 칠한다
const FORMAT_CMDS = new Set([
  'emph', 'textbf', 'textit', 'textsc', 'textsf', 'texttt', 'textrm', 'textmd', 'textup', 'textsl',
  'textnormal', 'underline',
])
// 글을 담는 인자 하나짜리 명령 (상자에는 못 넣지만 인자 안 글은 칠한다)
const TEXT_ARG_CMDS = new Set(['footnote', 'footnotetext'])
const ACCENTS = new Set(["'", '`', '^', '"', '~', '=', '.'])
const DROP_SYMBOLS = new Set(['-', '/', '@'])

function matchBrace(src, i, open = '{', close = '}') {
  let depth = 0
  for (let k = i; k < src.length; k++) {
    const ch = src[k]
    if (ch === '\\') {
      k++
      continue
    }
    if (ch === '%' ) {
      const nl = src.indexOf('\n', k)
      if (nl < 0) return -1
      k = nl
      continue
    }
    if (ch === open) depth++
    else if (ch === close && --depth === 0) return k
  }
  return -1
}

function hasBreakCmd(src) {
  const re = /\\([A-Za-z@]+)/g
  let m
  while ((m = re.exec(src))) if (BREAK_CMDS.has(m[1])) return true
  return /(^|[^\\])%/.test(src) || /\\\\/.test(src)
}

/**
 * 원문 조각을 칠한다. 칠할 수 있는 글(글자·인라인 수식·\cite 같은 명령)만 \macro{...} 로 싸고
 * 나머지(각주·라벨·글꼴 선언·주석 등)는 그대로 둔다. 결과는 언제나 원래와 같은 괄호 균형을 지킨다.
 */
export function hlSource(src, macro = '\\paperChg') {
  let out = ''
  let run = ''
  const flush = () => {
    if (!/\S/.test(run)) {
      out += run
      run = ''
      return
    }
    const lead = run.match(/^\s*/)[0]
    const trail = run.match(/\s*$/)[0]
    const body = run.slice(lead.length, run.length - trail.length)
    // 글자가 하나도 없으면 (문장부호·공백만) 칠하지 않는다
    out += /[\p{L}\p{N}]|\\mbox/u.test(body) ? `${lead}${macro}{${body}}${trail}` : run
    run = ''
  }
  const raw = s => {
    flush()
    out += s
  }
  let i = 0
  while (i < src.length) {
    const ch = src[i]
    if (ch === '%') {
      const nl = src.indexOf('\n', i)
      raw(nl < 0 ? src.slice(i) : src.slice(i, nl + 1))
      i = nl < 0 ? src.length : nl + 1
      continue
    }
    if (ch === '$') {
      if (src[i + 1] === '$') {
        const end = src.indexOf('$$', i + 2)
        const stop = end < 0 ? src.length : end + 2
        raw(src.slice(i, stop))
        i = stop
        continue
      }
      let k = i + 1
      while (k < src.length && !(src[k] === '$' && src[k - 1] !== '\\')) k++
      if (k >= src.length) {
        raw(src.slice(i))
        break
      }
      run += `\\mbox{${src.slice(i, k + 1)}}`
      i = k + 1
      continue
    }
    if (ch === '{') {
      const end = matchBrace(src, i)
      if (end < 0) {
        // 조각 밖에서 닫히는 괄호: 그대로 두고 안쪽 글만 계속 칠한다
        raw('{')
        i++
        continue
      }
      const inner = src.slice(i + 1, end)
      if (!/\s/.test(inner) && !hasBreakCmd(inner)) run += `\\mbox{{${inner}}}`
      else raw(`{${hlSource(inner, macro)}}`)
      i = end + 1
      continue
    }
    if (ch === '}') {
      raw('}')
      i++
      continue
    }
    if (ch === '\\') {
      const next = src[i + 1]
      if (next === undefined) {
        raw('\\')
        break
      }
      if (!/[A-Za-z@]/.test(next)) {
        // 한 글자 명령
        if (next === '\\') {
          let k = i + 2
          if (src[k] === '*') k++
          if (src[k] === '[') {
            const e = matchBrace(src, k, '[', ']')
            if (e > 0) k = e + 1
          }
          raw(src.slice(i, k))
          i = k
          continue
        }
        if (next === '(') {
          const end = src.indexOf('\\)', i + 2)
          if (end < 0) {
            raw(src.slice(i))
            break
          }
          run += `\\mbox{${src.slice(i, end + 2)}}`
          i = end + 2
          continue
        }
        if (next === '[') {
          const end = src.indexOf('\\]', i + 2)
          const stop = end < 0 ? src.length : end + 2
          raw(src.slice(i, stop))
          i = stop
          continue
        }
        if (next === ' ' || next === '\n') {
          run += ' '
          i += 2
          continue
        }
        if (DROP_SYMBOLS.has(next)) {
          i += 2
          continue
        }
        if (ACCENTS.has(next)) {
          let k = i + 2
          if (src[k] === '{') {
            const e = matchBrace(src, k)
            k = e < 0 ? k + 1 : e + 1
          } else if (k < src.length) k++
          run += `\\mbox{${src.slice(i, k)}}`
          i = k
          continue
        }
        run += `\\mbox{\\${next}}`
        i += 2
        continue
      }
      // 이름 있는 명령
      let k = i + 1
      while (k < src.length && /[A-Za-z@]/.test(src[k])) k++
      const name = src.slice(i + 1, k)
      if (src[k] === '*') k++
      const head = src.slice(i, k)
      const args = []
      let ok = true
      while (k < src.length && (src[k] === '{' || src[k] === '[')) {
        const e = matchBrace(src, k, src[k], src[k] === '{' ? '}' : ']')
        if (e < 0) {
          ok = false
          break
        }
        args.push(src.slice(k, e + 1))
        k = e + 1
      }
      const whole = src.slice(i, k)
      if (!ok || BREAK_CMDS.has(name) || hasBreakCmd(args.join(''))) {
        if (ok && (FORMAT_CMDS.has(name) || TEXT_ARG_CMDS.has(name)) && args.length === 1 && args[0][0] === '{') {
          raw(`${head}{${hlSource(args[0].slice(1, -1), macro)}}`)
        } else if (!ok) {
          raw(head)
          k = i + head.length
        } else raw(whole)
        i = k
        continue
      }
      if (FORMAT_CMDS.has(name) && args.length === 1 && args[0][0] === '{' && /\s/.test(args[0])) {
        raw(`${head}{${hlSource(args[0].slice(1, -1), macro)}}`)
        i = k
        continue
      }
      // ~\cite 의 ~ 는 상자 안으로 (soul 이 ~ 뒤 상자 앞에 빈칸을 하나 더 넣는다)
      if (run.endsWith('~')) {
        run = run.slice(0, -1)
        run += `\\mbox{~${whole}}`
      } else run += `\\mbox{${whole}}`
      i = k
      continue
    }
    if (ch === '\n') {
      run += ' '
      i++
      continue
    }
    run += ch
    i++
  }
  flush()
  return out
}

// ---- 코멘트를 둘 수 있는 자리 ----

const SAFE_ENVS = new Set([
  'document', 'itemize', 'enumerate', 'description', 'quote', 'quotation', 'center', 'flushleft',
  'flushright', 'compactitem', 'compactenum',
])

/** pos 에서 열려 있는 환경 이름들 (주석 줄은 건너뜀) */
export function envStackAt(text, pos) {
  const stack = []
  const re = /\\(begin|end)\{([^}]*)\}|%[^\n]*/g
  let m
  while ((m = re.exec(text)) && m.index < pos) {
    if (m[0][0] === '%') {
      if (m.index > 0 && text[m.index - 1] === '\\') re.lastIndex = m.index + 1
      continue
    }
    if (m.index > 0 && text[m.index - 1] === '\\') continue
    if (m[1] === 'begin') stack.push(m[2])
    else {
      const at = stack.lastIndexOf(m[2])
      if (at >= 0) stack.length = at
    }
  }
  return stack
}

/** from..pos 사이에서 닫히지 않은 { 개수와 인라인 수식 안인지 */
function openState(text, from, pos) {
  let depth = 0
  let dollars = 0
  for (let k = from; k < pos; k++) {
    const ch = text[k]
    if (ch === '\\') {
      k++
      continue
    }
    if (ch === '%') {
      const nl = text.indexOf('\n', k)
      if (nl < 0 || nl >= pos) break
      k = nl
      continue
    }
    if (ch === '{') depth++
    else if (ch === '}') depth--
    else if (ch === '$') dollars++
  }
  return { depth, inMath: dollars % 2 === 1 }
}

function makeSafeCheck(text, paragraphs, hlRanges) {
  return pos => {
    const para = paragraphs.find(p => p.from <= pos && pos <= p.to)
    if (!para) return false
    if (hlRanges.some(r => r.from < pos && pos < r.to)) return false
    const { depth, inMath } = openState(text, para.from, pos)
    if (depth !== 0 || inMath) return false
    // 줄 주석 안이면 안 된다
    const lineStart = text.lastIndexOf('\n', pos - 1) + 1
    if (/(^|[^\\])%/.test(text.slice(lineStart, pos))) return false
    return envStackAt(text, pos).every(e => SAFE_ENVS.has(e))
  }
}

/** 코멘트([from,to]) 표시를 둘 자리: 코멘트 끝 → 그 문장 끝 → 그 문단 끝 → 다음 문단들 시작 → 앞 문단 끝 */
export function anchorFor(text, paragraphs, hlRanges, from, to, isSafe = makeSafeCheck(text, paragraphs, hlRanges)) {
  const candidates = [to]
  const hl = hlRanges.find(r => r.from < to && to < r.to)
  if (hl) candidates.push(hl.to)
  for (const p of paragraphs) {
    if (p.from <= to && to <= p.to) {
      const s = p.sentences.find(x => x.from <= to && to <= x.to)
      if (s) candidates.push(s.to)
      candidates.push(p.to)
    }
  }
  for (const p of paragraphs) if (p.from > to) candidates.push(p.from)
  for (let k = paragraphs.length - 1; k >= 0; k--) if (paragraphs[k].to < from) candidates.push(paragraphs[k].to)
  return candidates.find(isSafe) ?? null
}

// ---- 본문 밖 수정 묶기 ----

const ENV_KIND = [
  [/^(figure|subfigure|wrapfigure|sidewaysfigure)\*?$/, '그림'],
  [/^(table|tabular|tabularx|tabulary|longtable|sidewaystable|wraptable)\*?$/, '표'],
  [/^(equation|align|gather|multline|eqnarray|displaymath|math|flalign|alignat|split|cases)\*?$/, '수식'],
  [/^(algorithm|algorithmic|algorithm2e)\*?$/, '알고리즘'],
]

function kindOfEnv(name) {
  for (const [re, kind] of ENV_KIND) if (re.test(name)) return kind
  return name
}

/** pos 를 품은 가장 바깥의 "본문 아닌" 환경 [begin, end] (없으면 null) */
function outerBlockAt(text, pos) {
  const stack = []
  const re = /\\(begin|end)\{([^}]*)\}|%[^\n]*/g
  let m
  while ((m = re.exec(text)) && m.index < pos) {
    if (m[0][0] === '%' || (m.index > 0 && text[m.index - 1] === '\\')) continue
    if (m[1] === 'begin') stack.push({ name: m[2], at: m.index })
    else {
      const k = stack.map(x => x.name).lastIndexOf(m[2])
      if (k >= 0) stack.length = k
    }
  }
  const outer = stack.find(x => !SAFE_ENVS.has(x.name))
  if (!outer) return null
  // 같은 이름의 짝 \end 찾기
  const name = outer.name.replace(/[*]/g, '\\*')
  const pair = new RegExp(`\\\\(begin|end)\\{${name}\\}`, 'g')
  pair.lastIndex = outer.at
  let depth = 0
  let end = text.length
  while ((m = pair.exec(text))) {
    if (m[1] === 'begin') depth++
    else if (--depth === 0) {
      end = m.index + m[0].length
      break
    }
  }
  return { from: outer.at, to: end, name: outer.name }
}

/** 본문 밖에서 바뀐 줄들을 환경(그림·표·수식) 단위로 묶는다 */
export function outsideBlocks(text, outside) {
  const blocks = []
  for (const o of outside) {
    const env = outerBlockAt(text, o.from)
    let block
    if (env) {
      const body = text.slice(env.from, env.to)
      const cap = body.match(/\\caption\*?(?:\[[^\]]*\])?\{([^\n]*)/)
      block = { from: env.from, to: env.to, kind: `${kindOfEnv(env.name)} 수정`, snippet: cap ? cap[1] : body.split('\n')[0] }
    } else {
      const line = text.slice(o.from, o.to)
      const head = line.match(/^\s*\\(part|chapter|section|subsection|subsubsection|paragraph|caption|title)\*?/)
      block = {
        from: o.from,
        to: o.to,
        kind: head ? (head[1] === 'caption' ? '캡션 수정' : '제목 수정') : '본문 밖 수정',
        snippet: line,
      }
    }
    const last = blocks[blocks.length - 1]
    if (last && block.from <= last.to) {
      last.to = Math.max(last.to, block.to)
    } else blocks.push(block)
  }
  return blocks
}

// ---- 사본 만들기 ----

/** 코멘트·안내 글을 LaTeX 글자로 (사람이 쓴 글이므로 명령으로 읽히지 않게) */
export function escapeNote(s) {
  return String(s)
    .replace(/[\u{10000}-\u{10FFFF}]/gu, '')
    .replace(/[\\{}$&#_%^~]/g, ch =>
      ch === '\\'
        ? '\\textbackslash{}'
        : ch === '^'
          ? '\\textasciicircum{}'
          : ch === '~'
            ? '\\textasciitilde{}'
            : `\\${ch}`
    )
    .replace(/\r?\n+/g, '\\newline ')
    .trim()
}

/** 안내용으로 LaTeX 명령을 걷어 낸 글 */
function plainSnippet(s) {
  return String(s)
    .replace(/\\(label|ref|eqref|cite)\{[^}]*\}/g, '')
    .replace(/\\[A-Za-z@]+\*?/g, ' ')
    .replace(/[{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function clip(s, n) {
  const t = String(s).replace(/\s+/g, ' ').trim()
  return t.length > n ? `${t.slice(0, n - 1)}…` : t
}

/**
 * 원고 파일 하나를 표시한 사본으로.
 * @param {string} text 지금 글
 * @param {string} baseText 기준 커밋의 글 ('' 이면 새 파일: 모든 문장이 칠해진다)
 * @param {{from:number,to:number,label:string,quote:string,messages:{author:string,content:string}[]}[]} comments
 * @param {{ path?: string }} [opts]
 */
export function markupDoc(text, baseText, comments = [], opts = {}) {
  const paragraphs = paragraphsOf(text)
  const changes = baseText === null ? { ranges: [], outside: [] } : changedSentences(text, baseText, paragraphs)
  const chg = changes?.ranges ?? []
  // 코멘트 단 글: 바뀐 문장과 겹치지 않고 한 문단 안이면 파란색으로 칠한다
  const cmtHl = []
  for (const c of comments) {
    if (c.to <= c.from) continue
    const para = paragraphs.find(p => p.from <= c.from && c.to <= p.to)
    if (!para) continue
    if ([...chg, ...cmtHl].some(r => r.from < c.to && c.from < r.to)) continue
    cmtHl.push({ from: c.from, to: c.to })
  }
  const hlRanges = [...chg.map(r => ({ ...r, macro: '\\paperChg' })), ...cmtHl.map(r => ({ ...r, macro: '\\paperCmtHl' }))].sort(
    (a, b) => a.from - b.from
  )
  const isSafe = makeSafeCheck(text, paragraphs, hlRanges)
  const inserts = [] // { at, text }
  let placed = 0
  for (const c of comments) {
    const at = anchorFor(text, paragraphs, hlRanges, c.from, c.to, isSafe)
    if (at === null) continue
    const quote = c.quote ? `\\paperQuote{${escapeNote(clip(c.quote, 70))}}` : ''
    const body = c.messages
      .map(m => `\\paperWho{${escapeNote(m.author)}} ${escapeNote(clip(m.content, 600))}`)
      .join('\\par ')
    inserts.push({ at, text: `\\paperCmt{${escapeNote(c.label)}}{${quote}${body}}` })
    placed++
  }
  // 본문 밖 수정(수식·그림·표 등)은 덩어리(그림·표·수식 환경, 아니면 그 줄)마다 가까운 본문 자리에 한 번 알린다
  let outsidePlaced = 0
  for (const o of outsideBlocks(text, changes?.outside ?? [])) {
    const at = anchorFor(text, paragraphs, hlRanges, o.from, o.to, isSafe)
    if (at === null) continue
    const a = text.slice(0, o.from).split('\n').length
    const b = text.slice(0, o.to).split('\n').length
    const where = `${opts.path ? `${opts.path} ` : ''}${a === b ? `${a}줄` : `${a}–${b}줄`}`
    inserts.push({ at, text: `\\paperNote{${escapeNote(o.kind)}}{${escapeNote(where)}}{${escapeNote(clip(plainSnippet(o.snippet), 70))}}` })
    outsidePlaced++
  }
  inserts.sort((a, b) => a.at - b.at)

  let out = ''
  let pos = 0
  let ii = 0
  const emitInsertsUpTo = limit => {
    while (ii < inserts.length && inserts[ii].at <= limit) {
      out += text.slice(pos, inserts[ii].at) + inserts[ii].text
      pos = inserts[ii].at
      ii++
    }
  }
  for (const r of hlRanges) {
    emitInsertsUpTo(r.from)
    out += text.slice(pos, r.from) + hlSource(text.slice(r.from, r.to), r.macro)
    pos = r.to
  }
  emitInsertsUpTo(text.length)
  out += text.slice(pos)
  return {
    text: out,
    changed: chg.length,
    outside: outsidePlaced,
    comments: placed,
    tooBig: changes === null,
  }
}

/**
 * 표시용 서문. \begin{document} 바로 앞에 넣는다.
 * @param {{ header: string, simple?: boolean }} opts simple: soul 없이 글자색만 (soul 이 실패할 때)
 */
export function reviewPreamble({ header, simple = false }) {
  return String.raw`
% ---- paper-review: 변경 표시 PDF (자동 생성) ----
\makeatletter
\@ifpackageloaded{xcolor}{}{\RequirePackage{xcolor}}
${simple ? '' : String.raw`\@ifpackageloaded{soul}{}{\RequirePackage{soulutf8}}`}
\@ifpackageloaded{kotex}{}{\@ifpackageloaded{xetexko}{}{\@ifpackageloaded{luatexko}{}{\RequirePackage{kotex}}}}
\@ifpackageloaded{todonotes}{}{\RequirePackage[textsize=scriptsize]{todonotes}}
\definecolor{paperChgBg}{RGB}{253,224,120}
\definecolor{paperChgFg}{RGB}{180,83,9}
\definecolor{paperCmtBg}{RGB}{219,234,254}
\definecolor{paperCmtLine}{RGB}{37,99,235}
\definecolor{paperNoteBg}{RGB}{254,243,199}
\definecolor{paperNoteLine}{RGB}{217,119,6}
${
  simple
    ? String.raw`\newcommand{\paperChg}[1]{{\color{paperChgFg}#1}}
\newcommand{\paperCmtHl}[1]{{\color{paperCmtLine}#1}}`
    : String.raw`\newcommand{\paperChg}[1]{{\sethlcolor{paperChgBg}\hl{#1}}}
\newcommand{\paperCmtHl}[1]{{\sethlcolor{paperCmtBg}\hl{#1}}}`
}
\newcommand{\paperQuote}[1]{{\itshape “#1”}\par}
\newcommand{\paperWho}[1]{\textbf{#1}:}
\newcommand{\paperCmt}[2]{\todo[color=paperCmtBg,linecolor=paperCmtLine,bordercolor=paperCmtLine]{\textbf{#1}\ #2}}
\newcommand{\paperNote}[3]{\todo[color=paperNoteBg,linecolor=paperNoteLine,bordercolor=paperNoteLine]{\textbf{#1} (#2)\par{\tiny #3}}}
\newlength\paperRvW \setlength\paperRvW{2.2in}
\AddToHook{begindocument/end}{%
  \dimen@=\dimexpr1in+\hoffset+\oddsidemargin\relax
  \dimen\tw@=\dimexpr\paperwidth-\dimen@-\textwidth\relax
  \ifdim\dimen\tw@<\dimen@ \dimen@=\dimen\tw@ \fi
  \ifdim\dimen@<\z@ \dimen@=\z@ \fi
  \global\marginparwidth=\dimexpr\dimen@+\paperRvW-\marginparsep-0.3in\relax
  \global\advance\paperwidth by 2\paperRvW
  \global\advance\hoffset by \paperRvW
  \ifdefined\pdfpagewidth \global\pdfpagewidth=\paperwidth \fi
  \ifdefined\pagewidth \global\pagewidth=\paperwidth \fi
}
\AddToHook{shipout/foreground}{\put(18,-18){\makebox[0pt][l]{\normalfont\sffamily\scriptsize\color{gray}${escapeNote(header)}}}}
\makeatother
% ---- paper-review 끝 ----
`
}

/** 루트 문서에 서문을 넣는다. \begin{document} 가 없으면 null */
export function injectReviewPreamble(tex, opts) {
  const m = tex.match(/^[^%\n]*?\\begin\{document\}/m)
  if (!m) return null
  const at = m.index + m[0].indexOf('\\begin{document}')
  return tex.slice(0, at) + reviewPreamble(opts) + tex.slice(at)
}
