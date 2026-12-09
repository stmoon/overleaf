// PDF 미리보기에 붙는 것들
//  - 읽기 도움(util/pdf-reader.ts): Ctrl(⌘)+마우스 단어 뜻, 문장 클릭 → 칠하기·한 줄 번역·아래 문단 해석
//  - [영문] [한글] 탭: 컴파일이 만든 output.pdf / output-ko.pdf 를 바꿔 본다
//  - "한글 PDF 자동 생성" 선택(프로젝트마다): 켜면 컴파일할 때 reading.md 번역으로 한글 PDF 도 만든다
import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { getJSON, postJSON } from '@/infrastructure/fetch-json'
import { useDetachCompileContext } from '@/shared/context/detach-compile-context'
import { useProjectContext } from '@/shared/context/project-context'
import { PdfReader, Wrapper } from '../util/pdf-reader'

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
  const [message, setMessage] = useState<string | null>(null)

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
    const r = new PdfReader(wrapper)
    return () => r.destroy()
  }, [wrapper])

  useEffect(() => {
    getJSON<{ enabled: boolean }>(`/project/${projectId}/paper/korean-pdf`)
      .then(r => setEnabled(r.enabled))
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
