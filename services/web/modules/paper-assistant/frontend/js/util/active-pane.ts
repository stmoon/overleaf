// 지금 활성인 쪽(LaTeX 편집기 / PDF)을 기억하고 초록 테두리로 보여 준다.
//  - 마지막으로 누르거나(포인터) 포커스가 들어간 쪽이 활성이다
//  - Ctrl(⌘)+＋/− 는 활성인 쪽을 키우고 줄인다 (font-size-keys.ts)
//  - Alt(⌥)+← 는 LaTeX 편집기, Alt(⌥)+→ 는 PDF 를 활성으로 (포커스도 옮긴다)
import { useEffect } from 'react'
import { editorBridge } from './editor-bridge'

export type Pane = 'editor' | 'pdf'

let active: Pane = 'editor'
let marked: Element | null = null

export const activePane = () => active

// 테두리는 편집 영역(.ide-redesign-body)에 띄운 상자로 그린다 (편집기·PDF 안쪽 스크롤·겹침에 가리지 않게).
// body 에 두면 위쪽 메뉴(File·View 등)·대화 상자보다 위에 그려진다: 편집 영역은 z-index 0 인 쌓임 단위라
// 그 안에 두면 메뉴·대화 상자가 늘 테두리를 덮는다. z-index 900 은 편집 영역 안의 드롭다운(1000)보다 아래다
const HOST = '.ide-redesign-body, .ide-react-main'
let box: HTMLDivElement | null = null
let ro: ResizeObserver | null = null

function place() {
  if (!box) return
  const r = marked?.isConnected ? marked.getBoundingClientRect() : null
  if (!r || r.width < 20 || r.height < 20) {
    box.style.display = 'none'
    return
  }
  let left = r.left
  let right = r.right
  // 편집기 안에 붙은 검토 패널(코멘트 사이드바)은 테두리 밖으로 뺀다
  const panel = marked?.querySelector('.review-panel-container .review-panel-inner, .review-panel-container')
  const pr = panel?.getBoundingClientRect()
  if (pr && pr.width > 4 && pr.height > 4) {
    if (pr.left <= left + 4 && pr.right < right) left = Math.max(left, pr.right)
    else if (pr.right >= right - 4 && pr.left > left) right = Math.min(right, pr.left)
  }
  // 편집기 아래에 붙는 찾기·바꾸기 창(.cm-panels-bottom)은 테두리 밖으로 뺀다 (테두리가 입력칸을 가로지르지 않게)
  let bottom = r.bottom
  const bp = marked?.querySelector('.cm-panels-bottom')?.getBoundingClientRect()
  if (bp && bp.height > 4 && bp.top > r.top + 20 && bp.top < bottom) bottom = bp.top
  const host = marked?.closest(HOST) ?? document.querySelector(HOST) ?? document.body
  if (box.parentElement !== host) host.append(box)
  Object.assign(box.style, {
    display: 'block',
    left: `${left}px`,
    top: `${r.top}px`,
    width: `${right - left}px`,
    height: `${bottom - r.top}px`,
  })
}

function paneOf(target: EventTarget | null): { pane: Pane; el: Element } | null {
  const t = target as Element | null
  if (!t || typeof t.closest !== 'function') return null
  const pdf = t.closest('.pdfjs-viewer')
  if (pdf) return { pane: 'pdf', el: pdf.closest('.pdf-viewer') ?? pdf }
  // 본 편집기만 (코멘트 입력 같은 작은 편집기는 빼고)
  const cm = t.closest('.cm-editor')
  if (cm && !t.closest('.review-panel, [class*="review-panel"]')) return { pane: 'editor', el: cm }
  return null
}

function mark(el: Element | null) {
  if (marked !== el) {
    ro?.disconnect()
    marked = el
    if (el) ro?.observe(el)
  }
  place()
}

function setActive(hit: { pane: Pane; el: Element }) {
  active = hit.pane
  mark(hit.el)
}

/** 활성인 쪽이 다시 그려졌으면(레이아웃 바꾸기, 파일 열기) 새 요소에 붙인다 */
function remark() {
  if (marked?.isConnected) return place()
  const sel = active === 'pdf' ? '.pdfjs-viewer' : '.cm-editor'
  const found = Array.from(document.querySelectorAll(sel))
    .map(e => paneOf(e))
    .find(Boolean)
  mark(found ? found.el : null)
}

/** Alt+←/→: 편집기·PDF 로 옮긴다. 옮길 곳이 화면에 없으면 false */
function switchTo(pane: Pane) {
  if (pane === 'editor') {
    const view = editorBridge.getView()
    if (!view || !view.dom.isConnected || (view.dom as HTMLElement).offsetParent === null) return false
    view.focus()
    setActive({ pane, el: view.dom })
    return true
  }
  const inner = document.querySelector<HTMLElement>('.pdfjs-viewer-inner')
  if (!inner || inner.offsetParent === null) return false
  inner.focus({ preventScroll: true })
  const hit = paneOf(inner)
  if (hit) setActive(hit)
  return true
}

export function useActivePane() {
  useEffect(() => {
    box = document.createElement('div')
    Object.assign(box.style, {
      position: 'fixed',
      pointerEvents: 'none',
      zIndex: '900',
      border: '2px solid #22c55e',
      borderRadius: '3px',
      boxSizing: 'border-box',
      display: 'none',
    })
    box.className = 'paper-active-pane-box'
    document.body.append(box)
    ro = new ResizeObserver(place)
    const on = (e: Event) => {
      const hit = paneOf(e.target)
      if (hit) setActive(hit)
    }
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
      if (switchTo(e.key === 'ArrowLeft' ? 'editor' : 'pdf')) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    window.addEventListener('pointerdown', on, true)
    window.addEventListener('focusin', on, true)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('resize', place)
    const timer = window.setInterval(remark, 500)
    remark()
    return () => {
      window.removeEventListener('pointerdown', on, true)
      window.removeEventListener('focusin', on, true)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('resize', place)
      window.clearInterval(timer)
      ro?.disconnect()
      ro = null
      marked = null
      box?.remove()
      box = null
    }
  }, [])
}
