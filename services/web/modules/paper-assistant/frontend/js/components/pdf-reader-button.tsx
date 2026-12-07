// PDF 미리보기 오른쪽 아래의 "PaperReviewer로 읽기" 버튼.
// 지금 컴파일된 PDF 를 PaperReviewer 에 올리고, 그 읽기 화면(단어 뜻·문장 해석)을 새 탭으로 연다.
// 같은 PDF 는 PaperReviewer 가 같은 논문으로 알아본다(내용 해시). 해석 준비도 이어서 쓴다.
import { useState } from 'react'
import { useDetachCompileContext as useCompileContext } from '@/shared/context/detach-compile-context'
import getMeta from '@/utils/meta'
import MaterialIcon from '@/shared/components/material-icon'
import { projectId } from '../util/api'

export default function PdfReaderButton() {
  const { pdfDownloadUrl } = useCompileContext()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (!pdfDownloadUrl) return null

  async function open() {
    setBusy(true)
    setError(null)
    // 팝업 차단을 피하려고 클릭하자마자 빈 탭을 연다
    const tab = window.open('', '_blank')
    try {
      const pdf = await fetch(pdfDownloadUrl!, { credentials: 'same-origin' })
      if (!pdf.ok) throw new Error(`PDF 를 받지 못했습니다 (HTTP ${pdf.status})`)
      const res = await fetch(`/project/${projectId()}/paper/reader`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/pdf',
          'X-Csrf-Token': getMeta('ol-csrfToken'),
        },
        body: await pdf.blob(),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`)
      if (tab) tab.location.href = data.url
      else window.location.href = data.url
    } catch (err) {
      tab?.close()
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      style={{
        position: 'absolute',
        right: 16,
        bottom: 16,
        zIndex: 10,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-end',
        gap: 6,
      }}
    >
      {error && (
        <div
          role="alert"
          style={{
            maxWidth: 320,
            padding: '6px 10px',
            borderRadius: 6,
            background: '#fdecea',
            color: '#8a1c12',
            fontSize: 13,
          }}
        >
          {error}
        </div>
      )}
      <button
        type="button"
        className="btn btn-primary btn-sm"
        onClick={open}
        disabled={busy}
        title="이 PDF 를 PaperReviewer 로 열어 단어 뜻(Ctrl+마우스)과 문장 해석(문장 클릭)을 봅니다"
        style={{ boxShadow: '0 2px 8px rgba(0,0,0,.25)' }}
      >
        <MaterialIcon type="menu_book" /> {busy ? '여는 중…' : 'PaperReviewer로 읽기'}
      </button>
    </div>
  )
}
