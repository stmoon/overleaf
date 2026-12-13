// Git 패널: 커밋, 브랜치 생성·전환, 커밋 기록, 원격 push.
// 바뀐 곳은 편집기에 색으로 보인다 (기본: 마지막 커밋 이후. 기록에서 커밋을 누르면 그 커밋 이후)
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import RailPanelHeader from '@/features/ide-react/components/rail/rail-panel-header'
import OLButton from '@/shared/components/ol/ol-button'
import OLFormControl from '@/shared/components/ol/ol-form-control'
import OLFormSelect from '@/shared/components/ol/ol-form-select'
import { Commit, errorMessage, gitApi } from '../util/api'
import { gitBase, onGitBase, refreshGitBase, setGitBase, setGitColors } from '../util/git-base'

type Branches = {
  current: string | null
  branches: { name: string; commit: string; date: string }[]
}

const SKIP_REASON: Record<string, string> = {
  'too-large': '용량 초과',
  'read-failed': '읽기 실패',
  'no-hash': '내용 없음',
}

function formatDate(iso: string) {
  try {
    return new Date(iso).toLocaleString('ko-KR', {
      year: '2-digit',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return iso
  }
}

/** 2026-12-12 23:05 (이 컴퓨터 시각) */
function commitTime(iso: string) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

function CommitRow({
  commit,
  selected,
  onSelect,
}: {
  commit: Commit
  selected: boolean
  onSelect: () => void
}) {
  return (
    <li className={`paper-commit ${selected ? 'selected' : ''}`}>
      <button
        type="button"
        className="paper-commit-summary"
        onClick={onSelect}
        title={`${commit.shortHash} · ${commit.author.name} · ${formatDate(commit.date)}\n누르면 이 커밋 이후 바뀐 곳을 편집기에 색으로 보입니다`}
      >
        <span className="paper-commit-message">{commit.message.split('\n')[0]}</span>
        <span className="paper-commit-meta" style={{ display: 'block', fontSize: '0.85em', opacity: 0.7, fontWeight: 400 }}>
          {commitTime(commit.date)} · {commit.author.name}
        </span>
      </button>
    </li>
  )
}

export default function PaperGitPanel() {
  const [branches, setBranches] = useState<Branches | null>(null)
  const [commits, setCommits] = useState<Commit[]>([])
  const base = useSyncExternalStore(onGitBase, gitBase)
  const [message, setMessage] = useState('')
  const [newBranch, setNewBranch] = useState('')
  const [remoteUrl, setRemoteUrl] = useState('')
  const [remoteSaved, setRemoteSaved] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      const b = await gitApi.branches()
      setBranches(b)
      const log = await gitApi.log(b.current || undefined)
      setCommits(log.commits)
    } catch (err) {
      setError(errorMessage(err))
    }
  }, [])

  useEffect(() => {
    refresh()
    gitApi
      .getRemote()
      .then(r => setRemoteSaved(r.url))
      .catch(() => {})
  }, [refresh])

  const run = async (label: string, action: () => Promise<void>) => {
    setBusy(label)
    setError(null)
    setNotice(null)
    try {
      await action()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const commit = () =>
    run('commit', async () => {
      const result = await gitApi.commit(
        message.trim(),
        branches?.current || undefined
      )
      if (result.noChanges) {
        setNotice('바뀐 내용이 없어 커밋하지 않았습니다.')
      } else {
        setNotice(
          `커밋했습니다: ${result.commit.slice(0, 7)} (${result.changed?.length ?? 0}개 파일)`
        )
        setMessage('')
        // 새 커밋이 기준이 된다 (색이 지워진다)
        setGitBase(null)
      }
      if (result.skipped?.length) {
        setError(
          '일부 파일은 커밋에서 빠졌습니다: ' +
            result.skipped
              .map(s => `${s.path} (${SKIP_REASON[s.reason] || s.reason})`)
              .join(', ')
        )
      }
      refreshGitBase()
      await refresh()
    })

  const checkout = (branch: string) =>
    run('checkout', async () => {
      if (
        !window.confirm(
          `'${branch}' 브랜치로 전환합니다. 프로젝트 파일이 그 브랜치의 마지막 커밋 내용으로 바뀝니다. 계속할까요?`
        )
      ) {
        return
      }
      try {
        const result = await gitApi.checkout(branch)
        setNotice(
          `'${branch}' 로 전환했습니다. (수정 ${result.applied.updated.length}, 추가 ${result.applied.added.length}, 삭제 ${result.applied.deleted.length})`
        )
      } catch (err: any) {
        if (err?.response?.status === 409) {
          if (
            window.confirm(
              '커밋하지 않은 변경이 있습니다. 변경을 버리고 전환할까요? (취소하면 먼저 커밋하세요)'
            )
          ) {
            await gitApi.checkout(branch, true)
            setNotice(`'${branch}' 로 전환했습니다.`)
          }
        } else {
          throw err
        }
      }
      setGitBase(null)
      refreshGitBase()
      await refresh()
    })

  const createBranch = () =>
    run('branch', async () => {
      const name = newBranch.trim()
      await gitApi.createBranch(name, branches?.current || undefined)
      setNewBranch('')
      setNotice(
        `'${name}' 브랜치를 만들었습니다. 전환하려면 목록에서 고르세요.`
      )
      await refresh()
    })

  const saveRemote = () =>
    run('remote', async () => {
      const result = await gitApi.setRemote(remoteUrl.trim())
      setRemoteSaved(result.url)
      setRemoteUrl('')
      setNotice('원격 저장소를 저장했습니다.')
    })

  const push = () =>
    run('push', async () => {
      const result = await gitApi.push(branches?.current || undefined)
      setNotice(`푸시했습니다.\n${result.output || ''}`)
    })

  const downloadReview = () =>
    run('review', async () => {
      const res = await fetch(gitApi.reviewPdfUrl(base.ref || 'HEAD'), { credentials: 'same-origin' })
      if (!res.ok) {
        const data = await res.json().catch(() => null)
        throw new Error(
          data?.error || (res.status === 429 ? '요청이 너무 많습니다. 잠시 후 다시 시도하세요.' : `PDF 를 만들지 못했습니다 (HTTP ${res.status}).`)
        )
      }
      const blob = await res.blob()
      const cd = res.headers.get('Content-Disposition') || ''
      const star = cd.match(/filename\*=UTF-8''([^;]+)/)
      const name = star ? decodeURIComponent(star[1]) : 'review.pdf'
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = name
      document.body.append(a)
      a.click()
      a.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
      let summary = ''
      try {
        const st = JSON.parse(decodeURIComponent(res.headers.get('X-Paper-Review') || ''))
        summary = ` (바뀐 문장 덩어리 ${st.changed}개, 코멘트 ${st.comments}개, 그림·표·수식 등 본문 밖 수정 ${st.outside}곳)`
      } catch {
        // 요약이 없어도 PDF 는 받았다
      }
      setNotice(`변경 표시 PDF 를 받았습니다${summary}.`)
    })

  const hasRepo = Boolean(branches?.current)

  return (
    <div className="paper-panel">
      <RailPanelHeader title="버전 관리 (Git)" />
      <div className="paper-panel-body">
        {error && <div className="paper-error">{error}</div>}
        {notice && <div className="paper-notice">{notice}</div>}

        <section className="paper-section">
          <div className="paper-section-label">브랜치</div>
          {hasRepo ? (
            <OLFormSelect
              size="sm"
              aria-label="브랜치"
              value={branches!.current!}
              disabled={busy !== null}
              onChange={event => checkout(event.target.value)}
            >
              {branches!.branches.map(b => (
                <option key={b.name} value={b.name}>
                  {b.name}
                </option>
              ))}
            </OLFormSelect>
          ) : (
            <div className="paper-muted">
              아직 커밋이 없습니다. 첫 커밋을 하면 main 브랜치가 만들어집니다.
            </div>
          )}
          {hasRepo && (
            <div className="paper-inline-form">
              <OLFormControl
                size="sm"
                value={newBranch}
                placeholder="새 브랜치 이름 (예: revision-1)"
                onChange={event => setNewBranch(event.target.value)}
              />
              <OLButton
                variant="secondary"
                size="sm"
                disabled={!newBranch.trim()}
                isLoading={busy === 'branch'}
                onClick={createBranch}
              >
                만들기
              </OLButton>
            </div>
          )}
        </section>

        <section className="paper-section">
          <div className="paper-section-label">커밋</div>
          <label className="paper-muted" style={{ display: 'flex', gap: 6, alignItems: 'center', margin: 0 }}>
            <input
              type="checkbox"
              checked={base.enabled}
              onChange={e => setGitColors(e.target.checked)}
            />
            바뀐 곳을 편집기에 색으로 보기
            {base.enabled && (
              <span>
                ({base.ref ? `기준: ${base.label}` : '기준: 마지막 커밋'})
              </span>
            )}
          </label>
          {base.enabled && (
            <div className="paper-muted" style={{ fontSize: 12 }}>
              <span style={{ background: 'rgba(250,204,21,.3)', padding: '0 4px' }}>바뀐 문장</span> · 줄 번호를 누르고 있으면 기준 커밋의 글
            </div>
          )}
          <OLFormControl
            as="textarea"
            rows={2}
            value={message}
            placeholder="커밋 메시지 (무엇을 바꿨나)"
            onChange={event => setMessage(event.target.value)}
          />
          <div className="paper-actions">
            <OLButton
              variant="primary"
              size="sm"
              disabled={!message.trim()}
              isLoading={busy === 'commit'}
              loadingLabel="커밋 중…"
              onClick={commit}
            >
              커밋
            </OLButton>
          </div>
        </section>

        <section className="paper-section">
          <div className="paper-section-label">변경 표시 PDF</div>
          <div className="paper-muted" style={{ fontSize: 12 }}>
            {base.ref ? `기준: ${base.label}` : '기준: 마지막 커밋'} 이후 바뀐 문장은 노란색으로 칠하고, 풀리지 않은
            코멘트는 옆 여백에 적은 PDF 를 받습니다. 기준은 아래 기록에서 커밋을 눌러 바꿉니다. (1분쯤 걸립니다)
          </div>
          <div className="paper-actions">
            <OLButton
              variant="secondary"
              size="sm"
              disabled={!hasRepo || (busy !== null && busy !== 'review')}
              isLoading={busy === 'review'}
              loadingLabel="PDF 만드는 중…"
              onClick={downloadReview}
            >
              변경 표시 PDF 받기
            </OLButton>
          </div>
        </section>

        <section className="paper-section">
          <div className="paper-section-label">
            기록 <span className="paper-muted" style={{ fontWeight: 400 }}>(누르면 그 커밋 이후 바뀐 곳을 색으로)</span>
          </div>
          {commits.length === 0 ? (
            <div className="paper-muted">커밋 기록이 없습니다.</div>
          ) : (
            <ul className="paper-commit-list">
              {commits.map(c => (
                <CommitRow
                  key={c.hash}
                  commit={c}
                  selected={base.ref === c.hash}
                  onSelect={() => {
                    // 다시 누르면 마지막 커밋 기준으로
                    if (base.ref === c.hash) setGitBase(null)
                    else setGitBase(c.hash, c.message.split('\n')[0].slice(0, 30))
                    if (!base.enabled) setGitColors(true)
                  }}
                />
              ))}
            </ul>
          )}
        </section>

        {hasRepo && (
          <section className="paper-section">
            <div className="paper-section-label">원격 저장소 (GitHub 등)</div>
            {remoteSaved && <div className="paper-muted">{remoteSaved}</div>}
            <div className="paper-inline-form">
              <OLFormControl
                size="sm"
                value={remoteUrl}
                placeholder="https://<토큰>@github.com/lab/paper.git"
                onChange={event => setRemoteUrl(event.target.value)}
              />
              <OLButton
                variant="secondary"
                size="sm"
                disabled={!remoteUrl.trim()}
                isLoading={busy === 'remote'}
                onClick={saveRemote}
              >
                저장
              </OLButton>
            </div>
            <OLButton
              variant="secondary"
              size="sm"
              disabled={!remoteSaved}
              isLoading={busy === 'push'}
              loadingLabel="푸시 중…"
              onClick={push}
            >
              푸시 ({branches?.current})
            </OLButton>
          </section>
        )}
      </div>
    </div>
  )
}
