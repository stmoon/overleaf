// Visual 편집기에서 \input·\include 한 장절 파일을 그 자리에 PDF 처럼 그린다 (읽기 전용).
//  - 제목(\section …)·문단(논문 번호 P 와 함께)·수식·목록·그림/표 캡션을 그리고, 설정 줄·주석은 뺀다
//  - 문단을 누르면 보이는 그대로 고친다 (명령·수식은 한 덩어리). 저장하면 연결된 파일의 그 부분이 바뀐다
//    제목·목록 등과 Shift+누르기는 LaTeX 원문 편집 칸, Ctrl/⌘+누르기는 그 파일의 그 줄을 편집기에 연다
//  - 안의 \input 도 따라 그린다 (깊이 5까지)
import { loadMathJax } from '@/features/mathjax/load-mathjax'
import { ensureMathMacros } from './math-macros'
import { LatexContext, latexToHtml, matchBrace } from './latex-html'
import { paragraphsOf } from './prep-text'
import { compileInfo } from './compile-info'
import { figureSyncLines } from './figure-crop'
import { locateFigure, renderFigure } from './pdf-figure'
import { manuscriptText, numberInFile, openFileAt, patchManuscriptDoc, refreshNumbering, resolveInputPath } from './paper-numbering'
import { postJSON } from '@/infrastructure/fetch-json'
import { Edited, shownText, serialize, tokenize } from './include-visual-edit'
import getMeta from '@/utils/meta'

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
  tag.textContent = `${path.slice(1)} · 누르면 여기서 바로 고치기 (Shift+누르기: LaTeX 원문, Ctrl/⌘+누르기: 파일 열기)`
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
  const clickable = (el: HTMLElement, pos: number, end: number, visual = false) => {
    el.dataset.line = String(lineOf(text, pos))
    el.addEventListener('mousedown', e => {
      if (el.dataset.editing) return // 편집 칸 안에서는 커서를 둘 수 있게
      e.preventDefault()
      e.stopPropagation()
    })
    el.addEventListener('click', e => {
      if (el.dataset.editing) return
      e.preventDefault()
      e.stopPropagation()
      if (e.ctrlKey || e.metaKey) openFileAt(path, Number(el.dataset.line))
      else if (visual && !e.shiftKey) editVisual(el, path, text, pos, end, opts)
      else editInPlace(el, path, text, pos, end)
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
    clickable(p, start, end, true)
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
          clickable(el, p, text.indexOf('\n', close) < 0 ? text.length : text.indexOf('\n', close))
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
            clickable(el, p, stop)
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

/** 저장: 서버가 원문이 그대로인지 확인하고 바꾼다. 성공하면 바뀐 파일로 다시 그린다 */
async function saveEdit(path: string, from: number, original: string, next: string) {
  const r = await postJSON<{ ok: boolean; text: string }>(`/project/${getMeta('ol-project_id')}/paper/include-edit`, {
    body: { path, from, original, text: next },
  })
  patchManuscriptDoc(path, r.text)
  refreshNumbering()
}

/** 문단을 보이는 그대로 고친다. Enter·칸 밖 누르기 = 저장, Esc = 취소 */
function editVisual(el: HTMLElement, path: string, text: string, from: number, to: number, opts: IncludeOptions) {
  const original = text.slice(from, to).replace(/\s+$/, '')
  if (!original.trim()) return
  const tokens = tokenize(original)
  const body = el.querySelector<HTMLElement>(':scope > span:not(.paper-pnum)')
  if (!body) return editInPlace(el, path, text, from, to)
  el.dataset.editing = '1'
  el.classList.add('paper-include-editing', 'paper-include-visual-editing')
  const shown = Array.from(body.childNodes)
  const math: HTMLElement[] = []
  const nodes = tokens.map((t, i) => {
    if (t.kind === 'text') return document.createTextNode(shownText(t.src))
    const span = document.createElement('span')
    span.contentEditable = 'false'
    span.className = 'paper-include-atom'
    span.dataset.i = String(i)
    span.innerHTML = t.src.startsWith('%') ? '' : latexToHtml(t.src, opts.ctx)
    span.title = t.src.length > 200 ? `${t.src.slice(0, 200)}…` : t.src
    if (/\$|\\\(|\\\[|\\begin\{(equation|align|gather)/.test(t.src)) math.push(span)
    return span
  })
  body.replaceChildren(...nodes)
  body.contentEditable = 'true'
  body.spellcheck = false
  const hint = document.createElement('div')
  hint.className = 'paper-include-edit-hint'
  hint.textContent = `${path.slice(1)} · Enter 또는 칸 밖을 누르면 저장 · Esc 취소 · 회색 덩어리(명령·수식)는 지울 수만 있다`
  el.append(hint)
  if (math.length) {
    loadMathJax()
      .then(async MathJax => {
        await ensureMathMacros(MathJax)
        await MathJax.typesetPromise(math)
        MathJax.typesetClear(math)
      })
      .catch(() => {})
  }

  let busy = false
  let done = false
  const close = () => {
    done = true
    delete el.dataset.editing
    el.classList.remove('paper-include-editing', 'paper-include-visual-editing')
    body.contentEditable = 'inherit'
    body.removeAttribute('contenteditable')
    body.replaceChildren(...shown)
    hint.remove()
  }
  const collect = (): Edited => {
    const out: Edited = []
    const walk = (n: Node) => {
      if (n.nodeType === Node.TEXT_NODE) out.push({ kind: 'text', value: n.textContent || '' })
      else if (n instanceof HTMLElement) {
        if (n.dataset.i != null) out.push({ kind: 'atom', index: Number(n.dataset.i) })
        else if (n.tagName === 'BR') out.push({ kind: 'text', value: ' ' })
        else n.childNodes.forEach(walk)
      }
    }
    body.childNodes.forEach(walk)
    return out
  }
  const save = async () => {
    if (busy || done) return
    const next = serialize(tokens, collect())
    if (next === original) return close()
    busy = true
    hint.textContent = '저장하는 중…'
    try {
      done = true
      await saveEdit(path, from, original, next)
    } catch (err: any) {
      done = false
      busy = false
      hint.classList.add('paper-include-edit-error')
      hint.textContent = `저장하지 못했습니다: ${err?.data?.error || err?.message || err} — Esc 로 취소`
    }
  }
  body.addEventListener('keydown', e => {
    e.stopPropagation()
    if (e.key === 'Escape') {
      e.preventDefault()
      close()
    } else if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault() // 문단 안 줄바꿈 대신 저장
      save()
    } else if ((e.ctrlKey || e.metaKey) && /^[biu]$/i.test(e.key)) {
      e.preventDefault() // 브라우저 굵게·기울임은 LaTeX 로 옮길 수 없다
    }
  })
  body.addEventListener('paste', e => {
    e.preventDefault()
    e.stopPropagation()
    const plain = e.clipboardData?.getData('text/plain') ?? ''
    document.execCommand('insertText', false, plain.replace(/\s*\n\s*/g, ' '))
  })
  for (const type of ['mousedown', 'click', 'keyup', 'keypress', 'cut', 'copy', 'input', 'beforeinput']) {
    body.addEventListener(type, e => e.stopPropagation())
  }
  body.addEventListener('blur', () => {
    if (!done && !busy && !hint.classList.contains('paper-include-edit-error')) save()
  })
  requestAnimationFrame(() => {
    body.focus()
    // 누른 자리 근처가 아니라 끝에 커서를 둔다 (덩어리 안에 커서가 들어가지 않게)
    const sel = window.getSelection()
    if (sel) {
      sel.selectAllChildren(body)
      sel.collapseToEnd()
    }
  })
}

/** 그린 블록을 LaTeX 원문 편집 칸으로 바꾼다. Ctrl+Enter·칸 밖 누르기 = 저장, Esc = 취소 */
function editInPlace(el: HTMLElement, path: string, text: string, from: number, to: number) {
  const original = text.slice(from, to).replace(/\s+$/, '')
  if (!original.trim()) return
  el.dataset.editing = '1'
  el.classList.add('paper-include-editing')
  const shown = Array.from(el.childNodes)
  const ta = document.createElement('textarea')
  ta.className = 'paper-include-edit'
  ta.value = original
  ta.spellcheck = false
  const hint = document.createElement('div')
  hint.className = 'paper-include-edit-hint'
  hint.textContent = `${path.slice(1)} · Ctrl+Enter 또는 칸 밖을 누르면 저장 · Esc 취소`
  el.replaceChildren(ta, hint)
  const fit = () => {
    ta.style.height = 'auto'
    ta.style.height = `${ta.scrollHeight + 2}px`
  }
  let busy = false
  let done = false
  const close = () => {
    done = true
    delete el.dataset.editing
    el.classList.remove('paper-include-editing')
    el.replaceChildren(...shown)
  }
  const save = async () => {
    if (busy || done) return
    const next = ta.value
    if (next === original) return close()
    busy = true
    hint.textContent = '저장하는 중…'
    try {
      await saveEdit(path, from, original, next)
      done = true
    } catch (err: any) {
      busy = false
      hint.classList.add('paper-include-edit-error')
      hint.textContent = `저장하지 못했습니다: ${err?.data?.error || err?.message || err} — Esc 로 취소`
    }
  }
  ta.addEventListener('input', fit)
  ta.addEventListener('keydown', e => {
    e.stopPropagation()
    if (e.key === 'Escape') {
      e.preventDefault()
      close()
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) {
      e.preventDefault()
      save()
    }
  })
  for (const type of ['mousedown', 'click', 'keyup', 'keypress', 'paste', 'cut', 'copy']) {
    ta.addEventListener(type, e => e.stopPropagation())
  }
  ta.addEventListener('blur', () => {
    if (!done && !busy && !hint.classList.contains('paper-include-edit-error')) save()
  })
  requestAnimationFrame(() => {
    fit()
    ta.focus()
  })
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
  '.paper-include-editing': { cursor: 'text' },
  '.paper-include-edit': {
    display: 'block',
    width: '100%',
    minHeight: '3em',
    padding: '6px 8px',
    font: '13px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace',
    color: '#111827',
    background: '#fff',
    border: '1px solid #7c3aed',
    borderRadius: '4px',
    resize: 'vertical',
    whiteSpace: 'pre-wrap',
    textIndent: 0,
    outline: 'none',
  },
  '.paper-include-visual-editing > span[contenteditable]': {
    outline: '1px solid #7c3aed',
    outlineOffset: '3px',
    borderRadius: '2px',
    cursor: 'text',
  },
  '.paper-include-atom': { background: 'rgba(124, 58, 237, .08)', borderRadius: '3px', padding: '0 1px' },
  '.paper-include-edit-hint': { fontSize: '11px', color: '#7c3aed', margin: '2px 0 6px', fontFamily: 'system-ui, sans-serif' },
  '.paper-include-edit-hint.paper-include-edit-error': { color: '#dc2626' },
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
