// Visual 편집기에서 \input·\include 한 장절 파일을 그 자리에 PDF 처럼 그린다 (읽기 전용).
//  - 제목(\section …)·문단(논문 번호 P 와 함께)·수식·목록·그림/표 캡션을 그리고, 설정 줄·주석은 뺀다
//  - 누르면 그 파일의 그 줄이 편집기에 열린다 (고치기는 그 파일에서)
//  - 안의 \input 도 따라 그린다 (깊이 5까지)
import { loadMathJax } from '@/features/mathjax/load-mathjax'
import { ensureMathMacros } from './math-macros'
import { LatexContext, latexToHtml, matchBrace } from './latex-html'
import { paragraphsOf } from './prep-text'
import { compileInfo } from './compile-info'
import { figureSyncLines } from './figure-crop'
import { locateFigure, renderFigure } from './pdf-figure'
import { manuscriptText, numberInFile, openFileAt, resolveInputPath } from './paper-numbering'

export type IncludeOptions = {
  ctx: LatexContext
  /** 줄 p 부터 감출 설정 명령만 있으면 그 끝 (paper-visual 의 hideEnd) */
  hideEnd: (text: string, p: number) => number
}

const HEADING = /^\\(chapter|section|subsection|subsubsection|paragraph)\*?\s*(\[[^\]]*\])?\s*\{/
const INPUT = /^\\(input|include|subfile)\s*\{([^}]+)\}/
const MATH_ENV = /^(equation|align|gather|multline|eqnarray|flalign|alignat|displaymath)\*?$/
const FLOAT_ENV = /^(figure|table|algorithm)\*?$/
const LIST_ENV = /^(itemize|enumerate|description)$/

/** 주석 지우기 (\% 는 남긴다) */
const uncomment = (s: string) => s.replace(/(^|[^\\])%.*$/gm, '$1')

function lineOf(text: string, pos: number) {
  let n = 1
  for (let i = 0; i < pos; i++) if (text.charCodeAt(i) === 10) n++
  return n
}

/** 그 경로 파일을 그린 요소 (원고를 아직 못 받았으면 안내) */
export function renderInclude(name: string, fromPath: string | null, opts: IncludeOptions, depth = 0): HTMLElement {
  const box = document.createElement('div')
  box.className = 'paper-include'
  const path = resolveInputPath(name, fromPath)
  const text = path ? manuscriptText(path) : null
  if (!path || text == null) {
    box.classList.add('paper-include-missing')
    box.textContent = path ? `${path.slice(1)} 불러오는 중…` : `\\input{${name}} — 파일을 찾지 못했습니다`
    return box
  }
  const tag = document.createElement('div')
  tag.className = 'paper-include-tag'
  tag.textContent = `${path.slice(1)} · 누르면 이 파일에서 고치기`
  box.append(tag)
  if (depth > 5) return box
  renderBody(box, text, path, opts, depth)
  return box
}

function renderBody(box: HTMLElement, text: string, path: string, opts: IncludeOptions, depth: number) {
  // 문단 번호: 편집기·PDF 와 같은 문단 나누기(paragraphsOf)의 순서로
  const paras = paragraphsOf(text)
  const numberAt = (from: number, to: number) => {
    const i = paras.findIndex(p => p.from >= from && p.from < to)
    return i < 0 ? null : numberInFile(path, i)
  }
  const clickable = (el: HTMLElement, pos: number) => {
    el.dataset.line = String(lineOf(text, pos))
    el.addEventListener('mousedown', e => {
      e.preventDefault()
      e.stopPropagation()
    })
    el.addEventListener('click', e => {
      e.preventDefault()
      e.stopPropagation()
      openFileAt(path, Number(el.dataset.line))
    })
  }
  const math: HTMLElement[] = []

  let i = 0
  let paraStart = -1
  const flushPara = (end: number) => {
    if (paraStart < 0) return
    const start = paraStart
    paraStart = -1
    const src = text.slice(start, end)
    if (!uncomment(src).trim()) return
    const p = document.createElement('div')
    p.className = 'paper-include-p'
    const n = numberAt(start, end)
    if (n != null) {
      const badge = document.createElement('span')
      badge.className = 'paper-pnum'
      badge.textContent = `P${n}`
      p.append(badge)
    }
    const body = document.createElement('span')
    body.innerHTML = latexToHtml(src, opts.ctx)
    p.append(body)
    clickable(p, start)
    box.append(p)
    if (/\$|\\\(|\\\[/.test(src)) math.push(p)
  }

  while (i < text.length) {
    const lineEnd = text.indexOf('\n', i) < 0 ? text.length : text.indexOf('\n', i)
    let p = i
    while (text[p] === ' ' || text[p] === '\t') p++
    const line = text.slice(p, lineEnd)
    // 빈 줄: 문단 끝
    if (!line.trim()) {
      flushPara(i)
      i = lineEnd + 1
      continue
    }
    // 주석만 있는 줄
    if (line.startsWith('%')) {
      i = lineEnd + 1
      continue
    }
    if (line.startsWith('\\')) {
      // 설정 줄
      const h = opts.hideEnd(text, p)
      if (h >= 0) {
        flushPara(i)
        i = h + 1
        continue
      }
      // 제목
      const hm = HEADING.exec(line)
      if (hm) {
        flushPara(i)
        const open = p + hm[0].length - 1
        const close = matchBrace(text, open)
        if (close > 0) {
          const el = document.createElement('div')
          el.className = `paper-include-h ol-cm-heading ol-cm-command-${hm[1]}`
          el.innerHTML = latexToHtml(text.slice(open + 1, close), opts.ctx)
          clickable(el, p)
          box.append(el)
          i = text.indexOf('\n', close) < 0 ? text.length : text.indexOf('\n', close) + 1
          continue
        }
      }
      // 안의 \input
      const im = INPUT.exec(line)
      if (im) {
        flushPara(i)
        box.append(renderInclude(im[2], path, opts, depth + 1))
        i = lineEnd + 1
        continue
      }
      // 환경
      const em = /^\\begin\{([^}]+)\}/.exec(line)
      if (em) {
        const env = em[1]
        const endTag = `\\end{${env}}`
        const end = text.indexOf(endTag, p)
        if (end > 0) {
          flushPara(i)
          const inner = text.slice(p + em[0].length, end)
          const stop = end + endTag.length
          const el = renderEnv(env, text.slice(p, stop), inner, opts)
          // 그림·표: 열린 파일의 그림처럼 컴파일된 PDF 에서 그 자리를 잘라 보인다 (못 찾으면 캡션 글 그대로)
          if (el && el.classList.contains('paper-include-float')) {
            cropFloat(el, path, lineOf(text, p), env, text.slice(p, stop), opts)
          }
          if (el) {
            clickable(el, p)
            box.append(el)
            if (el.dataset.math) math.push(el)
          }
          i = text.indexOf('\n', stop) < 0 ? text.length : text.indexOf('\n', stop) + 1
          continue
        }
      }
    }
    if (paraStart < 0) paraStart = i
    i = lineEnd + 1
  }
  flushPara(text.length)

  if (math.length) {
    loadMathJax()
      .then(async MathJax => {
        await ensureMathMacros(MathJax)
        await MathJax.typesetPromise(math)
        MathJax.typesetClear(math)
      })
      .catch(() => {})
  }
}

/** \input 파일 안의 그림 환경 → PDF 에서 잘라 그 자리에 그린다 */
function cropFloat(el: HTMLElement, path: string, firstLine: number, env: string, whole: string, opts: IncludeOptions) {
  const info = compileInfo()
  if (!info?.pdfUrl) return
  const label = (whole.match(/\\caption\b[\s\S]*?\\label\{([^}]*)\}/) || whole.match(/\\label\{([^}]*)\}/))?.[1]?.trim() || null
  // 그림 번호는 aux 의 라벨 번호로 (모르면 번호 확인 없이)
  let number: string | null = null
  if (label && env.startsWith('figure') && /\\caption\b/.test(whole)) {
    const n = opts.ctx.ref?.('ref', label)
    if (n && /^\d+[a-z]?$/.test(n)) number = n.replace(/[a-z]+$/, '')
  }
  const file = path.replace(/^\//, '')
  locateFigure({ ...info, file }, firstLine, figureSyncLines(whole), label, number)
    .then(async loc => {
      if (!loc || !el.isConnected) return
      const w = loc.crop.x1 - loc.crop.x0
      const h = loc.crop.y1 - loc.crop.y0
      const frame = document.createElement('div')
      frame.className = 'paper-include-crop'
      frame.style.cssText = `margin:0 auto;width:min(100%, ${Math.round(w * 1.6)}px);aspect-ratio:${w.toFixed(2)} / ${h.toFixed(2)}`
      const canvas = document.createElement('canvas')
      canvas.style.cssText = 'display:block;width:100%;height:100%'
      frame.append(canvas)
      const caption = Array.from(el.childNodes)
      el.replaceChildren(frame)
      const px = Math.ceil(Math.max(frame.getBoundingClientRect().width, 300) * (window.devicePixelRatio || 1))
      try {
        await renderFigure(canvas, loc, px)
        el.classList.add('paper-include-float-cropped')
      } catch {
        el.replaceChildren(...caption)
      }
    })
    .catch(() => {})
}

function renderEnv(env: string, whole: string, inner: string, opts: IncludeOptions): HTMLElement | null {
  if (MATH_ENV.test(env)) {
    const el = document.createElement('div')
    el.className = 'paper-include-math'
    el.textContent = uncomment(whole).replace(/\\label\{[^}]*\}/g, '')
    el.dataset.math = '1'
    return el
  }
  if (LIST_ENV.test(env)) {
    const el = document.createElement(env === 'enumerate' ? 'ol' : 'ul')
    el.className = 'paper-include-list'
    for (const item of uncomment(inner).split(/\\item\b/).slice(1)) {
      const li = document.createElement('li')
      li.innerHTML = latexToHtml(item.replace(/^\s*\[[^\]]*\]/, ''), opts.ctx)
      el.append(li)
    }
    if (/\$|\\\(|\\\[/.test(inner)) el.dataset.math = '1'
    return el
  }
  if (FLOAT_ENV.test(env)) {
    const el = document.createElement('div')
    el.className = 'paper-include-float'
    const kind = env.startsWith('table') ? '표' : env.startsWith('algorithm') ? '알고리즘' : '그림'
    const cap = /\\caption\s*(\[[^\]]*\])?\s*\{/.exec(inner)
    let caption = ''
    if (cap) {
      const open = inner.indexOf('{', cap.index + cap[0].length - 1)
      const close = matchBrace(inner, open)
      if (close > 0) caption = inner.slice(open + 1, close)
    }
    el.innerHTML = `<span class="paper-include-float-kind">[${kind}]</span> ${latexToHtml(caption, opts.ctx)}`
    if (/\$|\\\(|\\\[/.test(caption)) el.dataset.math = '1'
    return el
  }
  // 그 밖의 환경(abstract 등): 안의 글을 문단으로
  if (!uncomment(inner).trim()) return null
  const el = document.createElement('div')
  el.className = 'paper-include-p'
  el.innerHTML = latexToHtml(inner, opts.ctx)
  if (/\$|\\\(|\\\[/.test(inner)) el.dataset.math = '1'
  return el
}

export const INCLUDE_THEME = {
  '.paper-include': {
    position: 'relative',
    margin: '4px 0',
    padding: '2px 0 2px 10px',
    borderLeft: '3px solid rgba(124, 58, 237, .18)',
    cursor: 'pointer',
    whiteSpace: 'normal',
  },
  '.paper-include:hover': { borderLeftColor: 'rgba(124, 58, 237, .6)' },
  '.paper-include-tag': {
    fontSize: '11px',
    color: '#7c3aed',
    opacity: 0,
    fontFamily: 'system-ui, sans-serif',
    transition: 'opacity .15s',
  },
  '.paper-include:hover > .paper-include-tag': { opacity: 0.9 },
  '.paper-include-missing': { color: '#9ca3af', fontStyle: 'italic' },
  '.paper-include-h': { margin: '.6em 0 .2em' },
  '.paper-include-p': { margin: '0 0 .7em', textIndent: 0 },
  '.paper-include-p > .paper-pnum': { marginRight: '6px' },
  '.paper-include-math': { margin: '.4em 0', textAlign: 'center', overflowX: 'auto' },
  '.paper-include-list': { margin: '0 0 .7em', paddingLeft: '1.6em' },
  '.paper-include-float': {
    margin: '.5em 0 .8em',
    padding: '6px 10px',
    fontSize: '.9em',
    background: 'rgba(0,0,0,.03)',
    borderRadius: '4px',
  },
  '.paper-include-float-kind': { color: '#6b7280', fontWeight: 600 },
  '.paper-include-float.paper-include-float-cropped': { background: 'transparent', padding: '4px 0' },
}
