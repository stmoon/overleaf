// 컴파일된 PDF 를 PaperReviewer(https://github.com/stmoon/PaperReviewer)에 올리고
// 브라우저가 열 읽기 화면 주소를 돌려준다. PaperReviewer 는 내부망(paper-reviewer:8000)으로 부른다.
import logger from '@overleaf/logger'

const MAX_PDF_BYTES = 50 * 1024 * 1024 // PaperReviewer 의 한도와 같다

export function readerConfig(env = process.env) {
  return {
    url: (env.PAPER_REVIEWER_URL || 'http://paper-reviewer:8000').replace(/\/$/, ''),
    publicUrl: (env.PAPER_REVIEWER_PUBLIC_URL || 'http://127.0.0.1:8000').replace(/\/$/, ''),
  }
}

export function readerLink(publicUrl, paperId) {
  return `${publicUrl}/#paper=${paperId}`
}

async function open(req, res) {
  const pdf = req.body
  if (!Buffer.isBuffer(pdf) || pdf.length === 0) {
    return res.status(400).json({ error: 'PDF 가 비어 있습니다. 먼저 컴파일하세요.' })
  }
  if (pdf.length > MAX_PDF_BYTES) {
    return res.status(413).json({ error: '50MB 를 넘는 PDF 는 PaperReviewer 로 열 수 없습니다.' })
  }
  if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') {
    return res.status(400).json({ error: 'PDF 파일이 아닙니다.' })
  }
  const { url, publicUrl } = readerConfig()
  const form = new FormData()
  form.append('file', new Blob([pdf], { type: 'application/pdf' }), 'output.pdf')
  form.append('mode', 'reader')
  let upstream
  try {
    upstream = await fetch(`${url}/api/papers`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(60_000),
    })
  } catch (err) {
    logger.warn({ err }, 'paper-reviewer upload failed')
    return res.status(502).json({ error: 'PaperReviewer 에 연결하지 못했습니다. 서비스가 켜져 있는지 확인하세요.' })
  }
  const data = await upstream.json().catch(() => ({}))
  if (!upstream.ok || !data.paper_id) {
    return res
      .status(502)
      .json({ error: `PaperReviewer 오류: ${data.detail || `HTTP ${upstream.status}`}` })
  }
  res.json({ paperId: data.paper_id, url: readerLink(publicUrl, data.paper_id) })
}

export default { open }
