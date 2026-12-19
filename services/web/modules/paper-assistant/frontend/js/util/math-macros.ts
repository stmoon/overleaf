// 원고 전체(main.tex 프리앰블, \input 파일들)에 있는 사용자 정의 명령을 모아
// Visual 수식(MathJax)에 넘길 정의 글로 만든다.
//  - \newcommand \renewcommand \providecommand \def \let 은 그대로
//  - \DeclareMathOperator{\clip}{clip}  → \newcommand{\clip}{\operatorname{clip}}
//  - \DeclareMathOperator*{\argmin}{arg\,min} → \operatorname*
//  - \DeclarePairedDelimiter{\abs}{\lvert}{\rvert} → \newcommand{\abs}[1]{\left\lvert #1\right\rvert}
// 열린 파일 안의 정의는 Overleaf 가 따로 넘기므로 여기서는 다른 파일 것까지 모은다.
import { manuscriptDocs, manuscriptVersion } from './paper-numbering'

/** s[i] 가 '{' 일 때 짝 맞는 '}' 다음 위치 (없으면 -1) */
function groupEnd(s: string, i: number) {
  let depth = 0
  for (let j = i; j < s.length; j++) {
    const c = s[j]
    if (c === '\\') {
      j++
      continue
    }
    if (c === '{') depth++
    else if (c === '}') {
      depth--
      if (depth === 0) return j + 1
    }
  }
  return -1
}

const skipWs = (s: string, i: number) => {
  while (i < s.length && /\s/.test(s[i])) i++
  return i
}

/** 위치 i 에서 인자 하나: {…} 또는 \이름 또는 글자 하나 → [내용, 끝] */
function readArg(s: string, i: number): [string, number] | null {
  i = skipWs(s, i)
  if (i >= s.length) return null
  if (s[i] === '{') {
    const e = groupEnd(s, i)
    return e < 0 ? null : [s.slice(i + 1, e - 1), e]
  }
  if (s[i] === '\\') {
    const m = /^\\([A-Za-z@]+|.)/.exec(s.slice(i))
    return m ? [m[0], i + m[0].length] : null
  }
  return [s[i], i + 1]
}

/** 위치 i 에서 [선택 인자] 가 있으면 건너뛴다 */
function readOpt(s: string, i: number): [string | null, number] {
  const j = skipWs(s, i)
  if (s[j] !== '[') return [null, i]
  const e = s.indexOf(']', j)
  return e < 0 ? [null, i] : [s.slice(j + 1, e), e + 1]
}

/** % 주석을 지운다 (\% 는 남긴다) */
const stripComments = (s: string) => s.replace(/(^|[^\\])%.*$/gm, '$1')

export function collectMathMacros(src: string): string {
  const s = stripComments(src)
  const out: string[] = []
  const re =
    /\\(newcommand|renewcommand|providecommand|DeclareRobustCommand|DeclareMathOperator|DeclarePairedDelimiter|def|let)(\*?)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(s))) {
    const kind = m[1]
    const star = m[2]
    let i = m.index + m[0].length
    // \defaultfont 같은 다른 명령의 앞부분이면 넘어간다
    if (/[A-Za-z]/.test(s[i] ?? '')) continue
    try {
      if (kind === 'def') {
        const nm = /^\s*(\\[A-Za-z@]+)([^{]*)/.exec(s.slice(i))
        if (!nm) continue
        i += nm[0].length
        if (s[i] !== '{') continue
        const e = groupEnd(s, i)
        if (e < 0) continue
        out.push(`\\def${nm[1]}${nm[2]}${s.slice(i, e)}`)
        re.lastIndex = e
      } else if (kind === 'let') {
        const lm = /^\s*(\\[A-Za-z@]+)\s*=?\s*(\\[A-Za-z@]+|.)/.exec(s.slice(i))
        if (!lm) continue
        out.push(`\\let${lm[1]}${lm[2]}`)
        re.lastIndex = i + lm[0].length
      } else if (kind === 'DeclareMathOperator') {
        const name = readArg(s, i)
        if (!name) continue
        const body = readArg(s, name[1])
        if (!body) continue
        out.push(`\\newcommand{${name[0]}}{\\operatorname${star}{${body[0]}}}`)
        re.lastIndex = body[1]
      } else if (kind === 'DeclarePairedDelimiter') {
        const name = readArg(s, i)
        if (!name) continue
        const l = readArg(s, name[1])
        if (!l) continue
        const r = readArg(s, l[1])
        if (!r) continue
        out.push(`\\newcommand{${name[0]}}[1]{\\left${l[0] || '.'} #1\\right${r[0] || '.'}}`)
        re.lastIndex = r[1]
      } else {
        const name = readArg(s, i)
        if (!name || !name[0].startsWith('\\')) continue
        let j = name[1]
        const [n, j1] = readOpt(s, j)
        j = j1
        const [dflt, j2] = n != null ? readOpt(s, j) : [null, j]
        j = j2
        const body = readArg(s, j)
        if (!body) continue
        const cmd = kind === 'DeclareRobustCommand' ? 'newcommand' : kind
        out.push(
          `\\${cmd}{${name[0]}}${n != null ? `[${n}]` : ''}${dflt != null ? `[${dflt}]` : ''}{${body[0]}}`
        )
        re.lastIndex = body[1]
      }
    } catch {
      // 못 읽는 정의는 건너뛴다
    }
  }
  return out.join('\n')
}

let cachedVersion = -1
let cached = ''

/** 원고 전체의 수식 정의 (원고를 새로 받을 때만 다시 만든다) */
export function manuscriptMathMacros(): string {
  const v = manuscriptVersion()
  if (v === cachedVersion) return cached
  cachedVersion = v
  const docs = manuscriptDocs()
  cached = Object.keys(docs)
    .sort()
    .map(p => collectMathMacros(docs[p]))
    .filter(Boolean)
    .join('\n')
  return cached
}

let definedFor = ''

/** typesetPromise 앞에 부른다: 원고의 정의를 MathJax 에 한 번 넘긴다 (바뀌었을 때만) */
export async function ensureMathMacros(MathJax: Record<string, any>) {
  const defs = manuscriptMathMacros()
  if (!defs || defs === definedFor) return
  definedFor = defs
  try {
    await MathJax.tex2svgPromise(defs)
  } catch {
    // 정의를 못 읽어도 나머지는 그린다
  }
}
