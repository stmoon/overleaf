// paper-assistant: 코멘트를 단 뒤 그 부분이 어떻게 바뀌었나 (지운 글은 빨간 줄, 넣은 글은 초록)
import { FC, useState } from 'react'
import { getJSON } from '@/infrastructure/fetch-json'
import { useProjectContext } from '@/shared/context/project-context'

type Change = {
  path: string
  since: number | null
  changed: boolean
  segments: { t: 'u' | 'i' | 'd'; s: string }[]
  users: string[]
  lastChange: number | null
}

const when = (ms: number | null) =>
  ms ? new Date(ms).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''

export const ReviewPanelCommentChange: FC<{ threadId: string }> = ({ threadId }) => {
  const { projectId } = useProjectContext()
  const [open, setOpen] = useState(false)
  const [data, setData] = useState<Change | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const toggle = () => {
    const next = !open
    setOpen(next)
    if (next && !data && !loading) {
      setLoading(true)
      setError(null)
      getJSON<Change>(`/project/${projectId}/paper/comment-change/${threadId}`)
        .then(setData)
        .catch(err => setError(err?.data?.error || '변경 내용을 불러오지 못했습니다'))
        .finally(() => setLoading(false))
    }
  }

  return (
    <div className="review-panel-comment-change">
      <button
        type="button"
        className="review-panel-comment-change-toggle"
        onClick={e => {
          e.stopPropagation()
          toggle()
        }}
      >
        {open ? '▾' : '▸'} 코멘트 뒤에 바뀐 내용
      </button>
      {open && (
        <div className="review-panel-comment-change-body" onClick={e => e.stopPropagation()}>
          {loading && <div className="review-panel-comment-change-note">불러오는 중…</div>}
          {error && <div className="review-panel-comment-change-note">{error}</div>}
          {data && !data.changed && (
            <div className="review-panel-comment-change-note">코멘트를 단 뒤({when(data.since)}) 이 부분은 바뀌지 않았습니다.</div>
          )}
          {data && data.changed && (
            <>
              <div className="review-panel-comment-change-note">
                {when(data.since)} 코멘트 뒤
                {data.users.length ? ` · ${data.users.join(', ')}` : ''}
                {data.lastChange ? ` · 마지막 수정 ${when(data.lastChange)}` : ''}
              </div>
              <div className="review-panel-comment-change-text">
                {data.segments.map((s, i) =>
                  s.t === 'u' ? (
                    <span key={i}>{s.s}</span>
                  ) : s.t === 'i' ? (
                    <ins key={i}>{s.s}</ins>
                  ) : (
                    <del key={i}>{s.s}</del>
                  )
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}
