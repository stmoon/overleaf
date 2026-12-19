// 캡션·표 칸·알고리즘 줄 같은 짧은 LaTeX 글을 화면용 HTML 로 (수식은 $...$ 로 남겨 MathJax 가 그린다).
// 글은 먼저 HTML 이스케이프하고, 정해 둔 태그(<b> <i> <code> <span>)만 만든다.
import { loadMathJax } from '@/features/mathjax/load-mathjax'
import { ensureMathMacros } from './math-macros'

export type LatexContext = {
  cite?: (keys: string[]) => string
  ref?: (command: string, key: string) => string
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** text[at] 이 '{' 일 때 짝이 맞는 '}' 위치 (없으면 -1) */
export function matchBrace(text: string, at: number) {
  let depth = 0
  for (let i = at; i < text.length; i++) {
    const c = text[i]
    if (c === '\\') {
      i++
      continue
    }
    if (c === '{') depth++
    else if (c === '}' && --depth === 0) return i
  }
  return -1
}

/** \command 다음의 [선택 인자]와 {인자}들을 읽는다 */
export function readArgs(text: string, at: number, count: number) {
  const args: string[] = []
  let i = at
  while (text[i] === ' ') i++
  while (text[i] === '[') {
    const close = text.indexOf(']', i)
    if (close < 0) break
    i = close + 1
  }
  for (let n = 0; n < count; n++) {
    while (text[i] === ' ' || text[i] === '\n') i++
    if (text[i] !== '{') break
    const close = matchBrace(text, i)
    if (close < 0) break
    args.push(text.slice(i + 1, close))
    i = close + 1
  }
  return { args, end: i }
}

const MATH_RE = /\$\$[\s\S]*?\$\$|(?<!\\)\$(?:\\.|[^$\\])*\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]/g

const WRAP: Record<string, [string, string]> = {
  textbf: ['<b>', '</b>'],
  bfseries: ['<b>', '</b>'],
  textit: ['<i>', '</i>'],
  emph: ['<i>', '</i>'],
  textsl: ['<i>', '</i>'],
  texttt: ['<code>', '</code>'],
  textsc: ['<span style="font-variant:small-caps">', '</span>'],
  underline: ['<u>', '</u>'],
  textrm: ['', ''],
  textsf: ['', ''],
  textnormal: ['', ''],
  mbox: ['', ''],
  text: ['', ''],
}
const DROP = new Set(['label', 'footnote', 'vspace', 'hspace', 'index', 'protect', 'phantom'])
const SYMBOL: Record<string, string> = {
  '%': '%', '&': '&amp;', _: '_', '#': '#', $: '$', '{': '{', '}': '}', ' ': ' ', ',': ' ',
}

/** LaTeX 글 → HTML (수식 부분은 그대로 이스케이프해 남긴다) */
export function latexToHtml(src: string, ctx: LatexContext = {}): string {
  const maths: string[] = []
  const masked = src.replace(/(^|[^\\])%.*$/gm, '$1').replace(MATH_RE, m => `\u0001${maths.push(m) - 1}\u0002`)
  const html = convert(masked, ctx)
  return html.replace(/\u0001(\d+)\u0002/g, (_, i) => esc(maths[Number(i)]))
}

function convert(text: string, ctx: LatexContext): string {
  let out = ''
  let i = 0
  while (i < text.length) {
    const c = text[i]
    if (c === '\\') {
      const m = text.slice(i + 1).match(/^([A-Za-z@]+)\*?|^(.)/)
      if (!m) {
        i++
        continue
      }
      if (m[2] !== undefined) {
        // \% \& \_ 같은 기호, \\ 는 줄바꿈
        out += m[2] === '\\' ? '<br>' : SYMBOL[m[2]] ?? esc(m[2])
        i += 2
        continue
      }
      const name = m[1]
      let at = i + 1 + m[0].length
      if (/cite/i.test(name) && !/^(citation|citestyle)$/.test(name)) {
        const { args, end } = readArgs(text, at, 1)
        out += esc(ctx.cite ? ctx.cite((args[0] || '').split(',').map(k => k.trim())) : '[?]')
        i = end
        continue
      }
      if (/^(ref|eqref|autoref|cref|Cref|pageref)$/.test(name)) {
        const { args, end } = readArgs(text, at, 1)
        out += esc(ctx.ref ? ctx.ref(`\\${name}`, (args[0] || '').trim()) : '??')
        i = end
        continue
      }
      if (name in WRAP) {
        const { args, end } = readArgs(text, at, 1)
        if (args.length) {
          const [a, b] = WRAP[name]
          out += a + convert(args[0], ctx) + b
          i = end
          continue
        }
        i = at
        continue
      }
      if (DROP.has(name)) {
        const { end } = readArgs(text, at, 1)
        i = end
        continue
      }
      if (name === 'url' || name === 'href') {
        const { args, end } = readArgs(text, at, name === 'href' ? 2 : 1)
        out += esc(args[args.length - 1] || '')
        i = end
        continue
      }
      if (name === 'LaTeX' || name === 'TeX') {
        out += name
        i = at
        continue
      }
      // 모르는 명령: 인자가 있으면 내용만, 없으면 지운다
      while (text[at] === ' ' && text[at + 1] !== '{') at++
      i = at
      continue
    }
    if (c === '{' || c === '}') {
      i++
      continue
    }
    if (c === '~') {
      out += '&nbsp;'
      i++
      continue
    }
    if (text.startsWith('---', i)) {
      out += '—'
      i += 3
      continue
    }
    if (text.startsWith('--', i)) {
      out += '–'
      i += 2
      continue
    }
    if (text.startsWith('``', i) || text.startsWith("''", i)) {
      out += text[i] === '`' ? '“' : '”'
      i += 2
      continue
    }
    out += esc(c)
    i++
  }
  return out
}

/** el 에 HTML 을 넣고 수식을 그린다 */
export async function setLatexHtml(el: HTMLElement, src: string, ctx: LatexContext = {}) {
  el.innerHTML = latexToHtml(src, ctx)
  if (!/\$|\\\(|\\\[/.test(src)) return
  try {
    const MathJax = await loadMathJax()
    await ensureMathMacros(MathJax)
    await MathJax.typesetPromise([el])
    MathJax.typesetClear([el])
  } catch {
    // 수식을 못 그려도 글은 보인다
  }
}
