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
// \paperfigure{그림.pdf}{..} 처럼 그림 파일을 받는 명령이 문장으로 잡힌 것 (그림은 번역하지 않는다)
const IMAGE_ARG = /\{[\w./-]+\.(pdf|png|jpe?g|eps|svg)\}/i

// 그림·표는 번역하지 않는다 (그림 안 글자, 표 칸, 캡션은 원문 그대로: 배치도 영문 PDF 와 같게)
const FLOAT_RE =
  /\\begin\{(figure\*?|table\*?|sidewaysfigure|sidewaystable|wrapfigure|wraptable|tikzpicture)\}[\s\S]*?\\end\{\1\}/g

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

function replaceIn(text, translations, escape) {
  let out = text
  let count = 0
  // 긴 문장부터: 짧은 문장이 긴 문장 안에서 먼저 바뀌지 않게
  const keys = [...translations.keys()].sort((a, b) => b.length - a.length)
  for (const key of keys) {
    const tr = translations.get(key)
    // 설정 줄이 문장으로 잘못 잡혔거나, 번역에 한글이 없으면(그대로 옮긴 것) 바꾸지 않는다
    if (PREAMBLE.test(key) || IMAGE_ARG.test(key) || !HANGUL.test(tr)) continue
    const re = new RegExp(key.split(' ').map(escapeRe).join('\\s+'), 'g')
    const replacement = escape ? escapeTex(tr) : tr
    out = out.replace(re, () => {
      count++
      return replacement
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
