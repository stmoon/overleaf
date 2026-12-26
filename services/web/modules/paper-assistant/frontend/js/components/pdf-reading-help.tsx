// PDF 미리보기에 붙는 것들
//  - 읽기 도움(util/pdf-reader.ts): Ctrl(⌘)+마우스 단어 뜻, 문장 클릭 → 칠하기·한 줄 번역·아래 문단 해석
//  - [영문] [한글] 탭: 컴파일이 만든 output.pdf / output-ko.pdf 를 바꿔 본다
//  - "한글 PDF 자동 생성" 선택(프로젝트마다): 켜면 컴파일할 때 reading.md 번역으로 한글 PDF 도 만든다
import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { getJSON, postJSON } from '@/infrastructure/fetch-json'
import { useDetachCompileContext } from '@/shared/context/detach-compile-context'
import { useProjectContext } from '@/shared/context/project-context'
import { NumberStatus, PdfReader, Wrapper } from '../util/pdf-reader'
import { onParagraphNumbers, paragraphNumbersShown } from '../util/paragraph-numbers'

type FullWrapper = Wrapper & {
  url?: string
  loadDocument(args: {
    url: string
    pdfFile: any
    abortController: AbortController
    handleFetchError: (e: any) => void
  }): Promise<void>
}

function findWrapper(): FullWrapper | null {
  const el = document.querySelector('.pdf-viewer .pdfjs-viewer-inner') as
    | (HTMLDivElement & { olPdfJsWrapper?: FullWrapper })
    | null
  return el?.olPdfJsWrapper || null
}

type Lang = 'en' | 'ko'
const KO_PDF = 'output-ko.pdf'

export default function PdfReadingHelp() {
  const { projectId } = useProjectContext()
  const { pdfFile, fileList, startCompile, compiling } = useDetachCompileContext() as any
  const [wrapper, setWrapper] = useState<FullWrapper | null>(null)
  const [host, setHost] = useState<HTMLElement | null>(null)
  const [lang, setLang] = useState<Lang>('en')
  const [enabled, setEnabled] = useState<boolean | null>(null)
  // 한글로 쓴 원고면 영문/한글 탭과 한글 PDF 자동 생성을 보이지 않는다
  const [korean, setKorean] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [numbers, setNumbers] = useState<NumberStatus>({ phase: 'indexing' })
  const [numbersShown, setNumbersShown] = useState(paragraphNumbersShown())

  useEffect(() => onParagraphNumbers(() => setNumbersShown(paragraphNumbersShown())), [])

  // PDF 뷰어는 다시 만들어질 수 있다: 바뀌면 새로 붙는다
  useEffect(() => {
    const check = () => {
      setWrapper(w => findWrapper() ?? (w && document.contains(w.container) ? w : null))
      setHost(h => {
        const el = document.querySelector<HTMLElement>('.pdf-viewer')
        return el && el !== h ? el : h && document.contains(h) ? h : el
      })
    }
    check()
    const t = window.setInterval(check, 1000)
    return () => window.clearInterval(t)
  }, [])

  useEffect(() => {
    if (!wrapper) return
    const r = new PdfReader(wrapper, setNumbers)
    return () => r.destroy()
  }, [wrapper])

  useEffect(() => {
    getJSON<{ enabled: boolean; korean?: boolean }>(`/project/${projectId}/paper/korean-pdf`)
      .then(r => {
        setEnabled(r.enabled)
        setKorean(Boolean(r.korean))
        if (r.korean) setLang('en')
      })
      .catch(() => setEnabled(false))
  }, [projectId])

  const files: { path: string }[] = [...(fileList?.top || []), ...(fileList?.other || [])]
  const hasKo = files.some(f => f.path === KO_PDF)
  const koUrl = pdfFile?.pdfUrl ? pdfFile.pdfUrl.replace(/output\.pdf(?=$|\?)/, KO_PDF) : null

  const show = useCallback(
    (which: Lang) => {
      const w = findWrapper()
      if (!w || !pdfFile?.pdfUrl) return
      const url = which === 'ko' ? koUrl : pdfFile.pdfUrl
      if (!url || w.url === url) return
      w.loadDocument({
        url,
        // 한글 PDF 는 영문 PDF 의 조각 캐시 정보를 쓰면 안 된다
        pdfFile: which === 'ko' ? { ...pdfFile, ranges: [], size: 0, url } : pdfFile,
        abortController: new AbortController(),
        handleFetchError: () => setMessage('한글 PDF 를 불러오지 못했습니다'),
      })
    },
    [pdfFile, koUrl]
  )

  // 탭을 바꾸거나, 새로 컴파일했을 때(뷰어가 영문을 다시 열므로) 고른 쪽을 연다
  useEffect(() => {
    setMessage(null)
    if (lang === 'ko' && !hasKo) {
      setMessage(
        enabled
          ? '한글 PDF 가 아직 없습니다. 다시 컴파일하면 만들어집니다.'
          : '한글 PDF 자동 생성이 꺼져 있습니다. 켜고 컴파일하세요.'
      )
      show('en')
      return
    }
    const t = window.setTimeout(() => show(lang), 300)
    return () => window.clearTimeout(t)
  }, [lang, hasKo, enabled, show, wrapper])

  async function toggleAuto() {
    const next = !enabled
    setEnabled(next)
    try {
      await postJSON(`/project/${projectId}/paper/korean-pdf`, { body: { enabled: next } })
      if (next) {
        setLang('ko')
        startCompile?.()
      } else if (lang === 'ko') {
        setLang('en')
      }
    } catch {
      setEnabled(!next)
    }
  }

  if (!host || !pdfFile?.pdfUrl) return null
  if (getComputedStyle(host).position === 'static') host.style.position = 'relative'
  const tab = (which: Lang, label: string) => (
    <button
      type="button"
      onClick={() => setLang(which)}
      aria-pressed={lang === which}
      style={{
        border: 0,
        padding: '3px 12px',
        font: '600 12.5px "Pretendard", "Noto Sans KR", sans-serif',
        background: lang === which ? '#1f2937' : 'transparent',
        color: lang === which ? '#fff' : '#374151',
        cursor: 'pointer',
      }}
    >
      {label}
    </button>
  )

  return createPortal(
    <div
      className="paper-pdf-tabs"
      style={{
        position: 'absolute',
        top: 8,
        right: 24,
        zIndex: 20,
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        flexWrap: 'wrap',
        justifyContent: 'flex-end',
        maxWidth: 'calc(100% - 48px)',
      }}
    >
      {!korean && (
      <div
        role="tablist"
        aria-label="PDF 언어"
        style={{
          display: 'flex',
          borderRadius: 999,
          overflow: 'hidden',
          background: 'rgba(255,255,255,.95)',
          boxShadow: '0 1px 4px rgba(0,0,0,.25)',
        }}
      >
        {tab('en', '영문')}
        {tab('ko', '한글')}
      </div>
      )}
      {!korean && (
      <label
        title="켜면 컴파일할 때 reading.md 의 번역으로 한글 PDF 도 만듭니다 (컴파일 시간이 두 배쯤 걸립니다)"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 4,
          margin: 0,
          padding: '3px 10px',
          borderRadius: 999,
          background: 'rgba(255,255,255,.95)',
          boxShadow: '0 1px 4px rgba(0,0,0,.25)',
          font: '12px "Pretendard", "Noto Sans KR", sans-serif',
          color: '#374151',
          cursor: 'pointer',
        }}
      >
        <input type="checkbox" checked={Boolean(enabled)} onChange={toggleAuto} disabled={enabled == null} />
        한글 PDF 자동 생성{compiling && enabled ? ' (컴파일 중…)' : ''}
      </label>
      )}
      {numbersShown && <NumberChip s={numbers} />}
      {message && (
        <div
          style={{
            flexBasis: '100%',
            textAlign: 'right',
            font: '12px "Pretendard", "Noto Sans KR", sans-serif',
            color: '#92400e',
          }}
        >
          <span style={{ background: '#fffbeb', padding: '2px 8px', borderRadius: 4 }}>{message}</span>
        </div>
      )}
    </div>,
    host
  )
}

/** PDF 문단 번호가 어디까지 됐는지: 찾는 중 / 몇 개 붙였는지와 기준 파일 */
function NumberChip({ s }: { s: NumberStatus }) {
  let text: string
  let title: string
  let busy = false
  if (s.phase === 'indexing') {
    busy = true
    text = '문단 위치 찾는 중…'
    title = '새 PDF 의 글을 읽어 원고 문단과 맞추고 있습니다. 끝나면 문단 번호(P1, P2, …)가 붙습니다.'
  } else if (s.phase === 'failed') {
    text = '문단 번호 없음 (PDF 글을 읽지 못함)'
    title = '이 PDF 에서 글을 뽑지 못해 문단 번호를 붙일 수 없습니다.'
  } else if (!s.whole) {
    // 원고 전체를 아직 못 받았다: 열린 파일 문단만
    busy = true
    const file = s.file || '열린 파일'
    text = `문단 ${s.found}/${s.total} · ${file}만 (원고 전체 불러오는 중…)`
    title = '논문 전체 원고를 받아 장절 파일까지 번호를 이어 세는 중입니다. 그동안은 열린 파일의 문단만 표시합니다.'
  } else {
    const missing = s.total - s.found
    text =
      s.total === 0
        ? '본문 문단 없음'
        : `문단 ${s.found}/${s.total} · 논문 전체` + (missing > 0 ? ` (${missing}개 PDF 에서 못 찾음)` : '')
    title =
      '문단 번호는 루트 문서에서 \\input 한 장절 파일까지 컴파일 순서대로 논문 전체에서 이어 셉니다.\n' +
      '편집기·장절 구조 패널·MCP(get_outline, read_paragraph)의 P 번호와 같습니다.\n' +
      '다른 파일의 번호를 누르면 그 파일을 열어 그 문단으로 갑니다.\n' +
      (missing > 0 ? '못 찾은 문단은 PDF 글과 원고 문장이 많이 달라(그림·표·수식만 있는 문단 등) 위치를 정하지 못한 것입니다.\n' : '') +
      'Ctrl+Alt+P 로 번호를 숨길 수 있습니다.'
  }
  return (
    <div
      title={title}
      aria-live="polite"
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        padding: '3px 10px',
        borderRadius: 999,
        background: 'rgba(255,255,255,.95)',
        boxShadow: '0 1px 4px rgba(0,0,0,.25)',
        font: '12px "Pretendard", "Noto Sans KR", sans-serif',
        color: s.phase === 'failed' ? '#92400e' : '#5b21b6',
        whiteSpace: 'nowrap',
      }}
    >
      {busy && <span className="paper-pnum-spin" aria-hidden="true" />}
      {text}
    </div>
  )
}
