// 편집기·PDF 아래의 "문단 해석" 패널 (PaperReviewer 아래쪽 패널처럼).
//  - 편집기 커서가 있는 문단, 또는 PDF 에서 누른 문장의 원고 문단을 문장마다 보여준다:
//    영어 원문 / 한국어 번역 / 어려운 단어 뜻 (원고 LaTeX·Markdown 문장으로 미리 준비한 것)
//  - 준비되지 않은 문장은 "바로 번역" 으로 묻는다
//  - 문장을 누르면 편집기에서 그 문장으로 간다
//  - Alt+Enter: 마우스가 있는 쪽(원고 또는 PDF)을 전체 화면으로, 다시 누르면 나란히
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLayoutContext } from '@/shared/context/layout-context'
import { aiApi, errorMessage, usableProvider } from '../util/api'
import { editorBridge } from '../util/editor-bridge'
import { onPrepChange, prepStatus, sentencePrep } from '../util/prep-client'
import { paragraphAt, SourceParagraph } from '../util/prep-text'
import { READ_EVENT, ReadEventDetail } from '../util/pdf-reader'
import { sourceParagraphs } from '../util/source-index'

const HEIGHT_KEY = 'paper-read-panel-height'
const OPEN_KEY = 'paper-read-panel-open'
const C = {
  border: 'var(--border-divider, #d9d9d9)',
  bg: 'var(--bg-primary-themed, #fff)',
  head: 'var(--bg-secondary-themed, #f4f5f6)',
  text: 'var(--content-primary-themed, #1b222c)',
  dim: 'var(--content-secondary-themed, #5d6879)',
  tr: '#6d28d9',
  cur: 'rgba(124, 58, 237, .10)',
}

function load<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key)
    return v == null ? fallback : (JSON.parse(v) as T)
  } catch {
    return fallback
  }
}
function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {}
}

const liveTr = new Map<string, string>()

/** Alt+Enter: 마우스(또는 포커스)가 있는 쪽을 전체 화면으로 / 다시 나란히 */
function useFullscreenToggle() {
  const { pdfLayout, changeLayout, setView } = useLayoutContext()
  // 마우스가 마지막으로 있던 쪽 (아래 패널·도구 막대 위에서는 바꾸지 않는다)
  const lastPane = useRef<'editor' | 'pdf'>('editor')
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const el = e.target as Element | null
      if (el?.closest?.('.ide-redesign-pdf-container')) lastPane.current = 'pdf'
      else if (el?.closest?.('.ide-redesign-editor-container')) lastPane.current = 'editor'
    }
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.key !== 'Enter' || e.ctrlKey || e.metaKey || e.shiftKey) return
      e.preventDefault()
      e.stopPropagation()
      if (pdfLayout === 'flat') return changeLayout('sideBySide')
      const inPdf = lastPane.current === 'pdf'
      changeLayout('flat', inPdf ? 'pdf' : 'editor')
      // changeLayout 은 'editor' 일 때 이전 화면으로 되돌리므로 직접 정한다
      if (!inPdf) setView('editor')
    }
    window.addEventListener('mousemove', onMove, { passive: true, capture: true })
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('mousemove', onMove, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [pdfLayout, changeLayout, setView])
}

export default function ReadingPanel() {
  useFullscreenToggle()
  const [open, setOpen] = useState(() => load(OPEN_KEY, true))
  const [height, setHeight] = useState(() => load(HEIGHT_KEY, 220))
  const [pos, setPos] = useState<number | null>(null) // 문단을 고른 원고 위치
  const [current, setCurrent] = useState<string | null>(null) // 고른 문장
  const [notFound, setNotFound] = useState(false)
  const [, setTick] = useState(0)
  const rerender = useCallback(() => setTick(t => t + 1), [])
  const listRef = useRef<HTMLDivElement>(null)

  // 편집기 커서를 따라간다
  useEffect(() => {
    let timer: number | null = null
    const follow = () => {
      if (timer != null) window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        const view = editorBridge.getView()
        if (!view) return
        const head = view.state.selection.main.head
        const p = paragraphAt(sourceParagraphs(view.state.doc), head)
        setNotFound(false)
        setPos(head)
        setCurrent(p?.sentences.find(s => head >= s.from && head <= s.to)?.key ?? null)
      }, 150)
    }
    follow()
    const off = editorBridge.subscribe(follow)
    return () => {
      off()
      if (timer != null) window.clearTimeout(timer)
    }
  }, [])

  // PDF 에서 누른 문장
  useEffect(() => {
    const onRead = (e: Event) => {
      const { paragraph, sentence } = (e as CustomEvent<ReadEventDetail>).detail
      if (!paragraph || !sentence) {
        setNotFound(true)
        return
      }
      setNotFound(false)
      setOpen(true)
      setPos(sentence.from)
      setCurrent(sentence.key)
      // 편집기도 그 문장으로 (포커스는 옮기지 않는다)
      const view = editorBridge.getView()
      if (view) {
        view.dispatch({
          selection: { anchor: sentence.from },
          scrollIntoView: true,
        })
      }
    }
    window.addEventListener(READ_EVENT, onRead)
    return () => window.removeEventListener(READ_EVENT, onRead)
  }, [])

  useEffect(() => onPrepChange(rerender), [rerender])

  // 고른 문장이 보이게
  useEffect(() => {
    listRef.current
      ?.querySelector('[data-current="true"]')
      ?.scrollIntoView({ block: 'nearest' })
  }, [current, pos, open])

  const view = editorBridge.getView()
  const paragraph: SourceParagraph | null =
    view && pos != null ? paragraphAt(sourceParagraphs(view.state.doc), pos) : null

  function toggle() {
    setOpen(o => {
      save(OPEN_KEY, !o)
      return !o
    })
  }

  function startResize(e: React.MouseEvent) {
    e.preventDefault()
    const y0 = e.clientY
    const h0 = height
    const move = (ev: MouseEvent) => {
      const h = Math.min(Math.max(80, h0 + (y0 - ev.clientY)), window.innerHeight * 0.7)
      setHeight(h)
    }
    const up = (ev: MouseEvent) => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      save(HEIGHT_KEY, Math.min(Math.max(80, h0 + (y0 - ev.clientY)), window.innerHeight * 0.7))
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  function goTo(from: number, to: number) {
    const v = editorBridge.getView()
    if (!v) return
    v.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true })
    v.focus()
  }

  async function translateNow(key: string) {
    liveTr.set(key, '...')
    rerender()
    try {
      const provider = await usableProvider()
      const r = await aiApi.define({ provider, kind: 'translate', word: '-', sentence: key })
      liveTr.set(key, r.text.trim())
    } catch (err) {
      liveTr.set(key, `⚠ ${errorMessage(err)}`)
    }
    rerender()
  }

  const st = prepStatus()
  const status =
    st?.status === 'running' && st.total
      ? `해석 준비 ${Math.floor((st.done / st.total) * 100)}%`
      : st?.status === 'error'
        ? '해석 준비 일부 실패'
        : null

  return (
    <div
      className="paper-read-panel"
      style={{
        flex: 'none',
        display: 'flex',
        flexDirection: 'column',
        height: open ? height : 'auto',
        borderTop: `1px solid ${C.border}`,
        background: C.bg,
        color: C.text,
        font: '13px/1.55 "Pretendard", "Noto Sans KR", sans-serif',
      }}
    >
      {open && (
        <div
          onMouseDown={startResize}
          title="끌어서 높이 조절"
          style={{ height: 5, marginTop: -3, cursor: 'row-resize', flex: 'none' }}
        />
      )}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          padding: '3px 10px',
          background: C.head,
          flex: 'none',
        }}
      >
        <b style={{ fontWeight: 600 }}>문단 해석</b>
        <span style={{ color: C.dim, fontSize: 12 }}>
          편집기 커서나 PDF 문장 클릭 · Ctrl(⌘)+마우스 단어 뜻 · Alt+Enter 전체 화면
        </span>
        <span style={{ flex: 1 }} />
        {status && (
          <span title={st?.error || undefined} style={{ color: C.tr, fontSize: 12 }}>
            {status}
          </span>
        )}
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          style={{ padding: '0 10px' }}
          onClick={toggle}
        >
          {open ? '접기' : '펴기'}
        </button>
      </div>
      {open && (
        <div ref={listRef} style={{ flex: 1, overflowY: 'auto', padding: '6px 12px' }}>
          {notFound && (
            <div style={{ color: C.dim }}>
              PDF 에서 누른 문장을 편집기에 열린 파일에서 찾지 못했습니다. 그 문장이 든 파일을 열어 주세요.
            </div>
          )}
          {!notFound && !paragraph && (
            <div style={{ color: C.dim }}>
              본문 문단에 커서를 두거나 PDF 에서 문장을 누르면, 그 문단의 문장마다 번역과 어려운 단어 뜻이 여기 나옵니다.
            </div>
          )}
          {!notFound &&
            paragraph?.sentences.map(s => {
              const prep = sentencePrep(s.key)
              const live = liveTr.get(s.key)
              const isCur = s.key === current
              return (
                <div
                  key={`${s.from}:${s.key}`}
                  data-current={isCur}
                  style={{
                    padding: '5px 8px',
                    margin: '2px 0',
                    borderRadius: 6,
                    background: isCur ? C.cur : 'transparent',
                    borderLeft: `3px solid ${isCur ? '#7c3aed' : 'transparent'}`,
                  }}
                >
                  <div
                    onClick={() => goTo(s.from, s.to)}
                    title="편집기에서 이 문장으로"
                    style={{ color: C.dim, cursor: 'pointer', fontSize: 12.5 }}
                  >
                    {s.key}
                  </div>
                  <div style={{ color: C.tr, fontSize: 14 }}>
                    {prep ? (
                      prep.tr
                    ) : live ? (
                      live
                    ) : (
                      <span style={{ color: C.dim, fontSize: 12 }}>
                        {st?.status === 'running' ? '해석 준비 중… ' : '아직 해석이 없습니다. '}
                        <button
                          type="button"
                          className="btn btn-link btn-sm"
                          style={{ padding: 0, fontSize: 12 }}
                          onClick={() => translateNow(s.key)}
                        >
                          바로 번역
                        </button>
                      </span>
                    )}
                  </div>
                  {prep && prep.gl.length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 3 }}>
                      {prep.gl.map(([w, m]) => (
                        <span
                          key={w}
                          style={{
                            fontSize: 11.5,
                            padding: '0 6px',
                            borderRadius: 999,
                            background: '#f3efff',
                            color: '#4c1d95',
                          }}
                        >
                          <b style={{ fontWeight: 600 }}>{w}</b> {m}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
        </div>
      )}
    </div>
  )
}
