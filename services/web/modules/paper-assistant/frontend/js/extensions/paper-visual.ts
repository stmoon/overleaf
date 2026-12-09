// Visual 편집기를 PDF 처럼 (원고에서 직접 그린다. PDF 를 잘라 쓰지 않는다):
//  - \cite{a,b}      → [1], [2]          (컴파일 결과 output.aux 의 \bibcite, 없으면 원고에 나온 순서)
//  - \ref / \eqref   → 8, (8), I, IV-D   (output.aux 의 \newlabel, 모르면 원래 모양)
//  - 번호 붙는 수식  → 줄마다 오른쪽 (n)  (원고 순서로 세고, \label 이 있으면 aux 번호에 맞춘다)
//  - table           → HTML 표 (booktabs·\hline·\multicolumn, 캡션 "Table I", 표 아래 글)
//  - figure          → 원고에 쓰인 그림 파일들 + "Fig. N. 캡션"
//  - algorithm       → 번호 매긴 줄, if/for/while 들여쓰기, 굵은 키워드
// 그린 것을 누르면 커서가 들어가 LaTeX 원문을 고칠 수 있다.
// Overleaf 본체의 visual/paper-visual-hooks.ts 에 함수를 넣어 연결한다.
import { EditorState, Extension, Text } from '@codemirror/state'
import { EditorView, ViewPlugin, WidgetType } from '@codemirror/view'
import { paperVisualHooks } from '@/features/source-editor/extensions/visual/paper-visual-hooks'
import { previewByPathFacet } from '@/features/source-editor/extensions/file-preview'
import { GraphicsWidget } from '@/features/source-editor/extensions/visual/visual-widgets/graphics'
import { compileInfo, findProjectFile, onCompileInfo, projectFilesVersion } from '../util/compile-info'
import { LatexContext, matchBrace, readArgs, setLatexHtml } from '../util/latex-html'

// ---- 컴파일 결과(output.aux)의 번호 ----

let bibNumbers: Map<string, string> | null = null
let labelNumbers: Map<string, string> | null = null
let auxFor = ''
let auxVersion = 0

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

/** 인용 키들 → "[1], [2]" */
export function citeLabelFor(doc: Text, keys: string[]) {
  const labels = keys.map(k =>
    bibNumbers ? bibNumbers.get(k) ?? '?' : String(orderInDoc(doc).get(k) ?? '?')
  )
  return labels.map(l => `[${l}]`).join(', ')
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
  return {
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
  return String((before.match(re) || []).length + 1)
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

function columnAligns(spec: string) {
  const out: string[] = []
  let s = spec.replace(/\*\{(\d+)\}\{([^{}]*)\}/g, (_, n, x) => x.repeat(Number(n)))
  s = s.replace(/[@!><]\{[^{}]*\}|\|/g, '')
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c === 'l') out.push('left')
    else if (c === 'c' || c === 'S') out.push('center')
    else if (c === 'r') out.push('right')
    else if ('pmbX'.includes(c)) {
      out.push('left')
      if (s[i + 1] === '{') i = Math.max(i, matchBrace(s, i + 1))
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
      const mc = text.match(/^\\multicolumn\s*\{(\d+)\}\s*\{([^}]*)\}\s*/)
      if (mc) {
        span = Number(mc[1])
        align = columnAligns(mc[2])[0] || align
        text = readArgs(text, mc[0].length, 1).args[0] ?? text.slice(mc[0].length)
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

    const table = document.createElement('table')
    table.style.cssText = 'border-collapse:collapse;margin:0 auto;font-size:14px'
    for (const r of rows) {
      const tr = document.createElement('tr')
      for (const cell of r.cells) {
        const td = document.createElement('td')
        if (cell.span > 1) td.colSpan = cell.span
        td.style.cssText = `padding:3px 14px;text-align:${cell.align};vertical-align:top`
        if (r.ruleAbove) td.style.borderTop = ruleCss(r.ruleAbove)
        if (r.ruleBelow) td.style.borderBottom = ruleCss(r.ruleBelow)
        setLatexHtml(td, cell.src, ctx)
        tr.append(td)
      }
      table.append(tr)
    }
    el.append(table)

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

class FigureWidget extends PaperBlockWidget {
  toDOM(view: EditorView) {
    const el = this.box()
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
    return el
  }

  get estimatedHeight() {
    return 320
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
paperVisualHooks.refLabel = (_state: EditorState, command: string, key: string) =>
  refLabelFor(command, key)
paperVisualHooks.floatWidget = floatWidget
paperVisualHooks.equationMath = equationMath

/** 새 컴파일 결과가 오면 aux 를 다시 읽고 장식을 다시 만든다 */
const refresher = ViewPlugin.fromClass(
  class {
    off: () => void
    constructor(readonly view: EditorView) {
      this.off = onCompileInfo(() => this.refresh())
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

export const paperVisual: Extension = [refresher]
