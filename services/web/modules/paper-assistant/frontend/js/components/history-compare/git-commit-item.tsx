// 히스토리 목록(All history·Labels)에 끼워 넣는 Git 커밋 한 줄
import classNames from 'classnames'
import type { Commit } from '../../util/api'
import {
  commitRef,
  pickCommitWithParent,
  refKey,
  useCompareState,
} from './store'
import ComparePick from './compare-pick'

const fmt = (d: string) =>
  new Date(d).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })

export default function GitCommitItem({ commit }: { commit: Commit }) {
  const { picks } = useCompareState()
  const ref = commitRef(commit)
  const picked = picks.some(p => refKey(p) === refKey(ref))
  const [title, ...rest] = commit.message.split('\n')
  return (
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events,jsx-a11y/no-static-element-interactions
    <div
      className={classNames('history-version-details history-version-selectable paper-git-history-item', {
        'history-version-selected': picked,
      })}
      title="누르면 바로 앞 커밋과 나란히 비교합니다"
      onClick={e => {
        if ((e.target as HTMLElement).closest('.paper-cmp-pick')) return
        pickCommitWithParent(commit)
      }}
    >
      <div className="float-end">
        <ComparePick compareRef={ref} />
      </div>
      <div className="history-version-main-details">
        <time className="history-version-metadata-time">{fmt(commit.date)}</time>
        <div className="paper-git-history-title">
          <span className="paper-git-history-badge">커밋</span>
          <span>{title || commit.shortHash}</span>
        </div>
        {rest.join('\n').trim() && (
          <div className="paper-git-history-body">{rest.join('\n').trim()}</div>
        )}
        <div className="paper-git-history-meta">
          <code>{commit.shortHash}</code> · {commit.author?.name}
        </div>
      </div>
    </div>
  )
}

/** 목록 사이에 커밋 여러 개를 차례로 */
export function GitCommitItems({ commits }: { commits: Commit[] }) {
  if (!commits.length) return null
  return (
    <>
      {commits.map(c => (
        <GitCommitItem key={c.hash} commit={c} />
      ))}
    </>
  )
}
