// 프로젝트 안의 해석 파일(reading.md): 원고 문장마다 한국어 번역과 어려운 단어 뜻, 논문 단어 뜻.
// 순수 함수만 둔다 (읽기·쓰기는 ReadingFile.mjs).
//
// 모양:
//   <!-- paper-reading ... -->
//   # 논문 해석
//   ## 문장
//   > 원문 문장 (한 줄)
//
//   한국어 번역
//
//   - **어려운 단어**: 뜻
//
//   ## 단어
//   - **word**: 뜻
//
// 사람이 번역·뜻을 고쳐도 되고, 고친 것이 AI 결과보다 우선한다.

export const READING_PATH = '/reading.md'
export const MARKER = '<!-- paper-reading'
// 번역 방식이 바뀌면 올린다 (ai-gateway lib/prep.js TR_VERSION 과 같게).
// 머리말의 "번역 vN" 이 이보다 낮은 파일의 문장 번역은 버리고 새 방식으로 다시 만든다 (단어 뜻은 둔다)
export const TR_VERSION = 2
const VERSION_RE = /번역 v(\d+)/

const HEADER = [
  `${MARKER}: Overleaf 가 원고에서 자동으로 만든 해석입니다 (번역 v${TR_VERSION}).`,
  '  원고 문장(>)마다 한국어 번역과 어려운 단어 뜻을 두고, 원고가 바뀌면 바뀐 문장만 다시 만듭니다.',
  '  번역과 뜻은 직접 고쳐도 되고 고친 것을 그대로 씁니다. 원고에서 사라진 문장은 지워집니다. -->',
]

// 예전에 잘못 문장으로 잡힌 LaTeX 앞부분 설정은 버린다
const PREAMBLE =
  /\\(documentclass|usepackage|newcommand|renewcommand|newenvironment|begin\{document\})|\{[\w./-]+\.(pdf|png|jpe?g|eps|svg)\}/i

const ITEM_RE = /^- \*\*(.+?)\*\*: ?(.*)$/

export function normalize(s) {
  return String(s).replace(/\s+/g, ' ').trim()
}

/** reading.md 글 → {sentences: {문장: {tr, gl: [[단어, 뜻]]}}, words: {단어: 뜻}} */
export function parseReading(text) {
  const sentences = {}
  const words = {}
  let section = null
  let cur = null
  let tr = []
  const close = () => {
    if (cur != null) sentences[cur.key] = { tr: normalize(tr.join(' ')), gl: cur.gl }
    cur = null
    tr = []
  }
  let inComment = false
  const version = Number(String(text || '').slice(0, 400).match(VERSION_RE)?.[1] || 1)
  for (const raw of String(text || '').split(/\r?\n/)) {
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
      section = /단어|words/i.test(line) ? 'words' : /문장|sentences/i.test(line) ? 'sentences' : null
      continue
    }
    if (/^# /.test(line)) continue
    if (section === 'words') {
      const m = line.match(ITEM_RE)
      if (m && m[2].trim()) words[m[1].trim().toLowerCase()] = m[2].trim()
      continue
    }
    if (section !== 'sentences') continue
    if (line.startsWith('> ')) {
      close()
      const key = normalize(line.slice(2))
      if (key) cur = { key, gl: [] }
      continue
    }
    if (cur == null || !line.trim()) continue
    const m = line.match(ITEM_RE)
    if (m) {
      if (m[2].trim()) cur.gl.push([m[1].trim(), m[2].trim()])
    } else {
      tr.push(line.trim())
    }
  }
  close()
  // 예전 번역 방식의 파일: 문장 번역은 버린다 (다시 준비되면 새 머리말로 다시 쓴다)
  if (text && version < TR_VERSION) return { sentences: {}, words }
  return { sentences, words }
}

const oneLine = s => normalize(s)

/** {sentences, words} → reading.md 글. sentenceOrder 순서로 쓴다 */
export function renderReading({ sentences, words }, sentenceOrder) {
  const out = [...HEADER, '', '# 논문 해석', '', '## 문장', '']
  for (const key of sentenceOrder) {
    const s = sentences[key]
    if (!s) continue
    out.push(`> ${oneLine(key)}`, '')
    if (s.tr) out.push(oneLine(s.tr), '')
    if (s.gl?.length) {
      for (const [w, m] of s.gl) out.push(`- **${oneLine(w)}**: ${oneLine(m)}`)
      out.push('')
    }
  }
  out.push('## 단어', '')
  for (const w of Object.keys(words).sort()) {
    if (words[w]) out.push(`- **${w}**: ${oneLine(words[w])}`)
  }
  out.push('')
  return out.join('\n')
}

/**
 * 파일 내용과 AI 준비 결과를 합치고(파일 쪽이 우선), 원고에 없는 문장·단어는 뺀다.
 * docsText: reading.md 를 뺀 프로젝트 문서 전체 글.
 * @returns {{sentences, words, order: string[]}}
 */
export function mergeReading(file, prepared, docsText) {
  const text = normalize(docsText)
  const tokens = new Set(text.toLowerCase().match(/[a-z]{2,}/g) || [])
  const sentences = {}
  const pos = new Map()
  for (const src of [prepared?.sentences || {}, file?.sentences || {}]) {
    for (const [key, v] of Object.entries(src)) {
      const k = normalize(key)
      if (!k || PREAMBLE.test(k)) continue
      const at = text.indexOf(k)
      if (at < 0) continue
      pos.set(k, at)
      sentences[k] = { tr: v?.tr || '', gl: Array.isArray(v?.gl) ? v.gl : [] }
    }
  }
  const words = {}
  for (const src of [prepared?.words || {}, file?.words || {}]) {
    for (const [w, m] of Object.entries(src)) {
      const k = w.toLowerCase()
      if (tokens.has(k) && (m || !(k in words))) words[k] = m
    }
  }
  const order = Object.keys(sentences).sort((a, b) => pos.get(a) - pos.get(b))
  return { sentences, words, order }
}
