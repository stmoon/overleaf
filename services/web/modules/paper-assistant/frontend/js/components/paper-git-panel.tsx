// Git 패널: 변경 확인 → 커밋, 브랜치 생성·전환, 커밋 기록과 차이, latexdiff PDF, 원격 push
import { useCallback, useEffect, useState } from 'react'
import RailPanelHeader from '@/features/ide-react/components/rail/rail-panel-header'
import OLButton from '@/shared/components/ol/ol-button'
import OLFormControl from '@/shared/components/ol/ol-form-control'
import OLFormSelect from '@/shared/components/ol/ol-form-select'
import { Commit, DiffResult, errorMessage, gitApi } from '../util/api'
import DiffView from './diff-view'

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

function CommitRow({
  commit,
  selected,
  onSelect,
}: {
  commit: Commit
  selected: boolean
  onSelect: () => void
}) {
  const [diff, setDiff] = useState<DiffResult | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!selected || diff) return
    gitApi
      .diff(commit.hash)
      .then(setDiff)
      .catch(err => setError(errorMessage(err)))
  }, [selected, diff, commit.hash])

  const parent = commit.parents[0]
  return (
    <li className={`paper-commit ${selected ? 'selected' : ''}`}>
      <button type="button" className="paper-commit-summary" onClick={onSelect}>
        <span className="paper-commit-message">
          {commit.message.split('\n')[0]}
        </span>
        <span className="paper-commit-meta">
          {commit.shortHash} · {commit.author.name} · {formatDate(commit.date)}
        </span>
      </button>
      {selected && (
        <div className="paper-commit-detail">
          {parent && (
            <div className="paper-actions">
              <OLButton
                variant="secondary"
                size="sm"
                href={gitApi.latexdiffUrl(parent, commit.hash)}
                target="_blank"
                rel="noopener noreferrer"
              >
                PDF 차이 보기 (latexdiff)
              </OLButton>
              <OLButton
                variant="ghost"
                size="sm"
                href={gitApi.latexdiffUrl(parent, commit.hash, 'tex')}
                target="_blank"
                rel="noopener noreferrer"
              >
                diff.tex
              </OLButton>
            </div>
          )}
          {error && <div className="paper-error">{error}</div>}
          {diff ? (
            <DiffView files={diff.files} />
          ) : (
            !error && <div className="paper-muted">불러오는 중…</div>
          )}
        </div>
      )}
    </li>
  )
}

export default function PaperGitPanel() {
  const [branches, setBranches] = useState<Branches | null>(null)
  const [commits, setCommits] = useState<Commit[]>([])
  const [selectedCommit, setSelectedCommit] = useState<string | null>(null)
  const [preview, setPreview] = useState<DiffResult | null>(null)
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

  const loadPreview = () =>
    run('preview', async () => {
      setPreview(await gitApi.preview(branches?.current || undefined))
    })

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
        setPreview(null)
      }
      if (result.skipped?.length) {
        setError(
          '일부 파일은 커밋에서 빠졌습니다: ' +
            result.skipped
              .map(s => `${s.path} (${SKIP_REASON[s.reason] || s.reason})`)
              .join(', ')
        )
      }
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
      setPreview(null)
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
          <OLButton
            variant="secondary"
            size="sm"
            isLoading={busy === 'preview'}
            loadingLabel="비교 중…"
            onClick={loadPreview}
          >
            마지막 커밋과의 차이 보기
          </OLButton>
          {preview && (
            <div className="paper-preview">
              <DiffView files={preview.files} />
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
          <div className="paper-section-label">기록</div>
          {commits.length === 0 ? (
            <div className="paper-muted">커밋 기록이 없습니다.</div>
          ) : (
            <ul className="paper-commit-list">
              {commits.map(c => (
                <CommitRow
                  key={c.hash}
                  commit={c}
                  selected={selectedCommit === c.hash}
                  onSelect={() =>
                    setSelectedCommit(value =>
                      value === c.hash ? null : c.hash
                    )
                  }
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
