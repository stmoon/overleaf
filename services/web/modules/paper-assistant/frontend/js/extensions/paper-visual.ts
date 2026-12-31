// Visual 편집기를 PDF 처럼 (글·표·수식은 원고에서 직접 그리고, 그림만 컴파일된 PDF 에서 잘라 그린다):
//  - \cite{a,b}      → [1], [2]          (컴파일 결과 output.aux 의 \bibcite, 없으면 원고에 나온 순서)
//  - \ref / \eqref   → 8, (8), I, IV-D   (output.aux 의 \newlabel, 모르면 원래 모양)
//  - 번호 붙는 수식  → 줄마다 오른쪽 (n)  (원고 순서로 세고, \label 이 있으면 aux 번호에 맞춘다)
//  - table           → HTML 표 (booktabs·\hline·\multicolumn, 캡션 "Table I", 표 아래 글)
//  - figure          → 컴파일된 PDF 의 그 그림(캡션 포함)을 잘라 고해상도로 (util/pdf-figure.ts)
//                      PDF 가 없거나 자리를 못 찾으면 원고에 쓰인 그림 파일들 + "Fig. N. 캡션"
//  - algorithm       → 번호 매긴 줄, if/for/while 들여쓰기, 굵은 키워드
// 그린 것을 누르면 커서가 들어가 LaTeX 원문을 고칠 수 있다.
// Overleaf 본체의 visual/paper-visual-hooks.ts 에 함수를 넣어 연결한다.
import { manuscriptColumnTypes } from '../util/column-types'
import { EditorState, Extension, Prec, StateEffect, StateField, Text } from '@codemirror/state'
import { Decoration, DecorationSet, EditorView, ViewPlugin, WidgetType } from '@codemirror/view'
import { isVisualState, toggleVisualEffect } from '@/features/source-editor/extensions/visual/visual'
import { paperVisualHooks } from '@/features/source-editor/extensions/visual/paper-visual-hooks'
import { previewByPathFacet } from '@/features/source-editor/extensions/file-preview'
import { GraphicsWidget } from '@/features/source-editor/extensions/visual/visual-widgets/graphics'
import { compileInfo, findProjectFile, onCompileInfo, projectFilesVersion } from '../util/compile-info'
import { LatexContext, latexToHtml, matchBrace, readArgs, setLatexHtml } from '../util/latex-html'
import { INCLUDE_THEME, renderInclude } from '../util/include-render'
import {
  getOpenPath,
  manuscriptRoot,
  manuscriptStyles,
  manuscriptText,
  manuscriptVersion,
  onNumbering,
} from '../util/paper-numbering'
import { DocStyle, TitleItem, deriveStyle, formatCite } from '../util/doc-style'
import { figureSyncLines, macroSyncLines } from '../util/figure-crop'
import { manuscriptMathMacros } from '../util/math-macros'
import { FigureLocation, locateFigure, renderFigure } from '../util/pdf-figure'

// ---- 컴파일 결과(output.aux)의 번호 ----

let bibNumbers: Map<string, string> | null = null
let labelNumbers: Map<string, string> | null = null
let auxFor = ''
let auxVersion = 0
const auxListeners = new Set<() => void>()

/** 컴파일 결과(output.aux)의 번호를 새로 읽으면 (해석 패널이 번역의 그림·표 번호를 다시 맞춘다) */
export function onAux(fn: () => void) {
  auxListeners.add(fn)
  return () => {
    auxListeners.delete(fn)
  }
}

/** \bibcite / \newlabel{key}{{번호}{쪽}...} 의 첫 인자 (\relax 같은 꾸밈은 벗긴다) */
export function parseAux(aux: string) {
  const bib = new Map<string, string>()
  const labels = new Map<string, string>()
  const re = /\\(bibcite|newlabel)\{([^}]+)\}\{/g
  let m: RegExpExecArray | null
  while ((m = re.exec(aux))) {
    const open = m.index + m[0].length - 1
    const close = matchBrace(aux, open)
    if (close < 0) continue
    let value = aux.slice(open + 1, close)
    // 첫 인자가 {..} 로 싸여 있으면 그 안쪽 ({{8}{4}...} 또는 natbib {{1}{2010}..})
    if (value.startsWith('{')) {
      const end = matchBrace(value, 0)
      if (end > 0) value = value.slice(1, end)
    }
    value = value
      .replace(/\\(relax|upshape|normalfont|itshape|scshape)\b/g, '')
      .replace(/[{}]/g, '')
      .trim()
    ;(m[1] === 'bibcite' ? bib : labels).set(m[2].trim(), value)
  }
  return { bib, labels }
}

async function loadAux() {
  const info = compileInfo()
  if (!info || auxFor === info.pdfUrl) return false
  auxFor = info.pdfUrl
  try {
    const url = info.auxUrl || info.pdfUrl.replace(/output\.pdf(?=$|\?)/, 'output.aux')
    const res = await fetch(url, { credentials: 'same-origin' })
    if (!res.ok) throw new Error(String(res.status))
    const { bib, labels } = parseAux(await res.text())
    bibNumbers = bib.size ? bib : null
    labelNumbers = labels
  } catch {
    bibNumbers = null
    labelNumbers = null
  }
  auxVersion++
  auxListeners.forEach(fn => fn())
  return true
}

const docOrder = new WeakMap<Text, Map<string, number>>()
function orderInDoc(doc: Text) {
  let map = docOrder.get(doc)
  if (!map) {
    map = new Map()
    const re = /\\[A-Za-z]*cite[A-Za-z]*\*?(?:\[[^\]]*\])*\{([^}]*)\}/g
    let m: RegExpExecArray | null
    const text = doc.toString()
    while ((m = re.exec(text))) {
      for (const k of m[1].split(',')) {
        const key = k.trim()
        if (key && !map.has(key)) map.set(key, map.size + 1)
      }
    }
    docOrder.set(doc, map)
  }
  return map
}

// ---- 클래스 파일·프리앰블의 모양 규칙 (util/doc-style) ----
let styleCache: { main: string; version: number; style: DocStyle } | null = null
/** 원고의 모양 규칙: 열린 문서에 \documentclass 가 있으면 그것, 아니면 루트 문서로 */
export function docStyle(doc: Text): DocStyle | null {
  const head = doc.sliceString(0, Math.min(doc.length, 20000))
  let main: string | null = /\\documentclass/.test(head) ? doc.toString() : null
  if (main == null) {
    const root = manuscriptRoot()
    main = root ? manuscriptText(root) : null
  }
  if (main == null) return null
  const version = manuscriptVersion()
  if (styleCache && styleCache.main === main && styleCache.version === version) return styleCache.style
  styleCache = { main, version, style: deriveStyle(main, manuscriptStyles()) }
  return styleCache.style
}

/** 인용 키들 → "[1], [2]" (클래스가 바꿨으면 그 모양: "(2~4)") */
export function citeLabelFor(doc: Text, keys: string[]) {
  const labels = keys.map(k =>
    bibNumbers ? bibNumbers.get(k) ?? '?' : String(orderInDoc(doc).get(k) ?? '?')
  )
  return formatCite(labels, docStyle(doc)?.cite ?? null)
}

/** \ref{key} 류 → 번호 글 (aux 를 아직 못 읽었으면 null) */
export function refLabelFor(command: string, key: string): string | null {
  if (!labelNumbers) return null
  const n = labelNumbers.get(key)
  if (n == null) return '??'
  if (command === '\\eqref') return `(${n})`
  if (command === '\\autoref' || command === '\\cref' || command === '\\Cref') {
    const kind = key.split(':')[0]
    const prefix: Record<string, string> = {
      fig: 'Fig.', tab: 'Table', eq: 'Eq.', sec: 'Section', alg: 'Algorithm', app: 'Appendix',
    }
    return prefix[kind] ? `${prefix[kind]} ${kind === 'eq' ? `(${n})` : n}` : n
  }
  return n
}

function latexContext(doc: Text): LatexContext {
  const style = docStyle(doc)
  return {
    citeSup: style?.cite?.sup,
    macros: style?.macros,
    cite: keys => citeLabelFor(doc, keys),
    ref: (command, key) => refLabelFor(command, key) ?? key,
  }
}

// ---- 수식 번호 ----

const NUMBERED_ENV = /\\begin\{(equation|align|gather|multline|eqnarray|flalign|alignat)(\*?)\}/g
const NESTED_ENV =
  /\\begin\{(cases|aligned|alignedat|split|gathered|array|[pbBvV]?matrix|smallmatrix|subarray)\}[\s\S]*?\\end\{\1\}/

/** 문서의 번호 붙는 수식들: 시작 위치 → 번호 글 */
const tagCache = new WeakMap<Text, { version: number; tags: Map<number, string[]> }>()
function equationTags(doc: Text) {
  const hit = tagCache.get(doc)
  if (hit && hit.version === auxVersion) return hit.tags
  const text = doc.toString()
  type Row = { at: number; n: number | null; label: string | null; tag: string | null }
  const rows: Row[] = []
  let counter = 0
  let m: RegExpExecArray | null
  NUMBERED_ENV.lastIndex = 0
  while ((m = NUMBERED_ENV.exec(text))) {
    const end = text.indexOf(`\\end{${m[1]}${m[2]}}`, m.index)
    if (end < 0) continue
    NUMBERED_ENV.lastIndex = end
    if (m[2] === '*') continue
    let body = text.slice(m.index + m[0].length, end)
    while (NESTED_ENV.test(body)) body = body.replace(NESTED_ENV, ' ')
    const lines = /^(equation|multline)$/.test(m[1]) ? [body] : body.split(/\\\\(?![A-Za-z])/)
    for (const line of lines) {
      if (!line.trim() && lines.length > 1) continue
      if (/\\(nonumber|notag)\b/.test(line)) continue
      const tag = line.match(/\\tag\*?\{([^}]*)\}/)?.[1] ?? null
      rows.push({
        at: m.index,
        n: tag ? null : ++counter,
        label: line.match(/\\label\{([^}]*)\}/)?.[1] ?? null,
        tag,
      })
    }
  }
  // \label 이 있는 수식은 aux 번호에 맞추고, 그 뒤 번호도 함께 옮긴다 (다른 파일의 수식 몫)
  let shift = 0
  let firstShift: number | null = null
  for (const r of rows) {
    const aux = r.label ? labelNumbers?.get(r.label) : undefined
    if (r.n == null) continue
    if (aux && /^\d+$/.test(aux)) {
      shift = Number(aux) - r.n // r.n 은 아직 문서 안에서 센 번호
      if (firstShift == null) firstShift = shift
    }
    r.n += shift
  }
  // 첫 \label 앞의 수식들도 같은 만큼 옮긴다
  if (firstShift) {
    for (const r of rows) {
      if (r.label && /^\d+$/.test(labelNumbers?.get(r.label) || '')) break
      if (r.n != null) r.n += firstShift
    }
  }
  const tags = new Map<number, string[]>()
  for (const r of rows) {
    const aux = r.label ? labelNumbers?.get(r.label) : undefined
    const t = r.tag ?? (aux && !/^\d+$/.test(aux) ? aux : String(r.n))
    tags.set(r.at, [...(tags.get(r.at) || []), t])
  }
  tagCache.set(doc, { version: auxVersion, tags })
  return tags
}

/** 환경 글에 줄마다 \tag{n} 을 넣는다 (\nonumber·\notag·\tag 가 있는 줄은 건너뜀) */
export function tagRows(content: string, tags: string[]) {
  const m = content.match(/^\\begin\{(\w+)\}/)
  const endTag = m ? `\\end{${m[1]}}` : ''
  const endAt = endTag ? content.lastIndexOf(endTag) : -1
  if (!m || endAt < 0) return null
  const start = m[0].length
  const body = content.slice(start, endAt)
  // 안쪽 환경(cases 등)의 \\ 는 줄 나눔이 아니다: 같은 길이로 가려 놓고 위치를 찾는다
  let masked = body
  for (;;) {
    const x = masked.match(NESTED_ENV)
    if (!x) break
    masked = masked.slice(0, x.index) + ' '.repeat(x[0].length) + masked.slice(x.index! + x[0].length)
  }
  const single = /^(equation|multline)$/.test(m[1])
  const cuts: number[] = []
  if (!single) {
    const re = /\\\\(?![A-Za-z])/g
    let c: RegExpExecArray | null
    while ((c = re.exec(masked))) cuts.push(c.index)
  }
  cuts.push(body.length)
  let out = ''
  let last = 0
  let k = 0
  for (const cut of cuts) {
    const row = body.slice(last, cut)
    const numbered = !/\\(nonumber|notag|tag)\b/.test(row) && (row.trim() || cuts.length === 1)
    out += row
    if (numbered && k < tags.length) out += ` \\tag{${tags[k++]}}`
    else if (/\\tag\b/.test(row)) k++
    out += body.slice(cut, cut === body.length ? cut : cut + 2)
    last = cut === body.length ? cut : cut + 2
  }
  return content.slice(0, start) + out + content.slice(endAt)
}

function equationMath(state: EditorState, envFrom: number, content: string) {
  if (!/^\\begin\{(equation|align|gather|multline|eqnarray|flalign|alignat)\}/.test(content)) return null
  const tags = equationTags(state.doc).get(envFrom)
  return tags?.length ? tagRows(content, tags) : null
}

// ---- 표·그림·알고리즘 공통 ----

function captionOf(src: string) {
  const at = src.search(/\\caption\b/)
  if (at < 0) return null
  const { args } = readArgs(src, at + '\\caption'.length, 1)
  return args[0] ?? null
}

/** 환경의 번호: \label 이 있으면 aux 의 번호, 없으면 문서 안 순서 */
function floatNumber(doc: Text, name: string, from: number, src: string) {
  const label = src.match(/\\label\{([^}]*)\}/)?.[1]
  const aux = label ? labelNumbers?.get(label) : undefined
  if (aux) return aux
  const before = doc.sliceString(0, from)
  const re = new RegExp(`\\\\begin\\{${name}\\*?\\}`, 'g')
  // \paperfigure{그림.pdf}{..} 같은 그림 명령도 그림 번호를 쓴다
  const macros = name === 'figure' ? layoutBlocks(doc).filter(b => b.kind === 'figure' && b.from < from).length : 0
  return String((before.match(re) || []).length + macros + 1)
}

const uncomment = (s: string) => s.replace(/(^|[^\\])%.*$/gm, '$1')

abstract class PaperBlockWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly number: string,
    readonly version: string
  ) {
    super()
  }

  eq(other: PaperBlockWidget) {
    return (
      other.constructor === this.constructor &&
      other.src === this.src &&
      other.number === this.number &&
      other.version === this.version
    )
  }

  ignoreEvent() {
    return false // 누르면 편집기가 커서를 넣어 원문을 보여 준다
  }

  box() {
    const el = document.createElement('div')
    el.className = 'paper-block'
    el.title = '누르면 LaTeX 원문을 고칠 수 있습니다'
    el.style.cssText =
      'margin:10px auto;padding:12px 16px;max-width:760px;border-radius:6px;background:#fff;color:#111;' +
      'font-family:"Times New Roman",Times,serif;font-size:15px;line-height:1.45;cursor:text;white-space:normal'
    return el
  }
}

// ---- 표 ----

type Cell = { src: string; span: number; align: string }
type Row = { cells: Cell[]; ruleAbove: number; ruleBelow: number }

/** 중괄호·수식 밖의 구분자(sep, 글 맨 앞에서 맞춰 봄)로만 나눈다 */
export function splitTop(text: string, sep: RegExp) {
  const out: string[] = []
  let depth = 0
  let inMath = false
  let last = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (depth === 0 && !inMath) {
      const m = text.slice(i, i + 40).match(sep)
      if (m && m.index === 0) {
        out.push(text.slice(last, i))
        i += m[0].length - 1
        last = i + 1
        continue
      }
    }
    if (c === '\\') {
      i++
      continue
    }
    if (c === '{') depth++
    else if (c === '}') depth--
    else if (c === '$') inMath = !inMath
  }
  out.push(text.slice(last))
  return out
}

/** 열 정렬: @{..} !{..} >{..} <{..} 는 (안에 중괄호가 있어도) 통째로 건너뛴다 */
export function columnAligns(spec: string) {
  const out: string[] = []
  const s = spec
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if ('@!><'.includes(c)) {
      let j = i + 1
      while (s[j] === ' ') j++
      if (s[j] === '{') i = Math.max(i, matchBrace(s, j))
      continue
    }
    if (c === '*') {
      // *{n}{열들}
      const a = readArgs(s, i + 1, 2)
      if (a.args.length === 2) {
        const inner = columnAligns(a.args[1])
        for (let n = 0; n < Number(a.args[0]); n++) out.push(...inner)
        i = a.end - 1
      }
      continue
    }
    if (c === '\\') {
      // \extracolsep 같은 명령 이름은 열이 아니다
      while (/[A-Za-z]/.test(s[i + 1] || '')) i++
      continue
    }
    if (c === 'l') out.push('left')
    else if (c === 'c' || c === 'S') out.push('center')
    else if (c === 'r' || c === 'R') out.push('right')
    else if (c === 'L' || c === 'C') out.push(c === 'L' ? 'left' : 'center')
    else if ('pmbX'.includes(c)) {
      // 폭이 정해진 열: 줄바꿈 허용 (justify 로 표시)
      out.push('justify')
      let j = i + 1
      while (s[j] === ' ') j++
      if (s[j] === '{') i = Math.max(i, matchBrace(s, j))
    } else if (c === '{') {
      // 모르는 묶음은 건너뛴다
      i = Math.max(i, matchBrace(s, i))
    }
  }
  return out
}

const RULES: [RegExp, number][] = [
  [/^\\toprule(\[[^\]]*\])?/, 2],
  [/^\\bottomrule(\[[^\]]*\])?/, 2],
  [/^\\midrule(\[[^\]]*\])?/, 1],
  [/^\\hline/, 1],
  [/^\\cmidrule(\([^)]*\))?\{[^}]*\}/, 0.6],
  [/^\\cline\{[^}]*\}/, 0.6],
  [/^\\addlinespace(\[[^\]]*\])?/, 0],
]

export function parseTabular(body: string, aligns: string[]): Row[] {
  const rows: Row[] = []
  let pendingRule = 0
  for (let raw of splitTop(uncomment(body), /^\\\\(\[[^\]]*\])?/)) {
    // 줄 앞의 선들
    let rule = pendingRule
    pendingRule = 0
    for (;;) {
      raw = raw.trimStart()
      const r = RULES.find(([re]) => re.test(raw))
      if (!r) break
      rule = Math.max(rule, r[1])
      raw = raw.replace(r[0], '')
    }
    if (!raw.trim()) {
      // 선만 있는 조각: 앞 줄의 아래 선
      if (rows.length && rule) {
        const prev = rows[rows.length - 1]
        prev.ruleBelow = Math.max(prev.ruleBelow, rule)
      } else pendingRule = rule
      continue
    }
    const cells: Cell[] = []
    let col = 0
    for (const c of splitTop(raw, /^&/)) {
      let text = c.trim()
      let span = 1
      let align = aligns[col] || 'left'
      if (/^\\multicolumn\b/.test(text)) {
        // \multicolumn{n}{정렬}{글} (정렬 안에 @{} 같은 중괄호가 있어도)
        const { args } = readArgs(text, '\\multicolumn'.length, 3)
        if (args.length === 3) {
          span = Number(args[0]) || 1
          align = columnAligns(args[1])[0] || align
          text = args[2]
        }
      }
      const mr = text.match(/^\\multirow\s*\{[^}]*\}\s*\{[^}]*\}\s*/)
      if (mr) text = readArgs(text, mr[0].length, 1).args[0] ?? text
      cells.push({ src: text, span, align })
      col += span
    }
    rows.push({ cells, ruleAbove: rule, ruleBelow: 0 })
  }
  return rows
}

/** 표가 상자보다 넓으면 PDF 의 \resizebox 처럼 통째로 줄인다 (상자 폭이 바뀌면 다시) */
function fitTable(view: EditorView, frame: HTMLElement, table: HTMLElement) {
  let last = -1
  // eslint-disable-next-line prefer-const
  let ro: ResizeObserver
  const fit = () => {
    if (!frame.isConnected) {
      ro.disconnect()
      return
    }
    const avail = frame.clientWidth
    if (!avail || avail === last) return
    last = avail
    table.style.zoom = '1'
    const w = table.offsetWidth
    const z = w > avail ? Math.max(0.35, avail / w) : 1
    table.style.zoom = String(z)
    view.requestMeasure()
  }
  ro = new ResizeObserver(fit)
  requestAnimationFrame(() => {
    if (frame.isConnected) ro.observe(frame)
    fit()
  })
}

const ruleCss = (w: number) =>
  w >= 2 ? '1.6px solid #111' : w >= 1 ? '0.8px solid #111' : w > 0 ? '0.5px solid #555' : ''

class TableWidget extends PaperBlockWidget {
  toDOM(view: EditorView) {
    const el = this.box()
    const ctx = latexContext(view.state.doc)
    const src = uncomment(this.src)
    // 캡션 (IEEE 처럼 표 위)
    const head = document.createElement('div')
    head.style.cssText = 'text-align:center;margin-bottom:8px'
    const label = document.createElement('div')
    label.style.cssText = 'font-variant:small-caps;letter-spacing:.04em'
    label.textContent = `Table ${this.number}`
    head.append(label)
    const caption = captionOf(src)
    if (caption) {
      const c = document.createElement('div')
      setLatexHtml(c, caption, ctx)
      head.append(c)
    }
    el.append(head)

    const m = src.match(/\\begin\{(tabularx|tabular\*|tabular|longtable|tabulary)\}/)
    if (!m) {
      const note = document.createElement('div')
      note.textContent = '표(tabular)를 찾지 못했습니다. 눌러서 원문을 보세요.'
      el.append(note)
      return el
    }
    const name = m[1]
    let at = m.index! + m[0].length
    if (name !== 'tabular' && name !== 'longtable') at = readArgs(src, at, 1).end // 폭 인자
    const { args, end } = readArgs(src, at, 1)
    const aligns = columnAligns(args[0] || '')
    const closeTag = `\\end{${name}}`
    const close = src.indexOf(closeTag, end)
    const rows = parseTabular(src.slice(end, close < 0 ? undefined : close), aligns)

    // PDF 처럼: l·c·r 열은 줄바꿈하지 않고, 넓은 표는 글자를 줄여(축소) 한 폭에 맞춘다
    const table = document.createElement('table')
    table.style.cssText = 'border-collapse:collapse;margin:0 auto;font-size:13px;line-height:1.3'
    for (const r of rows) {
      const tr = document.createElement('tr')
      for (const cell of r.cells) {
        const td = document.createElement('td')
        if (cell.span > 1) td.colSpan = cell.span
        const wrap = cell.align === 'justify'
        td.style.cssText =
          `padding:2px 7px;text-align:${wrap ? 'left' : cell.align};vertical-align:top;` +
          (wrap ? 'min-width:7em' : 'white-space:nowrap')
        if (r.ruleAbove) td.style.borderTop = ruleCss(r.ruleAbove)
        if (r.ruleBelow) td.style.borderBottom = ruleCss(r.ruleBelow)
        setLatexHtml(td, cell.src, ctx)
        tr.append(td)
      }
      table.append(tr)
    }
    const frame = document.createElement('div')
    frame.className = 'paper-table-frame'
    frame.style.cssText = 'overflow:hidden'
    frame.append(table)
    el.append(frame)
    fitTable(view, frame, table)

    // 표 아래 글 (Note: ..., tablenotes)
    const after = close >= 0 ? src.slice(close + closeTag.length) : ''
    const notes = after
      .replace(/\\end\{table\*?\}[\s\S]*$/, '')
      .replace(/\\(caption|label)\b(\[[^\]]*\])?\{[^}]*\}/g, '')
      .replace(/\\(begin|end)\{(tablenotes|threeparttable|center|minipage)\}(\[[^\]]*\])?(\{[^}]*\})?/g, '')
      .replace(/\\item\b(\[[^\]]*\])?/g, ' ')
      .trim()
    if (notes) {
      const n = document.createElement('div')
      n.style.cssText = 'font-size:13px;margin:6px auto 0;max-width:640px;text-align:justify'
      setLatexHtml(n, notes, ctx)
      el.append(n)
    }
    return el
  }

  get estimatedHeight() {
    return 60 + this.src.split('\\\\').length * 24
  }
}

// ---- 그림 ----

const IMAGE_TOKEN = /[\w./-]+\.(pdf|png|jpe?g|eps|svg)\b/gi

function graphicsPaths(doc: Text) {
  const m = doc.toString().match(/\\graphicspath\s*\{((?:\s*\{[^}]*\})+)\s*\}/)
  return m ? [...m[1].matchAll(/\{([^}]*)\}/g)].map(x => x[1]) : []
}

/** 그림 원문 → 지난번 PDF 에서 잘라낸 크기(pt). 새 컴파일 뒤 다시 그리는 동안 같은 크기로 자리를 잡아 화면이 튀지 않게 한다 */
const lastCropSize = new Map<string, { w: number; h: number }>()
/** PDF 1pt 를 화면 몇 px 로 (IEEE 두 단 폭 figure* ≈ 상자 폭, 한 단 그림은 그 절반: PDF 와 같은 비율) */
const CROP_PX_PER_PT = 1.45
const figureCleanup = new WeakMap<HTMLElement, () => void>()

class FigureWidget extends PaperBlockWidget {
  constructor(
    src: string,
    number: string,
    version: string,
    /** SyncTeX 로 물어볼 줄 (위젯 첫 줄 기준 상대 줄) */
    readonly syncLines: number[] = figureSyncLines(src)
  ) {
    super(src, number, version)
  }

  eq(other: FigureWidget) {
    return super.eq(other) && other.syncLines.join(',') === this.syncLines.join(',')
  }

  toDOM(view: EditorView) {
    const el = this.box()
    const info = compileInfo()
    const size = info?.file ? lastCropSize.get(this.src) : undefined
    if (size) el.append(this.cropFrame(el, size))
    else this.drawFiles(el, view)
    if (info?.file) this.watch(el, view)
    return el
  }

  destroy(dom: HTMLElement) {
    figureCleanup.get(dom)?.()
    figureCleanup.delete(dom)
  }

  /** 잘라낸 PDF 를 담을 틀 (가로세로 비율을 미리 잡는다) */
  cropFrame(el: HTMLElement, size: { w: number; h: number }) {
    el.style.padding = '6px 8px'
    const frame = document.createElement('div')
    frame.className = 'paper-figure-crop'
    frame.style.cssText =
      `margin:0 auto;width:min(100%, ${Math.round(size.w * CROP_PX_PER_PT)}px);` +
      `aspect-ratio:${size.w.toFixed(2)} / ${size.h.toFixed(2)}`
    const canvas = document.createElement('canvas')
    canvas.style.cssText = 'display:block;width:100%;height:100%'
    frame.append(canvas)
    return frame
  }

  /** 화면에 가까워지면 PDF 에서 자리를 찾아 그린다 (못 찾으면 그림 파일 미리보기) */
  watch(el: HTMLElement, view: EditorView) {
    let alive = true
    let ro: ResizeObserver | null = null
    let timer = 0
    const io = new IntersectionObserver(
      entries => {
        if (!entries.some(e => e.isIntersecting)) return
        io.disconnect()
        this.drawCrop(el, view, () => alive).then(
          r => {
            if (r && alive) ro = r.observe(() => alive, t => (timer = t))
          },
          () => {}
        )
      },
      { root: view.scrollDOM, rootMargin: '600px 0px' }
    )
    io.observe(el)
    figureCleanup.set(el, () => {
      alive = false
      io.disconnect()
      ro?.disconnect()
      if (timer) window.clearTimeout(timer)
    })
  }

  async drawCrop(el: HTMLElement, view: EditorView, alive: () => boolean) {
    const fail = () => {
      lastCropSize.delete(this.src)
      if (!alive() || !el.querySelector('.paper-figure-crop')) return null
      el.replaceChildren()
      el.style.padding = '12px 16px'
      this.drawFiles(el, view)
      view.requestMeasure()
      return null
    }
    const info = compileInfo()
    if (!info?.file) return fail()
    let firstLine: number
    try {
      firstLine = view.state.doc.lineAt(view.posAtDOM(el)).number
    } catch {
      return fail()
    }
    // 캡션 뒤의 \label 이 그림 라벨이다 (앞의 것은 하위 그림일 수 있다). 번호의 하위 글자(3a)는 뗀다
    const label =
      (this.src.match(/\\caption\b[\s\S]*?\\label\{([^}]*)\}/) || this.src.match(/\\label\{([^}]*)\}/))?.[1]?.trim() ||
      null
    const number = /\\caption\b/.test(this.src) ? this.number.replace(/[a-z]+$/, '') : null
    let loc: FigureLocation | null = null
    try {
      loc = await locateFigure(info, firstLine, this.syncLines, label, number)
    } catch {
      loc = null
    }
    if (!alive()) return null
    if (!loc) return fail()
    const size = { w: loc.crop.x1 - loc.crop.x0, h: loc.crop.y1 - loc.crop.y0 }
    lastCropSize.set(this.src, size)
    // 자리 잡아 둔 틀이 있으면 그대로 쓰고 크기만 맞춘다
    const fresh = this.cropFrame(el, size)
    let frame = el.querySelector<HTMLElement>('.paper-figure-crop')
    if (frame) frame.style.cssText = fresh.style.cssText
    else el.replaceChildren((frame = fresh))
    view.requestMeasure()
    const canvas = frame.querySelector('canvas')!
    const box = frame
    const pixels = () => {
      const zoom = parseFloat(getComputedStyle(view.dom).getPropertyValue('--paper-zoom')) || 1
      const w = Math.max(box.getBoundingClientRect().width, box.offsetWidth * zoom)
      return Math.ceil(w * (window.devicePixelRatio || 1))
    }
    let drawn = pixels()
    try {
      await renderFigure(canvas, loc, drawn)
    } catch {
      return fail()
    }
    const current = loc
    return {
      // 확대·창 크기가 바뀌어 더 큰 해상도가 필요하면 다시 그린다
      observe: (ok: () => boolean, setTimer: (t: number) => void) => {
        let t = 0
        const ro = new ResizeObserver(() => {
          if (t) window.clearTimeout(t)
          setTimer(
            (t = window.setTimeout(() => {
              const need = pixels()
              if (!ok() || need <= drawn * 1.15) return
              drawn = need
              renderFigure(canvas, current, need).catch(() => {})
            }, 200))
          )
        })
        ro.observe(box)
        return ro
      },
    }
  }

  /** 원고에 쓰인 그림 파일들 + "Fig. N. 캡션" (PDF 가 없거나 자리를 못 찾을 때) */
  drawFiles(el: HTMLElement, view: EditorView) {
    const ctx = latexContext(view.state.doc)
    const preview = view.state.facet(previewByPathFacet)
    const prefixes = ['', ...graphicsPaths(view.state.doc)]
    const resolve = (p: string) => {
      for (const pre of prefixes) {
        const path = (pre + p).replace(/^\.\//, '')
        if (preview(path)) return path
      }
      // \graphicspath 가 다른 파일에 있으면: 프로젝트 안에서 같은 이름의 그림을 찾는다
      const found = findProjectFile(p)
      return found && preview(found) ? found : null
    }
    // \includegraphics{...} 와, 사용자 명령 안에 적힌 그림 파일 이름
    const files: string[] = []
    const src = uncomment(this.src)
    for (const m of src.matchAll(/\\includegraphics\*?(?:\[[^\]]*\])?\{([^}]*)\}/g)) {
      const p = resolve(m[1].trim())
      if (p && !files.includes(p)) files.push(p)
    }
    for (const m of src.matchAll(IMAGE_TOKEN)) {
      const p = resolve(m[0])
      if (p && !files.includes(p)) files.push(p)
    }
    const row = document.createElement('div')
    row.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;justify-content:center;align-items:flex-end'
    const per = Math.min(files.length, 4) || 1
    for (const f of files) {
      const cell = document.createElement('div')
      cell.style.cssText = `flex:1 1 ${Math.max(150, Math.floor(700 / per) - 10)}px;max-width:100%;min-width:0`
      cell.append(new GraphicsWidget(f, true, null).toDOM(view))
      row.append(cell)
    }
    if (!files.length) {
      const n = document.createElement('div')
      n.style.cssText = 'color:#6b7280;font:13px sans-serif;padding:12px'
      n.textContent = '그림 파일을 찾지 못했습니다. 눌러서 원문을 보세요.'
      row.append(n)
    }
    el.append(row)
    const c = document.createElement('div')
    c.style.cssText = 'margin-top:8px;font-size:14px;text-align:justify'
    const label = document.createElement('span')
    label.textContent = `Fig. ${this.number}. `
    const text = document.createElement('span')
    c.append(label, text)
    const caption = captionOf(src)
    if (caption) setLatexHtml(text, caption, ctx)
    el.append(c)
  }

  get estimatedHeight() {
    const size = lastCropSize.get(this.src)
    return size ? Math.round(size.h * CROP_PX_PER_PT) + 12 : 320
  }
}

// ---- 알고리즘 (algorithmic / algpseudocode) ----

const OPEN_BLOCK: Record<string, [string, string]> = {
  IF: ['if', 'then'], If: ['if', 'then'],
  FOR: ['for', 'do'], For: ['for', 'do'],
  FORALL: ['for all', 'do'], ForAll: ['for all', 'do'],
  WHILE: ['while', 'do'], While: ['while', 'do'],
  LOOP: ['loop', ''], Loop: ['loop', ''],
  REPEAT: ['repeat', ''], Repeat: ['repeat', ''],
  Function: ['function', ''], Procedure: ['procedure', ''],
}
const CLOSE_BLOCK: Record<string, string> = {
  ENDIF: 'end if', EndIf: 'end if', ENDFOR: 'end for', EndFor: 'end for',
  ENDWHILE: 'end while', EndWhile: 'end while', ENDLOOP: 'end loop', EndLoop: 'end loop',
  UNTIL: 'until', Until: 'until', EndFunction: 'end function', EndProcedure: 'end procedure',
}
const MIDDLE: Record<string, [string, string]> = {
  ELSE: ['else', ''], Else: ['else', ''], ELSIF: ['else if', 'then'], ElsIf: ['else if', 'then'],
}
const PLAIN: Record<string, string> = {
  STATE: '', State: '', STATEx: '', Statex: '', RETURN: 'return', Return: 'return',
  REQUIRE: 'Require:', Require: 'Require:', ENSURE: 'Ensure:', Ensure: 'Ensure:',
  INPUT: 'Input:', OUTPUT: 'Output:', PRINT: 'print',
}
const UNNUMBERED = /^(REQUIRE|Require|ENSURE|Ensure|INPUT|OUTPUT|STATEx|Statex)$/

class AlgorithmWidget extends PaperBlockWidget {
  toDOM(view: EditorView) {
    const el = this.box()
    el.style.padding = '0'
    const ctx = latexContext(view.state.doc)
    const src = uncomment(this.src)
    const head = document.createElement('div')
    head.style.cssText = 'border-top:1.6px solid #111;border-bottom:0.8px solid #111;padding:4px 10px'
    const b = document.createElement('b')
    b.textContent = `Algorithm ${this.number} `
    const cap = document.createElement('span')
    head.append(b, cap)
    const caption = captionOf(src)
    if (caption) setLatexHtml(cap, caption, ctx)
    el.append(head)

    const m = src.match(/\\begin\{algorithmic\}(\[[^\]]*\])?([\s\S]*?)\\end\{algorithmic\}/)
    const numbered = !!m?.[1] && m[1] !== '[0]'
    const list = document.createElement('div')
    list.style.cssText = `padding:4px 10px 6px ${numbered ? '2.8em' : '10px'};border-bottom:1.6px solid #111`
    const body = m ? m[2] : ''
    const marks: { name: string; at: number; end: number }[] = []
    const cmdRe = /\\([A-Za-z]+)\b/g
    let x: RegExpExecArray | null
    while ((x = cmdRe.exec(body))) {
      const name = x[1]
      if (name in OPEN_BLOCK || name in CLOSE_BLOCK || name in MIDDLE || name in PLAIN) {
        marks.push({ name, at: x.index, end: x.index + x[0].length })
      }
    }
    let depth = 0
    let n = 0
    marks.forEach((mk, i) => {
      const next = i + 1 < marks.length ? marks[i + 1].at : body.length
      const { name } = mk
      let rest = body.slice(mk.end, next)
      let cond = ''
      if (name in OPEN_BLOCK || name in MIDDLE || name === 'UNTIL' || name === 'Until') {
        const two = name === 'Function' || name === 'Procedure'
        const { args, end } = readArgs(rest, 0, two ? 2 : 1)
        cond = two ? `\\textsc{${args[0] || ''}}(${args[1] || ''})` : args[0] || ''
        rest = rest.slice(end)
      }
      let comment = ''
      const cm = rest.match(/\\(COMMENT|Comment)\s*\{/)
      if (cm) {
        const { args, end } = readArgs(rest, cm.index! + cm[0].length - 1, 1)
        comment = args[0] || ''
        rest = rest.slice(0, cm.index) + rest.slice(end)
      }
      if (name in CLOSE_BLOCK || name in MIDDLE) depth = Math.max(0, depth - 1)
      const line = document.createElement('div')
      line.style.cssText = `position:relative;padding-left:${depth * 1.4}em`
      if (numbered && !UNNUMBERED.test(name)) {
        const num = document.createElement('span')
        num.style.cssText = 'position:absolute;left:-2.4em;width:2em;text-align:right;font-size:12.5px'
        num.textContent = `${++n}:`
        line.append(num)
      }
      let latex: string
      if (name in OPEN_BLOCK) {
        const [kw, tail] = OPEN_BLOCK[name]
        latex = `\\textbf{${kw}} ${cond}${tail ? ` \\textbf{${tail}}` : ''} ${rest}`
      } else if (name in MIDDLE) {
        const [kw, tail] = MIDDLE[name]
        latex = `\\textbf{${kw}}${cond ? ` ${cond}` : ''}${tail && cond ? ` \\textbf{${tail}}` : ''} ${rest}`
      } else if (name in CLOSE_BLOCK) {
        latex = `\\textbf{${CLOSE_BLOCK[name]}}${cond ? ` ${cond}` : ''}`
      } else {
        const kw = PLAIN[name]
        latex = `${kw ? `\\textbf{${kw}} ` : ''}${rest}`
      }
      const text = document.createElement('span')
      setLatexHtml(text, latex.trim() + (comment ? ` ▷ ${comment}` : ''), ctx)
      line.append(text)
      list.append(line)
      if (name in OPEN_BLOCK || name in MIDDLE) depth++
    })
    el.append(list)
    return el
  }

  get estimatedHeight() {
    return 40 + (this.src.match(/\\(STATE|State|IF|If|FOR|For|WHILE|While|END\w*|End\w*|ELSE|Else)\b/g) || []).length * 22
  }
}

function floatWidget(state: EditorState, env: { name: string; from: number; to: number }) {
  const src = state.sliceDoc(env.from, env.to)
  const number = floatNumber(state.doc, env.name, env.from, src)
  const version = `${auxVersion}:${projectFilesVersion()}`
  if (env.name === 'table' && /\\begin\{(tabular|tabularx|tabular\*|longtable|tabulary)\}/.test(src)) {
    return new TableWidget(src, number, version)
  }
  if (env.name === 'figure') return new FigureWidget(src, number, version)
  if (env.name === 'algorithm' && /\\begin\{algorithmic\}/.test(src)) {
    return new AlgorithmWidget(src, number, version)
  }
  return null
}

// ---- 연결 ----

paperVisualHooks.citeLabel = (state: EditorState, keys: string[]) => citeLabelFor(state.doc, keys)
paperVisualHooks.citeSup = (state: EditorState) => !!docStyle(state.doc)?.cite?.sup
paperVisualHooks.refLabel = (_state: EditorState, command: string, key: string) =>
  refLabelFor(command, key)
paperVisualHooks.floatWidget = floatWidget
paperVisualHooks.equationMath = equationMath
paperVisualHooks.mathDefinitions = manuscriptMathMacros
paperVisualHooks.columnTypes = manuscriptColumnTypes

/** 새 컴파일 결과가 오면 aux 를 다시 읽고 장식을 다시 만든다 */
const refresher = ViewPlugin.fromClass(
  class {
    off: () => void
    constructor(readonly view: EditorView) {
      const offCompile = onCompileInfo(() => this.refresh())
      // 원고를 새로 받으면 \input 그림을 다시 그린다
      const offNumbering = onNumbering(() => this.view.dispatch({ selection: this.view.state.selection }))
      this.off = () => {
        offCompile()
        offNumbering()
      }
      window.setTimeout(() => this.refresh())
    }

    async refresh() {
      await loadAux()
      // Visual 장식은 선택이 바뀌는 트랜잭션에서 다시 만들어진다
      this.view.dispatch({ selection: this.view.state.selection })
    }

    destroy() {
      this.off()
    }
  }
)

// ---- 화면에 필요 없는 설정 줄·주석 줄, 그림 명령, 부록 ----
//  - \setlength \setcounter \renewcommand \Needspace \vspace \interlinepenalty=… 처럼 배치만 바꾸는 줄은 감춘다
//  - \paperfigure{그림.pdf}{캡션}{fig:..} 처럼 그림 파일을 받는 사용자 명령은 그림으로
//  - \appendix[제목] 은 "Appendix" 제목으로
// 커서가 그 줄에 들어가면 원문이 보인다.

const HIDE = new Set(
  (
    'label setlength addtolength settowidth setcounter addtocounter stepcounter refstepcounter renewcommand newcommand ' +
    'providecommand renewenvironment newenvironment def let Needspace needspace vspace vspace* vskip addvspace ' +
    'interlinepenalty clubpenalty widowpenalty displaywidowpenalty brokenpenalty looseness raggedbottom flushbottom ' +
    'balance IEEEpeerreviewmaketitle IEEEdisplaynontitleabstractindextext newpage clearpage cleardoublepage pagebreak ' +
    'nopagebreak enlargethispage smallskip medskip bigskip noindent captionsetup hyphenation linespread selectfont ' +
    'centering FloatBarrier suppressfloats vfill relax makeatletter makeatother appendix nocite bibliographystyle ' +
    'IEEEtriggeratref IEEEtriggercmd pagestyle thispagestyle'
  ).split(' ')
)
const CS_ARG = new Set('renewcommand newcommand providecommand def let setlength addtolength settowidth'.split(' '))
const IMAGE_ARG = /^[\w./-]+\.(pdf|png|jpe?g|eps|svg)$/i
const NOT_FIGURE = new Set(['includegraphics', 'input', 'include', 'graphicspath', 'url', 'href'])

type LayoutBlock = {
  from: number
  to: number
  kind: 'hide' | 'figure' | 'appendix' | 'include'
  src?: string
  title?: string
}

/** p(줄 안 첫 글자)부터 감출 명령만 이어지면 그 끝(줄 끝) 위치, 아니면 -1 */
function hideEnd(text: string, p: number) {
  let i = p
  let any = false
  for (;;) {
    while (text[i] === ' ' || text[i] === '\t') i++
    if (text[i] === '%') while (i < text.length && text[i] !== '\n') i++
    if (i >= text.length || text[i] === '\n') return any ? i : -1
    const m = /^\\([A-Za-z@]+\*?)/.exec(text.slice(i, i + 60))
    if (!m || !HIDE.has(m[1])) return -1
    // \appendix[제목] 은 감추지 않고 제목으로 그린다
    if (m[1] === 'appendix' && /^\s*\[/.test(text.slice(i + m[0].length, i + m[0].length + 5))) return -1
    any = true
    i += m[0].length
    let args = 0
    for (;;) {
      while (text[i] === ' ' || text[i] === '\t') i++
      if (text[i] === '{') {
        const e = matchBrace(text, i)
        if (e < 0) return -1
        i = e + 1
      } else if (text[i] === '[') {
        const e = text.indexOf(']', i)
        if (e < 0 || text.slice(i, e).includes('\n')) return -1
        i = e + 1
      } else if (text[i] === '=') {
        const v = /^=\s*[-+]?[\w.\\]+(\s*(plus|minus)\s*[-+]?[\w.\\]+)*/.exec(text.slice(i, i + 80))
        i += v ? v[0].length : 1
      } else if (CS_ARG.has(m[1]) && !args && text[i] === '\\') {
        i += /^\\([A-Za-z@]+|.)/.exec(text.slice(i))![0].length
      } else break
      args++
    }
  }
}

/** 줄 맨 앞의 그림 명령: \명령{..}{..}.. 중 하나가 그림 파일 이름이면 */
function figureMacro(text: string, p: number) {
  const m = /^\\([A-Za-z@]+)\*?/.exec(text.slice(p, p + 60))
  if (!m || NOT_FIGURE.has(m[1]) || HIDE.has(m[1])) return null
  const args: string[] = []
  let i = p + m[0].length
  for (let n = 0; n < 8; n++) {
    let j = i
    while (text[j] === ' ' || text[j] === '\t' || (text[j] === '\n' && text[j + 1] !== '\n')) j++
    if (text[j] === '[') {
      const e = text.indexOf(']', j)
      if (e < 0) break
      i = e + 1
      continue
    }
    if (text[j] !== '{') break
    const e = matchBrace(text, j)
    if (e < 0) break
    args.push(text.slice(j + 1, e))
    i = e + 1
  }
  const file = args.find(a => IMAGE_ARG.test(a.trim()))
  if (!file) return null
  const rest = /^[ \t]*(%[^\n]*)?(?=\n|$)/.exec(text.slice(i))
  if (!rest) return null
  const caption = args.filter(a => a !== file && /\s/.test(a.trim())).sort((a, b) => b.length - a.length)[0] || ''
  const label = args.find(a => /^[A-Za-z]+:[^\s{}]+$/.test(a.trim()))
  const src =
    `\\begin{figure}\\includegraphics{${file.trim()}}\\caption{${caption}}` +
    `${label ? `\\label{${label.trim()}}` : ''}\\end{figure}`
  return { to: i + rest[0].length, src }
}

const FLOATS = /\\begin\{(figure\*?|table\*?|algorithm\*?|equation\*?|align\*?|tikzpicture|verbatim|lstlisting)\}[\s\S]*?\\end\{\1\}/g

let layoutCache: { doc: Text; blocks: LayoutBlock[] } | null = null

/** 문서에서 감출 줄·그림 명령·부록 제목의 자리 (문서가 같으면 다시 찾지 않는다) */
export function layoutBlocks(doc: Text): LayoutBlock[] {
  if (layoutCache?.doc === doc) return layoutCache.blocks
  const text = doc.toString()
  const body = text.search(/\\begin\{document\}/)
  const start = body < 0 ? 0 : text.indexOf('\n', body) + 1
  const skip: [number, number][] = []
  for (const m of text.matchAll(FLOATS)) skip.push([m.index!, m.index! + m[0].length])
  const blocks: LayoutBlock[] = []
  let pos = start
  let k = 0
  while (pos < text.length) {
    const lineEnd = text.indexOf('\n', pos) < 0 ? text.length : text.indexOf('\n', pos)
    while (k < skip.length && skip[k][1] <= pos) k++
    const inFloat = k < skip.length && skip[k][0] <= pos
    let next = lineEnd + 1
    let p = pos
    while (text[p] === ' ' || text[p] === '\t') p++
    if (!inFloat && text[p] === '%') {
      // 주석만 있는 줄: PDF 에 나오지 않으니 감춘다 (커서가 들어가면 원문이 보인다)
      const last = blocks[blocks.length - 1]
      if (last && last.kind === 'hide' && last.to + 1 === pos) last.to = lineEnd
      else blocks.push({ from: pos, to: lineEnd, kind: 'hide' })
    } else if (!inFloat && text[p] === '\\' && !text.startsWith('\\end{document}', p)) {
      const inc = /^\\(input|include|subfile)\s*\{([^}\n]+)\}[ \t]*(%[^\n]*)?(?=\n|$)/.exec(text.slice(p, lineEnd + 1))
      const h = inc ? -1 : hideEnd(text, p)
      if (inc) {
        // \input 한 장절 파일: PDF 처럼 그 자리에 그린다
        blocks.push({ from: pos, to: p + inc[0].length, kind: 'include', src: inc[2] })
        next = p + inc[0].length + 1
      } else if (h >= 0) {
        const last = blocks[blocks.length - 1]
        // 붙어 있는 감출 줄들은 하나로
        if (last && last.kind === 'hide' && last.to + 1 === pos) last.to = h
        else blocks.push({ from: pos, to: h, kind: 'hide' })
        next = h + 1
      } else if (text.startsWith('\\appendix', p) && !/[A-Za-z]/.test(text[p + 9] || '')) {
        const t = /^\\appendix\s*\[([^\]\n]*)\]((\s*\\label\{[^}\n]*\})?)[ \t]*(%[^\n]*)?(?=\n|$)/.exec(text.slice(p))
        if (t) {
          blocks.push({ from: pos, to: p + t[0].length, kind: 'appendix', title: t[1] })
          next = p + t[0].length + 1
        }
      } else {
        const f = figureMacro(text, p)
        if (f) {
          blocks.push({ from: pos, to: f.to, kind: 'figure', src: f.src })
          next = f.to + 1
        }
      }
    }
    pos = next
  }
  layoutCache = { doc, blocks }
  return blocks
}

class AppendixWidget extends WidgetType {
  constructor(readonly title: string) {
    super()
  }

  eq(o: AppendixWidget) {
    return o.title === this.title
  }

  toDOM() {
    const el = document.createElement('div')
    el.style.cssText =
      'margin:14px 0 6px;text-align:center;font-family:"Times New Roman",Times,serif;font-size:1.15em;cursor:text'
    const a = document.createElement('div')
    a.style.cssText = 'font-variant:small-caps;letter-spacing:.05em'
    a.textContent = 'Appendix'
    const t = document.createElement('div')
    t.style.cssText = 'font-variant:small-caps'
    t.textContent = this.title
    el.append(a, t)
    return el
  }

  ignoreEvent() {
    return false
  }
}

class IncludeWidget extends WidgetType {
  constructor(
    readonly name: string,
    readonly fromPath: string | null,
    readonly version: string,
    readonly ctx: LatexContext
  ) {
    super()
  }

  eq(o: IncludeWidget) {
    return o.name === this.name && o.fromPath === this.fromPath && o.version === this.version
  }

  toDOM() {
    return renderInclude(this.name, this.fromPath, { ctx: this.ctx, hideEnd })
  }

  ignoreEvent() {
    return true
  }
}

const includeTheme = EditorView.baseTheme(INCLUDE_THEME)

// ---- 클래스가 다시 정의한 \maketitle: PDF 처럼 머리말·제목·저자·소속·핵심어 ----
class TitleWidget extends WidgetType {
  constructor(
    readonly items: TitleItem[],
    readonly header: [string, string] | null,
    readonly ctx: LatexContext,
    readonly key: string
  ) {
    super()
  }

  eq(o: TitleWidget) {
    return o.key === this.key
  }

  toDOM(view: EditorView) {
    const el = document.createElement('div')
    el.className = 'paper-title-block'
    const jump = (pos: number) => (e: MouseEvent) => {
      if (pos < 0) return
      e.preventDefault()
      view.dispatch({ selection: { anchor: Math.min(pos, view.state.doc.length) }, scrollIntoView: true })
      view.focus()
    }
    if (this.header) {
      const h = document.createElement('div')
      h.className = 'paper-title-header'
      for (const side of this.header) {
        const span = document.createElement('span')
        span.innerHTML = latexToHtml(side, this.ctx)
        h.append(span)
      }
      el.append(h)
    }
    for (const it of this.items) {
      if (it.kind === 'rule') {
        el.append(Object.assign(document.createElement('hr'), { className: 'paper-title-rule' }))
        continue
      }
      const row = document.createElement('div')
      row.className = `paper-title-field paper-title-${it.name}`
      row.style.textAlign = it.center ? 'center' : 'left'
      row.style.fontSize = `${it.size.toFixed(2)}em`
      if (it.bold) row.style.fontWeight = '700'
      row.title = '누르면 프리앰블의 그 줄로 (LaTeX 원문 고치기)'
      if (it.label) {
        const label = document.createElement('b')
        label.className = 'paper-title-label'
        label.textContent = it.label
        row.append(label)
      }
      const value = document.createElement('span')
      value.innerHTML = latexToHtml(it.value, this.ctx)
      row.append(value)
      row.addEventListener('mousedown', jump(it.pos))
      el.append(row)
    }
    return el
  }

  ignoreEvent() {
    return true
  }
}

/** 줄 맨 앞에서 시작해 줄 끝에서 끝나는 사용자 명령 한 덩어리 (\guide{…} 안내문 문단 등) */
class MacroParagraphWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly ctx: LatexContext,
    readonly key: string
  ) {
    super()
  }

  eq(o: MacroParagraphWidget) {
    return o.src === this.src && o.key === this.key
  }

  toDOM() {
    const el = document.createElement('div')
    el.className = 'paper-macro-paragraph'
    el.innerHTML = latexToHtml(this.src, this.ctx)
    return el
  }

  ignoreEvent() {
    return false
  }
}

/** 본문에서 줄 맨 앞 \명령{…} 이 줄 끝까지인 덩어리들 (style.macros 에 있는 한 인자 명령만) */
function macroParagraphs(text: string, macros: Record<string, { n: number }>) {
  const out: { from: number; to: number }[] = []
  const body = text.search(/\\begin\{document\}/)
  if (body < 0) return out
  const re = /^[ \t]*\\([A-Za-z]+)\s*\{/gm
  re.lastIndex = body
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    if (macros[m[1]]?.n !== 1) continue
    const open = m.index + m[0].length - 1
    const close = matchBrace(text, open)
    if (close < 0) continue
    const rest = /^[ \t]*(%[^\n]*)?(?=\n|$)/.exec(text.slice(close + 1))
    if (!rest) continue
    out.push({ from: m.index, to: close + 1 + rest[0].length })
    re.lastIndex = close + 1
  }
  return out
}

/** \maketitle 줄 (앞의 빈 줄까지, Overleaf 본래 제목 위젯과 같은 범위) */
function maketitleRange(state: EditorState) {
  const text = state.doc.toString()
  const body = text.search(/\\begin\{document\}/)
  if (body < 0) return null
  const re = /^[ \t]*\\maketitle\b[^\n]*$/m
  const m = re.exec(text.slice(body))
  if (!m) return null
  const at = body + m.index
  let line = state.doc.lineAt(at)
  const to = line.to
  while (line.number > 1) {
    const prev = state.doc.line(line.number - 1)
    if (prev.text.trim()) break
    line = prev
  }
  return { from: line.from, to }
}

function buildLayout(state: EditorState): DecorationSet {
  if (!isVisualState(state)) return Decoration.none
  const sel = state.selection.ranges
  const touched = (from: number, to: number) => sel.some(r => r.to >= from && r.from <= to)
  const version = `${auxVersion}:${projectFilesVersion()}`
  const out = []
  for (const b of layoutBlocks(state.doc)) {
    if (b.to <= b.from || touched(b.from, b.to)) continue
    if (b.kind === 'hide') out.push(Decoration.replace({ block: true }).range(b.from, b.to))
    else if (b.kind === 'include') {
      const widget = new IncludeWidget(b.src!, getOpenPath(), `${version}:${manuscriptVersion()}`, latexContext(state.doc))
      out.push(Decoration.replace({ block: true, widget }).range(b.from, b.to))
    } else if (b.kind === 'appendix') {
      out.push(Decoration.replace({ block: true, widget: new AppendixWidget(b.title || '') }).range(b.from, b.to))
    } else {
      const number = floatNumber(state.doc, 'figure', b.from, b.src!)
      const lines = macroSyncLines(state.sliceDoc(b.from, b.to))
      out.push(
        Decoration.replace({ block: true, widget: new FigureWidget(b.src!, number, version, lines) }).range(
          b.from,
          b.to
        )
      )
    }
  }
  // 클래스·프리앰블 규칙: \maketitle 제목부, 줄 하나를 차지하는 \guide{…} 같은 사용자 명령
  const style = docStyle(state.doc)
  if (style) {
    const ctx = latexContext(state.doc)
    const key = `${version}:${manuscriptVersion()}`
    if (style.title) {
      // 프리앰블부터 \maketitle 줄까지를 PDF 의 제목부 하나로 그린다.
      // 커서가 프리앰블 글 안(첫 글자 뒤 ~ \begin{document} 앞)에 있을 때만 원문을 보인다:
      // Overleaf 는 문서를 열면 커서를 0 이나 \maketitle 안에 두므로 그 자리는 원문을 펼치는 이유가 아니다
      const r = maketitleRange(state)
      const begin = state.doc.toString().search(/\\begin\{document\}/)
      const editing = sel.some(x => x.to > 0 && x.from < begin)
      if (r && begin >= 0 && !editing) {
        r.from = 0
        const widget = new TitleWidget(style.title, style.header, ctx, `${key}:${JSON.stringify(style.title)}`)
        out.push(Decoration.replace({ block: true, widget }).range(r.from, r.to))
      }
    }
    for (const r of macroParagraphs(state.doc.toString(), style.macros)) {
      if (touched(r.from, r.to)) continue
      const src = state.sliceDoc(r.from, r.to)
      // 펼쳐서 아무것도 안 남으면 (예: [guide] 옵션이 없을 때의 \guide) 감춘다
      if (!latexToHtml(src, ctx).replace(/<[^>]+>/g, '').trim()) {
        out.push(Decoration.replace({ block: true }).range(r.from, r.to))
      } else {
        out.push(Decoration.replace({ block: true, widget: new MacroParagraphWidget(src, ctx, key) }).range(r.from, r.to))
      }
    }
  }
  return Decoration.set(out, true)
}

const layoutField = StateField.define<DecorationSet>({
  create: buildLayout,
  update(value, tr) {
    if (tr.docChanged || tr.selection || tr.effects.some(e => e.is(toggleVisualEffect))) return buildLayout(tr.state)
    return value
  },
  provide: f => [Prec.highest(EditorView.decorations.from(f)), EditorView.atomicRanges.of(view => view.state.field(f))],
})


// ---- 넓은 화면(전체 화면, 왼쪽 탭 닫음)에서 Visual 을 폭에 맞게 키운다 ----
//  Overleaf Visual 은 한 줄 최대 95글자라 화면이 넓으면 가운데 좁은 띠로만 보인다.
//  기본 글자(12px)로 95글자 폭이 본문 폭(양옆 8% 여백)보다 좁으면, 그 비율만큼 글자와 그림·표·알고리즘을 키운다.
//  사용자 글자 크기(Ctrl +/−)는 그 위에 곱해진다. 나란히 보기처럼 좁을 때는 1배 그대로다.
const BASE_FONT = 12
const MAX_FIT = 2.4
const fitEffect = StateEffect.define<{ fit: number; zoom: number }>()
const fitField = StateField.define<{ fit: number; zoom: number }>({
  create: () => ({ fit: 1, zoom: 1 }),
  update(value, tr) {
    for (const e of tr.effects) if (e.is(fitEffect)) return e.value
    return value
  },
  provide: f =>
    EditorView.editorAttributes.compute([f], (state): Record<string, string> => {
      const { fit, zoom } = state.field(f)
      if (fit === 1 && zoom === 1) return {}
      return {
        style: `--visual-font-size: calc(var(--font-size) * ${(1.15 * fit).toFixed(3)}); --paper-zoom: ${zoom.toFixed(3)}`,
      }
    }),
})

const fitTheme = EditorView.baseTheme({
  '.paper-block': { zoom: 'var(--paper-zoom, 1)' },
  // 어두운 편집기에서는 PDF 어두운 모드처럼 뒤집어 보인다 (흰 종이 상자가 눈부시지 않게)
  '&dark .paper-block': { filter: 'invert(95%) hue-rotate(180deg) brightness(90%) contrast(90%)' },
})

let base95: number | null = null
function measureBase95(view: EditorView) {
  if (base95) return base95
  const span = document.createElement('span')
  span.style.cssText =
    `position:absolute;visibility:hidden;white-space:pre;font-family:var(--visual-font-family);font-size:${BASE_FONT * 1.15}px`
  span.textContent = '0'.repeat(95)
  view.dom.append(span)
  const w = span.getBoundingClientRect().width
  span.remove()
  if (w > 0 && document.fonts?.status !== 'loading') base95 = w
  return w
}

const fitter = ViewPlugin.fromClass(
  class {
    ro: ResizeObserver
    frame = 0
    constructor(readonly view: EditorView) {
      this.ro = new ResizeObserver(() => this.schedule())
      this.ro.observe(view.scrollDOM)
      document.fonts?.ready.then(() => {
        base95 = null
        this.schedule()
      })
      this.schedule()
    }

    // Visual 켜고 끌 때, 글자 크기 설정이 바뀔 때 (실제로 바뀐 때만 dispatch 한다)
    update() {
      this.schedule()
    }

    schedule() {
      if (this.frame) return
      this.frame = requestAnimationFrame(() => {
        this.frame = 0
        this.apply()
      })
    }

    apply() {
      const view = this.view
      let fit = 1
      let zoom = 1
      if (isVisualState(view.state)) {
        const width = view.contentDOM.getBoundingClientRect().width
        const b = measureBase95(view)
        if (width > 0 && b > 0) fit = Math.min(MAX_FIT, Math.max(1, (width * 0.84) / b))
        fit = Math.round(fit * 50) / 50
        const fontSize = parseFloat(getComputedStyle(view.dom).getPropertyValue('--font-size')) || BASE_FONT
        zoom = Math.round(fit * (fontSize / BASE_FONT) * 100) / 100
      }
      const cur = view.state.field(fitField)
      if (cur.fit === fit && cur.zoom === zoom) return
      view.dispatch({ effects: fitEffect.of({ fit, zoom }) })
    }

    destroy() {
      this.ro.disconnect()
      if (this.frame) cancelAnimationFrame(this.frame)
    }
  }
)

// ---- 클래스 규칙에 따른 글꼴·절 제목 (고딕 본문, 가운데 절 제목, 본문 대비 제목 크기) ----
const styleAttributes = EditorView.editorAttributes.of((view): Record<string, string> | null => {
  if (!isVisualState(view.state)) return null
  const style = docStyle(view.state.doc)
  if (!style) return null
  const cls: string[] = []
  const vars: string[] = []
  if (style.sans) {
    cls.push('paper-sans')
    vars.push(`--visual-font-family: ${SANS} !important`)
  }
  if (style.sectionCenter) cls.push('paper-sec-center')
  if (style.sectionScale) {
    cls.push('paper-sec-scale')
    vars.push(`--paper-sec-scale: ${style.sectionScale}`, `--paper-subsec-scale: ${style.subsectionScale ?? 1}`)
  }
  if (!cls.length) return null
  const attrs: Record<string, string> = { class: cls.join(' ') }
  if (vars.length) attrs.style = vars.join('; ')
  return attrs
})

const SANS =
  '"Helvetica Neue", Helvetica, Arial, "Apple SD Gothic Neo", "Nanum Gothic", "NanumGothic", "Malgun Gothic", sans-serif'

const styleTheme = EditorView.baseTheme({
  '&.paper-sans': { '--visual-font-family': `${SANS} !important` },
  // 표·알고리즘·부록 제목도 본문 글꼴로 (기본은 Times)
  '&.paper-sans .paper-block, &.paper-sans .paper-block *': { fontFamily: `${SANS} !important` },
  '&.paper-sec-center .cm-line:has(.ol-cm-command-section), &.paper-sec-center .paper-include-h.ol-cm-command-section': {
    textAlign: 'center',
  },
  '&.paper-sec-scale .ol-cm-heading.ol-cm-command-section': {
    fontSize: 'calc(var(--paper-sec-scale) * 1em)',
    fontWeight: 700,
  },
  '&.paper-sec-scale .ol-cm-heading.ol-cm-command-subsection': {
    fontSize: 'calc(var(--paper-subsec-scale) * 1em)',
    fontWeight: 700,
  },
  '.paper-title-block': {
    whiteSpace: 'normal',
    padding: '8px 0 14px',
    lineHeight: 1.6,
    cursor: 'pointer',
  },
  '.paper-title-header': {
    display: 'flex',
    justifyContent: 'space-between',
    gap: '1em',
    fontSize: '0.85em',
    marginBottom: '1.6em',
  },
  '.paper-title-field': { margin: '0.15em 0' },
  '.paper-title-field + .paper-title-titleen, .paper-title-field + .paper-title-title': { marginTop: '1em' },
  '.paper-title-rule': { border: 0, borderTop: '2px solid currentColor', opacity: 1, margin: '0.6em 0' },
  '.paper-title-label': { display: 'inline-block', minWidth: '6.5em', paddingLeft: '1.2em', marginRight: '0.3em' },
  '.paper-macro-paragraph': { padding: '2px 0', cursor: 'text', whiteSpace: 'normal' },
})

export const paperVisual: Extension = [
  refresher,
  layoutField,
  includeTheme,
  fitField,
  fitTheme,
  fitter,
  styleAttributes,
  styleTheme,
]
