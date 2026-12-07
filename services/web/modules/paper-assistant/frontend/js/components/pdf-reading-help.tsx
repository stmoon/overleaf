// PDF 미리보기에 읽기 도움(util/pdf-reader.ts)을 붙인다. 화면에 따로 그리는 것은 없다.
//  - Ctrl(⌘)+마우스: 단어 뜻
//  - 문장 클릭: 아래 "문단 해석" 패널에 그 문단
import { useEffect, useState } from 'react'
import { PdfReader, Wrapper } from '../util/pdf-reader'

function findWrapper(): Wrapper | null {
  const el = document.querySelector('.pdf-viewer .pdfjs-viewer-inner') as
    | (HTMLDivElement & { olPdfJsWrapper?: Wrapper })
    | null
  return el?.olPdfJsWrapper || null
}

export default function PdfReadingHelp() {
  const [wrapper, setWrapper] = useState<Wrapper | null>(null)

  // PDF 뷰어는 다시 만들어질 수 있다: 바뀌면 새로 붙는다
  useEffect(() => {
    const check = () =>
      setWrapper(w => findWrapper() ?? (w && document.contains(w.container) ? w : null))
    check()
    const t = window.setInterval(check, 1000)
    return () => window.clearInterval(t)
  }, [])

  useEffect(() => {
    if (!wrapper) return
    const r = new PdfReader(wrapper)
    return () => r.destroy()
  }, [wrapper])

  return null
}
