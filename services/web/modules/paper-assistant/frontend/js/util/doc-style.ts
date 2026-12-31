// 원고의 \documentclass 가 가리키는 클래스 파일(.cls)과 프리앰블을 읽어 Visual 을 PDF 처럼 그릴 규칙을 뽑는다.
//  - 본문 글꼴: \renewcommand{\familydefault}{\sfdefault} → 고딕
//  - 절 제목: \titleformat{\section}{…\filcenter} → 가운데, \fontsize{11} / 본문 \normalsize{9} → 크기 비율
//  - 인용: \renewcommand{\cite}[1]{\textsuperscript{…}} → 위첨자, \citeleft (·\citeright )·\citedash ~
//  - 사용자 명령: \inst{1} → 위첨자, \guide{…} → 빨간 글 ([guide] 옵션이 없으면 감춤)
//  - 제목부: 클래스의 \maketitle 정의를 따라 \titleko·\authorko… 값을 그 순서·굵기·크기로, 머리말(fancyhead)도
// 클래스 파일을 못 읽으면 프리앰블만으로, 둘 다 없으면 Overleaf 기본 모양 그대로다.
import { matchBrace } from './latex-html'

export type Macro = { n: number; body: string }

export type TitleItem =
  | { kind: 'field'; name: string; value: string; pos: number; bold: boolean; size: number; center: boolean; label?: string }
  | { kind: 'rule' }

export type DocStyle = {
  sans: boolean
  sectionCenter: boolean
  /** 본문 대비 절·소절 제목 크기 (모르면 null: Overleaf 기본) */
  sectionScale: number | null
  subsectionScale: number | null
  /** 클래스가 인용 모양을 바꿨을 때만 (아니면 null: [1], [2]) */
  cite: { sup: boolean; left: string; right: string; dash: string; punct: string; compress: boolean } | null
  /** 글로 펼칠 사용자 명령 (인자 n 개, 본문은 #1… 자리) */
  macros: Record<string, Macro>
  /** \maketitle 자리에 그릴 제목부 (클래스가 \maketitle 을 다시 정의하지 않았으면 null) */
  title: TitleItem[] | null
  header: [string, string] | null
}

const SKIP_MACRO = /\\(def|gdef|edef|csname|expandafter|let|newcommand|renewcommand|setlength|@|vspace|hspace|par\b)/

/** \newcommand{\이름}[n]{본문} · \newcommand\이름[n]{본문} 들 */
export function readNewcommands(text: string) {
  const out: { name: string; n: number; body: string; at: number }[] = []
  const re = /\\(?:re)?newcommand\*?\s*(?:\{\\([A-Za-z@]+)\}|\\([A-Za-z@]+))\s*(?:\[(\d)\])?\s*(?:\[[^\]]*\])?\s*\{/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    const open = m.index + m[0].length - 1
    const close = matchBrace(text, open)
    if (close < 0) continue
    out.push({ name: m[1] || m[2], n: Number(m[3] || 0), body: text.slice(open + 1, close), at: m.index })
    re.lastIndex = close
  }
  return out
}

/** \documentclass[옵션]{이름} */
export function documentClass(text: string) {
  const m = /\\documentclass\s*(?:\[([^\]]*)\])?\s*\{([^}]+)\}/.exec(text.replace(/(^|[^\\])%.*$/gm, '$1'))
  if (!m) return null
  return { name: m[2].trim(), options: (m[1] || '').split(',').map(s => s.trim()).filter(Boolean) }
}

/** 프리앰블의 \명령{인자}… 값들: 이름 → [인자들, 원고 위치] (나중 것이 이긴다) */
export function preambleValues(text: string) {
  const values = new Map<string, { args: string[]; pos: number }>()
  const end = text.search(/\\begin\{document\}/)
  const pre = (end < 0 ? text : text.slice(0, end)).replace(/(^|[^\\])%.*$/gm, (m, a) => a + ' '.repeat(m.length - a.length))
  const re = /\\([A-Za-z]+)\s*\{/g
  let m: RegExpExecArray | null
  while ((m = re.exec(pre))) {
    if (/^(documentclass|usepackage|newcommand|renewcommand|def|input|include)$/.test(m[1])) continue
    const args: string[] = []
    let i = m.index + m[0].length - 1
    while (pre[i] === '{') {
      const close = matchBrace(pre, i)
      if (close < 0) break
      args.push(pre.slice(i + 1, close))
      i = close + 1
      while (pre[i] === ' ' || pre[i] === '\t') i++
    }
    if (!args.length) continue
    values.set(m[1], { args, pos: m.index })
    re.lastIndex = i
  }
  return values
}

/** 클래스 옵션으로 켜지는 \newif 들: 이름(\if 뒤) → 켜졌는지 */
function optionFlags(cls: string, options: string[]) {
  const flags = new Map<string, boolean>()
  for (const m of cls.matchAll(/\\newif\\if([A-Za-z@]+)/g)) flags.set(m[1], false)
  for (const m of cls.matchAll(/\\DeclareOption\{([^}]+)\}\{\\([A-Za-z@]+)true\}/g)) {
    if (options.includes(m[1])) flags.set(m[2], true)
  }
  return flags
}

/** 본문의 \ifX…\fi 를 풀고 {\color{c}…} 를 \textcolor{c}{…} 로 */
function simplifyBody(body: string, flags: Map<string, boolean>) {
  let b = body.replace(/\\if([A-Za-z@]+)([\s\S]*?)\\fi\b/g, (all, name, inner) => {
    if (!flags.has(name)) return inner
    const [yes, no = ''] = inner.split(/\\else\b/)
    return flags.get(name) ? yes : no
  })
  b = b.replace(/\{\s*\\color\{([^}]+)\}([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g, '\\textcolor{$1}{$2}')
  return b.trim()
}

function fontSize(s: string) {
  const m = /\\fontsize\{([\d.]+)\}/.exec(s)
  return m ? Number(m[1]) : null
}

/** 클래스·프리앰블 → Visual 규칙 */
export function deriveStyle(mainText: string, styles: Record<string, string>): DocStyle {
  const dc = documentClass(mainText)
  const cls = (dc && (styles[`/${dc.name}.cls`] ?? Object.entries(styles).find(([p]) => p.endsWith(`/${dc.name}.cls`))?.[1])) || ''
  const preEnd = mainText.search(/\\begin\{document\}/)
  const preamble = preEnd < 0 ? '' : mainText.slice(0, preEnd)
  const all = `${cls}\n${preamble}`.replace(/(^|[^\\])%.*$/gm, '$1')
  const flags = optionFlags(cls, dc?.options ?? [])

  const bodySize = Number(/\\normalsize\}?\s*\{\s*\\@setfontsize\\normalsize\{([\d.]+)\}/.exec(all)?.[1] || 0) || null
  const secFmt = /\\titleformat\{\\section\}\s*(?:\[[^\]]*\])?\s*\{([^\n]*)\}/.exec(all)?.[1] ?? ''
  const subFmt = /\\titleformat\{\\subsection\}\s*(?:\[[^\]]*\])?\s*\{([^\n]*)\}/.exec(all)?.[1] ?? ''
  const scale = (fmt: string) => {
    const s = fontSize(fmt)
    return s && bodySize ? Math.round((s / bodySize) * 100) / 100 : null
  }

  const arg = (name: string) => {
    const m = new RegExp(`\\\\renewcommand\\{?\\\\${name}\\}?\\{([^}]*)\\}`).exec(all)
    return m ? m[1].replace(/\\textasciitilde\b/, '~').replace(/\\hbox\{\}|\\,|\\penalty\S*/g, '') : null
  }

  // 사용자 명령 (클래스 다음 프리앰블이 덮는다)
  const macros: Record<string, Macro> = {}
  for (const c of [...readNewcommands(cls), ...readNewcommands(preamble)]) {
    if (c.name.includes('@') || c.n < 1 || c.n > 3) continue
    const body = simplifyBody(c.body, flags)
    if (body.length > 300 || SKIP_MACRO.test(body)) continue
    if (/^(cite|maketitle|section|subsection|caption|label|ref|textbf|emph|textit)$/.test(c.name)) continue
    macros[c.name] = { n: c.n, body }
  }

  // 제목부·머리말에 쓰는 값: \titleko{…} → "titleko", \conference{2027}{춘계}{Spring} 의 \def\ksas@year{#1} → "ksas@year"
  const values = preambleValues(mainText)
  const internal = new Map<string, { value: string; pos: number }>()
  for (const c of readNewcommands(cls)) {
    if (c.n === 0 && c.name.includes('@')) internal.set(c.name, { value: c.body, pos: -1 })
  }
  for (const c of readNewcommands(cls)) {
    const call = values.get(c.name)
    if (!call || !c.n) continue
    for (const d of c.body.matchAll(/\\g?def\\([A-Za-z@]+)\{#(\d)\}/g)) {
      const v = call.args[Number(d[2]) - 1]
      if (v != null) internal.set(d[1], { value: v, pos: call.pos })
    }
  }
  const lookup = (full: string) => {
    const hit = internal.get(full)
    if (hit && hit.pos >= 0) return hit
    const short = full.slice(full.lastIndexOf('@') + 1)
    const v = values.get(short)
    if (v) return { value: v.args[0], pos: v.pos }
    return hit ?? null
  }
  const expandInternal = (s: string) =>
    // 제어어 뒤 공백은 TeX 처럼 먹고, "\ " 만 띄어 쓴다
    s.replace(/\\([A-Za-z]+@[A-Za-z]+)(\\ |\s+)?/g, (all, name, sp) => {
      const v = lookup(name)
      return (v ? v.value : '') + (sp === '\\ ' ? ' ' : '')
    })

  // 클래스가 다시 정의한 \maketitle
  let title: TitleItem[] | null = null
  const mk = readNewcommands(cls).filter(c => c.name === 'maketitle').pop()
  if (mk) {
    const body = mk.body
    const items: TitleItem[] = []
    const centers: [number, number][] = []
    for (const m of body.matchAll(/\\begin\{center\}([\s\S]*?)\\end\{center\}/g)) centers.push([m.index!, m.index! + m[0].length])
    for (const m of body.matchAll(/\\([A-Za-z]+@[A-Za-z]+)|\\rule\b/g)) {
      if (!m[1]) {
        items.push({ kind: 'rule' })
        continue
      }
      const v = lookup(m[1])
      if (!v || !v.value.trim()) continue
      // 그 값을 감싼 중괄호 묶음
      let depth = 0
      let open = -1
      for (let i = m.index! - 1; i >= 0; i--) {
        if (body[i] === '}' && body[i - 1] !== '\\') depth++
        else if (body[i] === '{' && body[i - 1] !== '\\') {
          if (depth === 0) {
            open = i
            break
          }
          depth--
        }
      }
      const before = open >= 0 ? body.slice(open + 1, m.index!) : ''
      const labelBold = [...before.matchAll(/\\textbf\{([^{}]*)\}/g)].map(x => x[1]).join(' ')
      const label = labelBold ? labelBold + (/:/.test(before.replace(/\\textbf\{[^{}]*\}/g, '')) ? ' :' : '') : undefined
      items.push({
        kind: 'field',
        name: m[1].slice(m[1].lastIndexOf('@') + 1),
        value: v.value,
        pos: v.pos,
        bold: /\\bfseries|\\textbf\{\\/.test(before.replace(/\\textbf\{[^{}]*\}/g, '')),
        size: bodySize ? (fontSize(before) ?? bodySize) / bodySize : 1,
        center: centers.some(([a, b]) => m.index! > a && m.index! < b),
        label,
      })
    }
    if (items.some(i => i.kind === 'field')) title = items
  }

  // 머리말
  let header: [string, string] | null = null
  const head = (side: string) => {
    const m = new RegExp(`\\\\fancyhead\\[${side}\\]\\s*\\{`).exec(cls)
    if (!m) return ''
    const open = m.index + m[0].length - 1
    const close = matchBrace(cls, open)
    return close < 0 ? '' : expandInternal(cls.slice(open + 1, close)).replace(/\\normalsize|\\small|\\footnotesize/g, '').trim()
  }
  if (title) {
    const l = head('L')
    const r = head('R')
    if (l || r) header = [l, r]
  }

  const sup = /\\renewcommand\{?\\cite\}?(\[\d\])?\{\s*\\textsuperscript/.test(all) || /\\usepackage(\[[^\]]*\])?\{overcite\}/.test(all)
  const left = arg('citeleft')
  const right = arg('citeright')
  const cite =
    sup || left != null || right != null
      ? {
          sup,
          left: left ?? '[',
          right: right ?? ']',
          dash: arg('citedash') ?? '–',
          punct: arg('citepunct') ?? ', ',
          compress: /\\(RequirePackage|usepackage)(\[[^\]]*\])?\{cite\}/.test(all),
        }
      : null

  return {
    sans: /\\renewcommand\{?\\familydefault\}?\{\\sfdefault\}/.test(all),
    sectionCenter: /\\filcenter|\\centering/.test(secFmt),
    sectionScale: scale(secFmt),
    subsectionScale: scale(subFmt),
    cite,
    macros,
    title,
    header,
  }
}

/** 번호들을 클래스의 인용 모양으로: [3,1,2] → "(1~3)" (cite 패키지처럼 정렬·3개 이상 이어지면 묶는다) */
export function formatCite(labels: string[], cite: DocStyle['cite'] | null): string {
  if (!cite) return labels.map(l => `[${l}]`).join(', ')
  let parts = labels
  if (cite.compress && labels.every(l => /^\d+$/.test(l))) {
    const nums = [...new Set(labels.map(Number))].sort((a, b) => a - b)
    parts = []
    for (let i = 0; i < nums.length; ) {
      let j = i
      while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++
      if (j - i >= 2) parts.push(`${nums[i]}${cite.dash}${nums[j]}`)
      else for (let k = i; k <= j; k++) parts.push(String(nums[k]))
      i = j + 1
    }
  }
  return cite.left + parts.join(cite.punct) + cite.right
}
