import { useMemo } from 'react'
import { diffWordsWithSpace } from 'diff'

// AI 수정 전후를 단어 단위로 비교해 보여준다
export default function WordDiff({
  before,
  after,
}: {
  before: string
  after: string
}) {
  const parts = useMemo(
    () => diffWordsWithSpace(before, after),
    [before, after]
  )
  return (
    <div className="paper-word-diff">
      {parts.map((part, i) =>
        part.added ? (
          <ins key={i}>{part.value}</ins>
        ) : part.removed ? (
          <del key={i}>{part.value}</del>
        ) : (
          <span key={i}>{part.value}</span>
        )
      )}
    </div>
  )
}
