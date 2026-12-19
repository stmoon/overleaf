// 편집기·PDF 아래의 "문단 해석" 패널 (PaperReviewer 아래쪽 패널처럼).
//  - 맨 위 한 줄: 편집기·PDF 에서 누른 문장의 번역
//  - 아래: 편집기 커서가 있는 문단, 또는 PDF 에서 누른 문장의 원고 문단을 한국어 번역으로만 (영문 없이)
//  - 준비되지 않은 문장은 "바로 번역" 으로 묻는다
//  - 문장을 누르면 편집기에서 그 문장으로 간다
//  - Ctrl(⌘)+Shift+Enter: 마우스가 있는 쪽(원고 또는 PDF)을 전체 화면으로, 다시 누르면 나란히
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLayoutContext } from '@/shared/context/layout-context'
import { editorBridge } from '../util/editor-bridge'
import { useActivePane } from '../util/active-pane'
import { centerOn, gotoParagraph, useParagraphNumbersToggle } from '../util/paragraph-numbers'
import {
  onPrepChange,
  paragraphMeaning,
  paragraphMeaningReady,
  prepStatus,
  sentencePrep,
  translationOf,
} from '../util/prep-client'
import { paragraphAt, paragraphContext, SourceParagraph } from '../util/prep-text'
import { READ_EVENT, ReadEventDetail } from '../util/pdf-reader'
import { sourceParagraphs } from '../util/source-index'
import { setMathText } from '../util/math-text'
import { withRealRefs } from '../util/ref-numbers'
import { onAux } from '../extensions/paper-visual'
import { setCompileInfo, setProjectFiles } from '../util/compile-info'
import { useFileTreeData } from '@/shared/context/file-tree-data-context'
import { onSelectedSentence, selectedSentence, setSelectedSentence } from '../util/selected-sentence'
import { useDetachCompileContext } from '@/shared/context/detach-compile-context'
import { useProjectContext } from '@/shared/context/project-context'
import { useFileTreePathContext } from '@/features/file-tree/contexts/file-tree-path'
import { useEditorManagerContext } from '@/features/ide-react/context/editor-manager-context'
import { useEditorOpenDocContext } from '@/features/ide-react/context/editor-open-doc-context'
import { useThemeToggle } from '../util/theme-toggle'
import {
  cachedSummary,
  headingAt,
  OutlineItem,
  SECTION_EVENT,
  SectionEventDetail,
  sectionOutline,
  summarizeParagraphs,
} from '../util/section-outline'
import { errorMessage } from '../util/api'
import { useRailToggle } from '../util/rail-toggle'
import { useFontSizeKeys } from '../util/font-size-keys'
import {
  numberInOpenFile,
  refreshNumbering,
  setDocOpener,
  setNumberingProject,
  setOpenPath,
} from '../util/paper-numbering'

const HEIGHT_KEY = 'paper-read-panel-height'
const OPEN_KEY = 'paper-read-panel-open'
const C = {
  border: 'var(--border-divider, #d9d9d9)',
  bg: 'var(--bg-primary-themed, #fff)',
  head: 'var(--bg-secondary-themed, #f4f5f6)',
  text: 'var(--content-primary-themed, #1b222c)',
  dim: 'var(--content-secondary-themed, #5d6879)',
  // 번역은 테마의 기본 글자색(어두운 테마 흰색, 밝은 테마 검정)으로 잘 보이게
  tr: 'var(--content-primary-themed, #1b222c)',
  accent: '#a78bfa',
  cur: 'rgba(124, 58, 237, .14)',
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

/** 즉석 번역에 함께 보낼 문맥: 편집기 원고에서 그 문장이 든 문단과 앞 문단 (없으면 '') */
function contextOf(key: string) {
  const v = editorBridge.getView()
  return v ? paragraphContext(sourceParagraphs(v.state.doc), key) : ''
}

/** 수식을 그려 보여 주는 글 (MathJax 가 DOM 을 바꾸므로 React 가 자식을 그리지 않는다) */
function MathText({ text, style }: { text: string; style?: React.CSSProperties }) {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (ref.current) setMathText(ref.current, text)
  }, [text])
  return <span ref={ref} style={style} />
}

/** 마지막 컴파일 결과와 열린 파일 경로를 Visual 편집기 장식(그림·표 PDF, 인용 번호)에 알린다 */
/** 파일 트리의 모든 파일 경로 (그림 찾기용) */
function useProjectFilesBridge() {
  const { fileTreeData } = useFileTreeData() as any
  useEffect(() => {
    const out: string[] = []
    const walk = (folder: any, prefix: string) => {
      for (const f of folder?.fileRefs || []) out.push(prefix + f.name)
      for (const d of folder?.folders || []) walk(d, `${prefix}${d.name}/`)
    }
    walk(fileTreeData, '')
    setProjectFiles(out)
  }, [fileTreeData])
}

/** 논문 전체 문단 번호: 프로젝트·열린 파일·파일 열기를 알려 주고, 컴파일하거나 파일을 바꾸면 원고를 다시 받는다 */
function useNumberingBridge() {
  const { projectId } = useProjectContext()
  const { pdfFile } = useDetachCompileContext() as any
  const { pathInFolder } = useFileTreePathContext()
  const { getCurrentDocumentId, openDocWithId } = useEditorManagerContext()
  const { openDocName, currentDocumentId } = useEditorOpenDocContext()
  useEffect(() => {
    setNumberingProject(projectId)
  }, [projectId])
  useEffect(() => {
    const docId = getCurrentDocumentId()
    setOpenPath(docId ? pathInFolder(docId) : null)
    refreshNumbering()
  }, [openDocName, currentDocumentId, getCurrentDocumentId, pathInFolder])
  useEffect(() => {
    // 컴파일하면 원고가 바뀌었을 수 있다 (다른 사람·MCP 가 고친 장절 파일)
    if (pdfFile?.pdfUrl) refreshNumbering()
  }, [pdfFile])
  useEffect(() => {
    setDocOpener((docId, line) => {
      openDocWithId(docId, line > 0 ? { gotoLine: line } : {})
    })
    return () => setDocOpener(null)
  }, [openDocWithId])
}

function useCompileBridge() {
  useNumberingBridge()
  useProjectFilesBridge()
  const { projectId, project } = useProjectContext()
  const { pdfFile, clsiServerId, fileList } = useDetachCompileContext() as any
  const { pathInFolder, dirname } = useFileTreePathContext()
  const { getCurrentDocumentId } = useEditorManagerContext()
  const { openDocName } = useEditorOpenDocContext()
  useEffect(() => {
    if (!pdfFile?.pdfUrl) return setCompileInfo(null)
    const docId = getCurrentDocumentId()
    const rootDocId = project?.rootDocId
    let file = docId ? pathInFolder(docId) : null
    // SyncTeX 는 folder/main.tex 를 folder/./main.tex 로 본다 (use-synctex 와 같다)
    const rootDir = rootDocId ? dirname(rootDocId) : null
    if (file && rootDir) file = file.replace(RegExp(`^${rootDir}`), `${rootDir}/.`)
    const files = [...(fileList?.top || []), ...(fileList?.other || [])]
    const aux = files.find((f: any) => f.path === 'output.aux')
    setCompileInfo({
      projectId,
      pdfUrl: pdfFile.pdfUrl,
      auxUrl: aux?.url,
      build: pdfFile.build,
      editorId: pdfFile.editorId,
      clsiServerId,
      file,
    })
  }, [pdfFile, clsiServerId, fileList, projectId, project, openDocName, pathInFolder, dirname, getCurrentDocumentId])
}

const liveTr = new Map<string, string>()

/** Ctrl(⌘)+Shift+Enter: 마우스(또는 포커스)가 있는 쪽을 전체 화면으로 / 다시 나란히 */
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
      // Ctrl+Shift+Enter (맥은 ⌘+Shift+Enter 도)
      if (e.key !== 'Enter' || !e.shiftKey || !(e.ctrlKey || e.metaKey) || e.altKey) return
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
  useThemeToggle()
  useRailToggle()
  useFontSizeKeys()
  useActivePane()
  useParagraphNumbersToggle()
  useCompileBridge()
  const [open, setOpen] = useState(() => load(OPEN_KEY, true))
  const [height, setHeight] = useState(() => load(HEIGHT_KEY, 220))
  const [pos, setPos] = useState<number | null>(null) // 문단을 고른 원고 위치
  const [current, setCurrent] = useState<string | null>(null) // 고른 문장
  const [notFound, setNotFound] = useState(false)
  const [, setTick] = useState(0)
  const rerender = useCallback(() => setTick(t => t + 1), [])
  const listRef = useRef<HTMLDivElement>(null)
  const [selected, setSelected] = useState<string | null>(selectedSentence)
  const [selectedTr, setSelectedTr] = useState('')
  useEffect(() => onSelectedSentence(setSelected), [])

  // 장절 구조: 제목을 누르면 그 장절의 하위 제목과 문단별 한 줄 요약
  const [outline, setOutline] = useState<{
    title: string
    from: number
    items: OutlineItem[]
    sums: string[]
    loading: boolean
    error?: string
  } | null>(null)
  const outlineReq = useRef(0)
  useEffect(() => {
    const onSection = (e: Event) => {
      const view = editorBridge.getView()
      if (!view) return
      const head = headingAt(view.state.doc, (e as CustomEvent<SectionEventDetail>).detail.pos)
      if (!head) return
      setSelectedSentence(null)
      const items = sectionOutline(view.state.doc, head)
      const paras = items.filter((x): x is Extract<OutlineItem, { kind: 'para' }> => x.kind === 'para')
      const sums = paras.map(p => cachedSummary(p.text) ?? '')
      const need = sums.some(x => !x)
      const req = ++outlineReq.current
      setOutline({ title: head.title, from: head.from, items, sums, loading: need })
      if (!need) return
      summarizeParagraphs(head.title, paras.map(p => p.text))
        .then(all => {
          if (req === outlineReq.current) setOutline(o => o && { ...o, sums: all, loading: false })
        })
        .catch(err => {
          if (req === outlineReq.current)
            setOutline(o => o && { ...o, loading: false, error: errorMessage(err) })
        })
    }
    window.addEventListener(SECTION_EVENT, onSection)
    return () => window.removeEventListener(SECTION_EVENT, onSection)
  }, [])
  // 문장을 고르면(편집기·PDF) 장절 구조 대신 문단 해석으로
  useEffect(() => {
    if (selected) {
      outlineReq.current++
      setOutline(null)
    }
  }, [selected])
  useEffect(() => {
    if (!selected) return setSelectedTr('')
    const ready = sentencePrep(selected)?.tr
    if (ready) return setSelectedTr(ready)
    let live = true
    setSelectedTr('…')
    translationOf(selected, contextOf(selected)).then(tr => live && setSelectedTr(tr))
    return () => {
      live = false
    }
  }, [selected])
  const panelRef = useRef<HTMLDivElement>(null)

  // 화면 맨 아래에 붙는 것들(검토 패널의 아래 탭 등)이 이 패널을 가리지 않게 높이를 알린다
  useEffect(() => {
    const el = panelRef.current
    if (!el) return
    const root = document.documentElement
    if (!document.getElementById('paper-read-panel-style')) {
      const st = document.createElement('style')
      st.id = 'paper-read-panel-style'
      st.textContent = '.review-panel-footer { bottom: var(--paper-read-panel-height, 0px) !important; }'
      document.head.append(st)
    }
    const ro = new ResizeObserver(() =>
      root.style.setProperty('--paper-read-panel-height', `${el.offsetHeight}px`)
    )
    ro.observe(el)
    return () => {
      ro.disconnect()
      root.style.removeProperty('--paper-read-panel-height')
    }
  }, [])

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
      outlineReq.current++
      setOutline(null)
      // 접어 둔 패널은 문장을 눌러도 접힌 채로 둔다 (펴기를 눌러야 열린다)
      setPos(sentence.from)
      setCurrent(sentence.key)
      // 편집기도 그 문장으로 (포커스는 옮기지 않는다)
      const view = editorBridge.getView()
      if (view) {
        view.dispatch({
          selection: { anchor: sentence.from },
          effects: centerOn(sentence.from, sentence.to),
        })
      }
    }
    window.addEventListener(READ_EVENT, onRead)
    return () => window.removeEventListener(READ_EVENT, onRead)
  }, [])

  useEffect(() => onPrepChange(rerender), [rerender])
  useEffect(() => onAux(rerender), [rerender])

  // 고른 문장이 보이게
  useEffect(() => {
    listRef.current
      ?.querySelector('[data-current="true"]')
      ?.scrollIntoView({ block: 'nearest' })
  }, [current, pos, open])

  const view = editorBridge.getView()
  const paragraph: SourceParagraph | null =
    view && pos != null ? paragraphAt(sourceParagraphs(view.state.doc), pos) : null

  // 문단 의미 해석: 문단 원문(과 앞 문단)으로 묻는다. 고치는 중에는 잠깐 기다렸다가 묻는다
  const paraSource = view && paragraph ? view.state.sliceDoc(paragraph.from, paragraph.to) : ''
  const prevSource = (() => {
    if (!view || !paragraph) return ''
    const all = sourceParagraphs(view.state.doc)
    const prev = all[all.indexOf(paragraph) - 1]
    return prev ? view.state.sliceDoc(prev.from, prev.to) : ''
  })()
  const [meaning, setMeaning] = useState<{ src: string; text: string; error?: boolean } | null>(null)
  useEffect(() => {
    if (!open || outline || !paraSource.trim()) return
    const ready = paragraphMeaningReady(paraSource)
    if (ready) {
      setMeaning({ src: paraSource, text: ready })
      return
    }
    let alive = true
    const t = window.setTimeout(() => {
      paragraphMeaning(paraSource, prevSource).then(
        text => alive && setMeaning({ src: paraSource, text }),
        err => alive && setMeaning({ src: paraSource, text: `⚠ ${errorMessage(err)}`, error: true })
      )
    }, 600)
    return () => {
      alive = false
      window.clearTimeout(t)
    }
  }, [open, outline, paraSource, prevSource])
  const meaningText = meaning && meaning.src === paraSource ? meaning : null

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
    v.dispatch({ selection: { anchor: from, head: to }, effects: centerOn(from, to) })
    v.focus()
  }

  async function translateNow(key: string) {
    liveTr.set(key, '...')
    rerender()
    liveTr.set(key, await translationOf(key, contextOf(key)))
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
      ref={panelRef}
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
      {/* 한 문장 해석은 패널을 접어도 보인다 (접히는 것은 아래 문단 해석) */}
      {selected && (
        <div
          className="paper-read-sentence"
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: 8,
            padding: '6px 12px',
            borderBottom: `1px solid ${C.border}`,
            borderLeft: `4px solid ${C.accent}`,
            background: C.cur,
            flex: 'none',
          }}
        >
          <div style={{ flex: 1, color: C.tr, fontSize: 15.5, fontWeight: 500, lineHeight: 1.6 }}>
            <MathText text={selected ? withRealRefs(selected, selectedTr) : selectedTr} />
          </div>
          <button
            type="button"
            className="btn btn-link btn-sm"
            title="닫기"
            style={{ padding: '0 4px', color: C.dim, textDecoration: 'none' }}
            onClick={() => setSelectedSentence(null)}
          >
            ✕
          </button>
        </div>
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
        <b style={{ fontWeight: 600 }}>{outline ? '장절 구조' : '문단 해석 (의미 해석)'}</b>
        <span style={{ flex: 1 }} />
        {status && (
          <span title={st?.error || undefined} style={{ color: C.accent, fontSize: 12 }}>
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
          {outline && (
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '2px 0 6px' }}>
                <b
                  style={{ fontSize: 15, cursor: 'pointer' }}
                  title="편집기에서 이 제목으로"
                  onClick={() => goTo(outline.from, outline.from)}
                >
                  {outline.title}
                </b>
                {outline.loading && <span style={{ color: C.accent, fontSize: 12 }}>요약 만드는 중…</span>}
                {outline.error && <span style={{ color: '#d9534f', fontSize: 12 }}>요약 실패: {outline.error}</span>}
                <span style={{ flex: 1 }} />
                <button
                  type="button"
                  className="btn btn-link btn-sm"
                  title="닫고 문단 해석으로"
                  style={{ padding: '0 4px', color: C.dim, textDecoration: 'none' }}
                  onClick={() => {
                    outlineReq.current++
                    setOutline(null)
                  }}
                >
                  ✕
                </button>
              </div>
              {(() => {
                let n = -1
                const base = Math.min(
                  ...outline.items.filter(x => x.kind === 'heading').map(x => (x as { level: number }).level),
                  99
                )
                if (!outline.items.length)
                  return <div style={{ color: C.dim }}>이 장절에는 본문 문단이 없습니다.</div>
                return outline.items.map(item => {
                  if (item.kind === 'heading') {
                    return (
                      <div
                        key={`h${item.from}`}
                        onClick={() => goTo(item.from, item.from)}
                        title="편집기에서 이 제목으로"
                        style={{
                          margin: '8px 0 2px',
                          paddingLeft: (item.level - base) * 16,
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        {item.title}
                      </div>
                    )
                  }
                  n++
                  const sum = outline.sums[n]
                  const depth = (() => {
                    const prev = [...outline.items.slice(0, outline.items.indexOf(item))]
                      .reverse()
                      .find(x => x.kind === 'heading') as { level: number } | undefined
                    return prev ? prev.level - base + 1 : 0
                  })()
                  return (
                    <div
                      key={`p${item.from}`}
                      onClick={() => gotoParagraph(item.n, 'panel')}
                      title={`P${item.n} — 누르면 편집기와 PDF 에서 이 문단으로\n\n${item.text.slice(0, 300)}`}
                      style={{
                        display: 'flex',
                        gap: 6,
                        paddingLeft: depth * 16,
                        lineHeight: 1.7,
                        fontSize: 14,
                        color: C.tr,
                        cursor: 'pointer',
                      }}
                    >
                      <span style={{ color: C.accent }}>•</span>
                      <a
                        href={`#P${item.n}`}
                        onClick={e => {
                          e.preventDefault()
                          e.stopPropagation()
                          gotoParagraph(item.n, 'panel')
                        }}
                        style={{
                          flex: 'none',
                          minWidth: 30,
                          color: C.accent,
                          fontWeight: 600,
                          fontSize: 12.5,
                          textDecoration: 'underline',
                        }}
                      >
                        P{item.n}
                      </a>
                      <span>
                        {sum || (
                          <span style={{ color: C.dim, fontSize: 12.5 }}>
                            {outline.loading ? '…' : item.text.slice(0, 80) + '…'}
                          </span>
                        )}
                      </span>
                    </div>
                  )
                })
              })()}
            </div>
          )}
          {!outline && notFound && (
            <div style={{ color: C.dim }}>
              PDF 에서 누른 문장을 원고에서 찾지 못했습니다 (그림·표 안 글이거나, 원고를 고친 뒤 아직 다시 컴파일하지 않았을 수 있습니다).
            </div>
          )}
          {!outline && !notFound && !paragraph && (
            <div style={{ color: C.dim }}>
              본문 문단에 커서를 두거나 PDF 에서 문장을 누르면, 그 문단의 한국어 해석이 여기 나옵니다.
            </div>
          )}
          {!outline && !notFound && paragraph && (
            <div style={{ margin: '2px 0 6px', color: C.tr, fontSize: 14.5, lineHeight: 1.8 }}>
              {meaningText ? (
                <MathText
                  text={meaningText.error ? meaningText.text : withRealRefs(paraSource, meaningText.text)}
                  style={meaningText.error ? { color: C.dim, fontSize: 12.5 } : undefined}
                />
              ) : (
                <span style={{ color: C.dim, fontSize: 12.5 }}>문단의 뜻을 풀어 쓰는 중…</span>
              )}
            </div>
          )}
          {!outline && !notFound && paragraph && (
            <details style={{ marginTop: 4 }}>
              <summary style={{ cursor: 'pointer', color: C.dim, fontSize: 12.5 }}>문장별 번역</summary>
            <p style={{ margin: '2px 0', color: C.tr, fontSize: 14.5, lineHeight: 1.8 }}>
              {view && (() => {
                const i = sourceParagraphs(view.state.doc).indexOf(paragraph)
                const n = i < 0 ? 0 : numberInOpenFile(i)
                return n > 0 ? (
                  <a
                    href={`#P${n}`}
                    title="편집기와 PDF 에서 이 문단으로"
                    onClick={e => {
                      e.preventDefault()
                      gotoParagraph(n, 'panel')
                    }}
                    style={{ color: C.accent, fontWeight: 600, fontSize: 12.5, marginRight: 6 }}
                  >
                    P{n}
                  </a>
                ) : null
              })()}
              {paragraph.sentences.map(s => {
                const raw = sentencePrep(s.key)?.tr || liveTr.get(s.key)
                // 그림·표·식 번호는 컴파일 결과의 실제 번호로
                const tr = raw ? withRealRefs(s.key, raw) : raw
                const isCur = s.key === current
                return (
                  <span
                    key={`${s.from}:${s.key}`}
                    data-current={isCur}
                    onClick={() => goTo(s.from, s.to)}
                    title="편집기에서 이 문장으로"
                    style={{
                      cursor: 'pointer',
                      borderRadius: 3,
                      padding: '1px 0',
                      background: isCur ? C.cur : 'transparent',
                      boxShadow: isCur ? `inset 0 -2px 0 ${C.accent}` : 'none',
                    }}
                  >
                    {tr ? (
                      <MathText text={tr} />
                    ) : (
                      <span style={{ color: C.dim, fontSize: 12 }}>
                        [{st?.status === 'running' ? '해석 준비 중' : '해석 없음'}{' '}
                        <button
                          type="button"
                          className="btn btn-link btn-sm"
                          style={{ padding: 0, fontSize: 12, verticalAlign: 'baseline' }}
                          onClick={e => {
                            e.stopPropagation()
                            translateNow(s.key)
                          }}
                        >
                          바로 번역
                        </button>
                        ]
                      </span>
                    )}{' '}
                  </span>
                )
              })}
            </p>
            </details>
          )}
        </div>
      )}
    </div>
  )
}
