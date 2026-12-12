// 한글 PDF: 컴파일이 끝나면 프로젝트의 해석 파일(reading.md, paper-assistant 가 만든 문장별 번역)로
// 원고의 영어 문장을 한국어 번역으로 바꾼 사본을 따로 컴파일해 output-ko.pdf 를 만든다.
//  - 영문 PDF(output.pdf)는 그대로다. 한글 PDF 는 실패해도 영문 컴파일 결과에는 영향이 없다.
//  - 번역이 없는 문장은 영어로 남는다. 수식($...$, \[...\])은 번역에도 LaTeX 로 들어 있다.
//  - 한글 글꼴은 kotex 로 (배포 이미지에 collection-langkorean 설치).
import fsPromises from 'node:fs/promises'
import Path from 'node:path'
import logger from '@overleaf/logger'
import MarkdownManager from './MarkdownManager.js'

export const READING_FILE = 'reading.md'
export const KO_PDF = 'output-ko.pdf'
const KO_DIR = '.paper-ko'
const SOURCE_RE = /\.(tex|ltx|md|markdown)$/i
const MARKDOWN_RE = /\.(md|markdown)$/i

const normalize = s => String(s).replace(/\s+/g, ' ').trim()

/** reading.md → Map(원문 문장 → 번역) (번역이 있는 것만) */
export function parseTranslations(text) {
  const out = new Map()
  let inSentences = false
  let key = null
  let tr = []
  let inComment = false
  const close = () => {
    const t = normalize(tr.join(' '))
    if (key && t) out.set(key, t)
    key = null
    tr = []
  }
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trimEnd()
    if (inComment) {
      if (line.includes('-->')) inComment = false
      continue
    }
    if (/^\s*<!--/.test(line)) {
      inComment = !line.includes('-->')
      continue
    }
    if (/^## /.test(line)) {
      close()
      inSentences = /문장|sentences/i.test(line)
      continue
    }
    if (!inSentences) continue
    if (line.startsWith('> ')) {
      close()
      key = normalize(line.slice(2)) || null
    } else if (key && line.trim() && !/^- \*\*/.test(line)) {
      tr.push(line.trim())
    }
  }
  close()
  return out
}

const MATH_RE = /(\$\$[\s\S]*?\$\$|(?<!\\)\$[^$]*?(?<!\\)\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\))/

/** 번역을 LaTeX 본문에 넣을 수 있게: 수식 밖의 특수문자만 바꾼다 */
export function escapeTex(text) {
  return text
    .split(MATH_RE)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part
            .replace(/\\/g, '\u0000')
            .replace(/([&%#_{}])/g, '\\$1')
            .replace(/\^/g, '\\^{}')
            .replace(/~/g, '\\~{}')
            .replace(/\u0000/g, '\\textbackslash{}')
    )
    .join('')
}

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** 원고 글의 문장들을 번역으로 바꾼다 (줄바꿈·공백 차이는 무시하고 찾는다) */
export function translateSource(text, translations, { latex, escape = false }) {
  // LaTeX 는 \begin{document} 뒤 본문만 바꾼다 (앞부분 설정은 그대로)
  if (latex) {
    const m = text.match(/\\begin\{document\}/)
    if (m) {
      const at = m.index + m[0].length
      const body = translateSource(text.slice(at), translations, { latex: false, escape: true })
      return { text: text.slice(0, at) + body.text, count: body.count }
    }
  }
  return replaceSentences(text, translations, latex || escape)
}

const PREAMBLE = /\\(documentclass|usepackage|newcommand|renewcommand|newenvironment|begin\{document\})/
const HANGUL = /[가-힣]/
// 제목·저자·소속·머리말 명령: 번역으로 바꾸면 명령째 사라져 첫 쪽이 깨진다 (원문 그대로 둔다)
const FRONT_MATTER =
  /\\(title|author|affil|affiliation|address|authoraddress|corresp|thanks|email|institute|date|markboth|markright|IEEEauthorblock[NA]|IEEEauthorrefmark|maketitle)\b/
// \paperfigure{그림.pdf}{..} 처럼 그림 파일을 받는 명령이 문장으로 잡힌 것 (그림은 번역하지 않는다)
const IMAGE_ARG = /\{[\w./-]+\.(pdf|png|jpe?g|eps|svg)\}/i

// 그림·표·알고리즘·코드는 번역하지 않는다 (그림 안 글자, 표 칸, 캡션, \STATE 줄은 원문 그대로:
// 배치도 영문 PDF 와 같고, 줄마다 붙은 명령이 번역으로 지워져 컴파일이 깨지는 일이 없다)
const FLOAT_RE =
  /\\begin\{(figure\*?|table\*?|sidewaysfigure|sidewaystable|wrapfigure|wraptable|tikzpicture|algorithm\*?|algorithmic|algorithm2e|lstlisting|verbatim|minted|tabular\*?|tabularx|longtable)\}[\s\S]*?\\end\{\1\}/g

function replaceSentences(text, translations, escape) {
  if (!escape) return replaceIn(text, translations, false)
  let out = ''
  let last = 0
  let count = 0
  for (const m of text.matchAll(FLOAT_RE)) {
    const part = replaceIn(text.slice(last, m.index), translations, true)
    out += part.text + m[0]
    count += part.count
    last = m.index + m[0].length
  }
  const tail = replaceIn(text.slice(last), translations, true)
  return { text: out + tail.text, count: count + tail.count }
}

// 원고 문장에서 번역문으로 옮겨 붙여야 하는 명령 (번역문에는 없다)
const KEEP_LEAD = /^\s*\\(item|STATE|State|IF|ELSIF|FOR|WHILE)\b(\[[^\]]*\])?\s*/
const LABEL_RE = /\\label\{[^}]*\}/g
const CITE_MARK = /\s*\[\d+(?:\s*[,–-]\s*\d+)*\]/g
const REF_RE = /\\(ref|eqref|autoref|cref|Cref|pageref|cite|citep|citet|citealp)\*?(\[[^\]]*\])*\{([^}]*)\}/g

/** 문장 안 중괄호 깊이가 0 아래로 내려가는 첫 곳 (문장 뒤 명령 인자의 닫는 괄호, 예: 캡션의 "}{fig:4}") */
function closeAt(text) {
  let depth = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '\\') {
      i++
      continue
    }
    if (ch === '{') depth++
    else if (ch === '}' && --depth < 0) return { at: i, depth }
  }
  return { at: -1, depth }
}

/**
 * 번역문의 상호참조를 원고의 명령으로 되돌린다.
 * 번역은 "식 (fm\_speed)", "알고리즘 3pass", "그림 threepass" 처럼 참조 이름만 글자로 남긴다.
 * 그 이름을 원래 명령(\eqref{eq:fm_speed} 등)으로 바꿔 PDF 에서 번호가 나오게 한다.
 */
function restoreRefs(source, tr, keep) {
  let out = tr
  // 인용: 번역은 문장 안에서 [1], [1,2] 처럼 1부터 다시 센다 → 원고의 \cite 를 순서대로 다시 넣는다
  const cites = [...source.matchAll(REF_RE)].filter(m => /^cite/.test(m[1])).map(m => m[0])
  const marks = out.match(CITE_MARK) || []
  if (cites.length && marks.length === cites.length) {
    let i = 0
    out = out.replace(CITE_MARK, () => keep(`~${cites[i++]}`))
  }
  const left = []
  for (const m of source.matchAll(REF_RE)) {
    const cmd = m[0]
    if (/^cite/.test(m[1])) continue
    for (const key of m[3].split(',').map(k => k.trim()).filter(Boolean)) {
      const one = m[3].includes(',') ? cmd.replace(m[3], key) : cmd
      const short = key.replace(/^[A-Za-z]+:/, '')
      // 라벨 그대로([fig:4], (eq:speed), fig:4) 또는 두 글자 이상 꼬리 이름(fm\_speed, 3pass)
      const names = [escapeRe(key)]
      if (short.length >= 2) {
        names.push(
          '(?<![0-9A-Za-z])' +
            short
              .split('')
              .map(ch => (/[_&%#]/.test(ch) ? `\\\\?${ch}` : escapeRe(ch)))
              .join('') +
            '(?![0-9A-Za-z])'
        )
      }
      // eqref 는 괄호까지 스스로 넣으므로 번역의 괄호도 함께 바꾼다. 인용 [키] 도 마찬가지
      const re = new RegExp(`[(\\[]?(?:${names.join('|')})[)\\]]?`)
      if (re.test(out)) {
        out = out.replace(re, () => keep(one))
        continue
      }
      // 라벨 꼬리를 번호처럼 쓴 번역: \ref{fig:4} → "그림 4", \eqref{eq:2} → "식 (2)", \ref{sec:3} → "3절"
      const kind = key.includes(':') ? key.split(':')[0].toLowerCase() : ''
      const words = KIND_WORDS[kind] || ANY_WORDS
      if (/^[A-Za-z0-9.-]+$/.test(short)) {
        const t = escapeRe(short)
        const before = new RegExp(`(${words})(\\s*)\\(?\\s*${t}\\s*\\)?(?![0-9A-Za-z])`)
        const after = new RegExp(`(?<![0-9A-Za-z.-])${t}(\\s*)(${AFTER_WORDS})`)
        if (before.test(out)) {
          out = out.replace(before, (_m, w, sp) => `${w}${sp || ' '}${keep(one)}`)
          continue
        }
        if ((kind === 'sec' || !kind) && after.test(out)) {
          out = out.replace(after, (_m, sp, w) => `${keep(one)}${sp}${w}`)
          continue
        }
      }
      left.push(one)
    }
  }
  // 남은 것: 모델이 짐작한 번호를 순서대로 \ref 로 (남은 수와 번호 자리 수가 같을 때만)
  if (left.length) {
    const spot = new RegExp(
      `(?:(${ANY_WORDS})(\\s*)\\(?(?:${NUM})\\)?(?![0-9A-Za-z]))|(?:(?<![0-9A-Za-z.\\u0001-])(?:${NUM})(\\s*)(${AFTER_WORDS}))`,
      'g'
    )
    const found = out.match(spot) || []
    if (found.length === left.length) {
      let i = 0
      out = out.replace(spot, (_m, w, sp, sp2, w2) =>
        w != null ? `${w}${sp || ' '}${keep(left[i++])}` : `${keep(left[i++])}${sp2}${w2}`
      )
    }
  }
  return out
}

// 라벨 앞머리 → 번역에서 그 번호 앞에 오는 말 (해석 패널 web ref-numbers.ts 와 같은 규칙)
const KIND_WORDS = {
  fig: '그림|Fig\\.?|Figure',
  tab: '표|Table',
  eq: '수식|식|Eq\\.?|Equation',
  alg: '알고리즘|Algorithm',
  sec: '절|장|Section',
  app: '부록|Appendix',
}
const ANY_WORDS = Object.values(KIND_WORDS).join('|')
const AFTER_WORDS = '절|장'
const NUM = '[0-9]+(?:\\.[0-9]+)*|[IVX]+(?:-[A-Z](?:\\.[0-9]+)?)?|[A-Z](?:\\.[0-9]+)?'

/** 원고 문장 match 를 번역 tr 로: 구조(앞 \item·\STATE, \label, 문장 뒤 닫는 괄호)는 그대로 둔다 */
function replacementFor(match, tr, escape) {
  if (!escape) return tr
  let body = match
  let tail = ''
  const close = closeAt(match)
  if (close.at >= 0) {
    body = match.slice(0, close.at)
    tail = match.slice(close.at)
    if (closeAt(tail.slice(1)).depth < 0) return null // 뒤에도 짝이 안 맞는 괄호: 건드리지 않는다
  } else if (close.depth !== 0) {
    return null // 문장 안에서 열고 닫지 않은 괄호: 건드리지 않는다
  }
  const lead = body.match(KEEP_LEAD)?.[0] ?? ''
  const labels = (body.match(LABEL_RE) || []).join('')
  // 번역에 남은 참조 이름은 명령으로, 나머지 글은 LaTeX 특수문자 처리
  const kept = []
  const keep = s => `\u0001${kept.push(s) - 1}\u0001`
  let text = restoreRefs(body, tr.replace(/\\([&%#_{}$])/g, (_, c) => (c === '$' ? '\\$' : c)), keep)
  text = keepSourceCommands(body, text, keep)
  text = escapeTex(text).replace(/\u0001(\d+)\u0001/g, (_, i) => kept[Number(i)])
  return `${lead}${text}${labels}${tail}`
}

// 번역에 원고 명령이 그대로 남은 것(예: \\hyperref[sec:protocol]{부록}): 원고에도 있는 명령이면 명령으로 살린다
const CMD_IN_TR = /\\([A-Za-z]+)\*?((?:\[[^\]]*\])*)(?:\{([^{}]*)\})?/g
function keepSourceCommands(source, text, keep) {
  return text.replace(CMD_IN_TR, (m, name, opts, arg) => {
    const head = m.slice(0, m.length - (arg != null ? arg.length + 2 : 0))
    if (!source.includes(head) || !new RegExp(`\\\\${name}(?![A-Za-z])`).test(source)) return m
    return arg != null ? `${keep(`${head}{`)}${arg}${keep('}')}` : keep(head)
  })
}

function replaceIn(text, translations, escape) {
  let out = text
  let count = 0
  // 긴 문장부터: 짧은 문장이 긴 문장 안에서 먼저 바뀌지 않게
  const keys = [...translations.keys()].sort((a, b) => b.length - a.length)
  for (const key of keys) {
    const tr = translations.get(key)
    // 설정 줄이 문장으로 잘못 잡혔거나, 번역에 한글이 없으면(그대로 옮긴 것) 바꾸지 않는다
    if (PREAMBLE.test(key) || FRONT_MATTER.test(key) || IMAGE_ARG.test(key) || !HANGUL.test(tr)) continue
    const re = new RegExp(key.split(' ').map(escapeRe).join('\\s+'), 'g')
    out = out.replace(re, match => {
      const r = replacementFor(match, tr, escape)
      if (r == null) return match
      count++
      return r
    })
  }
  return { text: out, count }
}

/** \documentclass 바로 뒤에 kotex 를 넣는다 (이미 있으면 그대로) */
export function injectKotex(tex) {
  if (/\\usepackage(\[[^\]]*\])?\{[^}]*\b(kotex|xetexko|luatexko)\b/.test(tex)) return tex
  const m = tex.match(/\\documentclass(\[[^\]]*\])?\{[^}]*\}/)
  if (!m) return tex
  const at = m.index + m[0].length
  return `${tex.slice(0, at)}\n\\usepackage{kotex}${tex.slice(at)}`
}

async function exists(p) {
  try {
    await fsPromises.access(p)
    return true
  } catch {
    return false
  }
}

/**
 * compileDir 의 원고로 한글 PDF 를 만든다. runLatex(directory) 는 영문 컴파일과 같은 옵션으로 latexmk 를 돌린다.
 * @returns {Promise<boolean>} output-ko.pdf 를 만들었는지
 */
export async function buildKoreanPdf({ compileDir, rootResourcePath, resourceList, runLatex }) {
  const koPdf = Path.join(compileDir, KO_PDF)
  await fsPromises.rm(koPdf, { force: true })
  const readingPath = Path.join(compileDir, READING_FILE)
  if (!rootResourcePath || !(await exists(readingPath))) return false
  const translations = parseTranslations(await fsPromises.readFile(readingPath, 'utf8'))
  if (!translations.size) return false

  const koDir = Path.join(compileDir, KO_DIR)
  await fsPromises.rm(koDir, { recursive: true, force: true })
  try {
    let replaced = 0
    for (const resource of resourceList || []) {
      const rel = resource.path
      if (!rel || rel === READING_FILE || rel.startsWith(`${KO_DIR}/`)) continue
      const from = Path.join(compileDir, rel)
      const to = Path.join(koDir, rel)
      if (!from.startsWith(compileDir + Path.sep) || !(await exists(from))) continue
      await fsPromises.mkdir(Path.dirname(to), { recursive: true })
      if (SOURCE_RE.test(rel)) {
        const { text, count } = translateSource(await fsPromises.readFile(from, 'utf8'), translations, {
          latex: !MARKDOWN_RE.test(rel),
        })
        replaced += count
        await fsPromises.writeFile(to, text)
      } else {
        await fsPromises.copyFile(from, to)
      }
    }
    if (!replaced) return false

    let mainFile = rootResourcePath
    if (MARKDOWN_RE.test(rootResourcePath)) {
      ;({ mainFile } = await MarkdownManager.convertIfMarkdown(koDir, rootResourcePath, resourceList))
    }
    const mainPath = Path.join(koDir, mainFile)
    await fsPromises.writeFile(mainPath, injectKotex(await fsPromises.readFile(mainPath, 'utf8')))

    try {
      await runLatex(koDir)
    } catch (err) {
      // 일부 오류가 있어도 PDF 가 나왔으면 쓴다 (영문 컴파일과 같은 태도)
      logger.warn({ err, compileDir }, 'korean pdf: latex reported errors')
    }
    const pdf = Path.join(koDir, 'output.pdf')
    if (!(await exists(pdf))) return false
    await fsPromises.copyFile(pdf, koPdf)
    return true
  } catch (err) {
    logger.warn({ err, compileDir }, 'korean pdf: failed')
    return false
  } finally {
    await fsPromises.rm(koDir, { recursive: true, force: true })
  }
}

export default { buildKoreanPdf, parseTranslations, translateSource, injectKotex, escapeTex, KO_PDF }
