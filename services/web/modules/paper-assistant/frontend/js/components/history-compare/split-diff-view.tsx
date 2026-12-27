// 고른 두 시점(Git 커밋·기록·레이블)의 파일을 왼쪽(이전)·오른쪽(이후)으로 나란히 비교한다.
//  - "바뀐 파일 전체": 두 시점 사이에 바뀐 파일을 모두 차례로 / "고른 파일만": 왼쪽 파일 목록에서 고른 파일
//    (왼쪽 목록에서 파일을 누르면 그 파일만 보기로 바뀐다)
//  - 지운 줄은 왼쪽 빨강, 넣은 줄은 오른쪽 초록, 고친 줄은 양쪽 노랑에 바뀐 단어만 진하게
//  - 같은 줄이 길게 이어지면 접고, 눌러서 펼친다
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { diffLines, diffWordsWithSpace } from 'diff'
import { useHistoryContext } from '@/features/history/context/history-context'
import { diffDoc } from '@/features/history/services/api'
import { gitApi } from '../../util/api'
import { clearPicks, type CompareRef, refKey, useCompareState } from './store'

type Side = { text: string | null; binary?: boolean }
type Cell = { no: number; text: string; other?: string }
type Row =
  | { kind: 'same'; l: Cell; r: Cell }
  | { kind: 'change'; l: Cell; r: Cell }
  | { kind: 'del'; l: Cell }
  | { kind: 'add'; r: Cell }

const CONTEXT = 3

const sideCache = new Map<string, Promise<Side>>()
/** 같은 시점·파일은 한 번만 읽는다 (전체 보기와 파일 보기가 같이 쓴다) */
function textAt(projectId: string, ref: CompareRef, path: string): Promise<Side> {
  const key = `${projectId}|${refKey(ref)}|${path}`
  let p = sideCache.get(key)
  if (!p) {
    p = readSide(projectId, ref, path)
    p.catch(() => sideCache.delete(key))
    sideCache.set(key, p)
  }
  return p
}

async function readSide(projectId: string, ref: CompareRef, path: string): Promise<Side> {
  if (ref.kind === 'git') {
    try {
      const r = await gitApi.file(ref.hash, path)
      return { text: r.content }
    } catch {
      return { text: null }
    }
  }
  const r = await diffDoc(projectId, ref.v, ref.v, path)
  if ('binary' in r.diff) return { text: null, binary: true }
  return { text: r.diff.map(c => c.u ?? c.i ?? '').join('') }
}

const toLines = (value: string) => {
  const lines = value.split('\n')
  if (lines.length && lines[lines.length - 1] === '') lines.pop()
  return lines
}

function buildRows(a: string, b: string): Row[] {
  const rows: Row[] = []
  let ln = 1
  let rn = 1
  const parts = diffLines(a, b)
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]
    if (!p.added && !p.removed) {
      for (const t of toLines(p.value)) rows.push({ kind: 'same', l: { no: ln++, text: t }, r: { no: rn++, text: t } })
      continue
    }
    if (p.removed && parts[i + 1]?.added) {
      const dels = toLines(p.value)
      const adds = toLines(parts[i + 1].value)
      const n = Math.max(dels.length, adds.length)
      for (let k = 0; k < n; k++) {
        const d = dels[k]
        const ad = adds[k]
        if (d !== undefined && ad !== undefined) {
          rows.push({ kind: 'change', l: { no: ln++, text: d, other: ad }, r: { no: rn++, text: ad, other: d } })
        } else if (d !== undefined) {
          rows.push({ kind: 'del', l: { no: ln++, text: d } })
        } else {
          rows.push({ kind: 'add', r: { no: rn++, text: ad } })
        }
      }
      i++
      continue
    }
    for (const t of toLines(p.value)) {
      if (p.removed) rows.push({ kind: 'del', l: { no: ln++, text: t } })
      else rows.push({ kind: 'add', r: { no: rn++, text: t } })
    }
  }
  return rows
}

/** 고친 줄: 왼쪽은 지운 단어, 오른쪽은 넣은 단어만 진하게 */
function ChangedText({ cell, side }: { cell: Cell; side: 'l' | 'r' }) {
  const parts = useMemo(
    () => (side === 'l' ? diffWordsWithSpace(cell.text, cell.other ?? '') : diffWordsWithSpace(cell.other ?? '', cell.text)),
    [cell, side]
  )
  return (
    <>
      {parts.map((p, i) =>
        p.added ? (
          side === 'r' ? <ins key={i}>{p.value}</ins> : null
        ) : p.removed ? (
          side === 'l' ? <del key={i}>{p.value}</del> : null
        ) : (
          <span key={i}>{p.value}</span>
        )
      )}
    </>
  )
}

function CellView({ cell, side, kind }: { cell?: Cell; side: 'l' | 'r'; kind: Row['kind'] }) {
  if (!cell) {
    return (
      <>
        <td className="paper-split-no paper-split-empty" />
        <td className="paper-split-text paper-split-empty" />
      </>
    )
  }
  const cls = kind === 'same' ? '' : kind === 'change' ? 'paper-split-mod' : side === 'l' ? 'paper-split-del' : 'paper-split-add'
  return (
    <>
      <td className={`paper-split-no ${cls}`}>{cell.no}</td>
      <td className={`paper-split-text ${cls}`}>
        {kind === 'change' ? <ChangedText cell={cell} side={side} /> : cell.text || '\u00a0'}
      </td>
    </>
  )
}

const fmtDate = (d: number) =>
  new Date(d).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

function RefTitle({ r, side }: { r: CompareRef; side: string }) {
  return (
    <div className="paper-split-ref">
      <span className="paper-split-ref-side">{side}</span>
      <span className={`paper-split-ref-kind paper-split-ref-${r.kind}`}>{r.kind === 'git' ? '커밋' : '기록'}</span>
      <span className="paper-split-ref-title">{r.title}</span>
      <time>{fmtDate(r.date)}</time>
    </div>
  )
}

/** 비교할 수 있는 글 파일 */
const TEXT_FILE = /\.(tex|bib|md|txt|cls|sty|bst|bbx|cbx|ltx|dtx|ins|csv|tsv|json|ya?ml|py|m|lua|xml|html?)$/i

function countStats(rows: Row[]) {
  let add = 0
  let del = 0
  for (const r of rows) {
    if (r.kind === 'add') add++
    else if (r.kind === 'del') del++
    else if (r.kind === 'change') {
      add++
      del++
    }
  }
  return { add, del }
}

/** 한 파일의 나란히 표 (같은 줄이 길면 접기) */
function FileDiffTable({ rows }: { rows: Row[] }) {
  const [opened, setOpened] = useState<Set<number>>(new Set())
  useEffect(() => setOpened(new Set()), [rows])
  const blocks = useMemo(() => {
    const out: ({ type: 'rows'; rows: Row[] } | { type: 'fold'; id: number; rows: Row[] })[] = []
    let i = 0
    while (i < rows.length) {
      if (rows[i].kind !== 'same') {
        const start = i
        while (i < rows.length && rows[i].kind !== 'same') i++
        out.push({ type: 'rows', rows: rows.slice(start, i) })
        continue
      }
      const start = i
      while (i < rows.length && rows[i].kind === 'same') i++
      const run = rows.slice(start, i)
      const head = start === 0 ? 0 : CONTEXT
      const tail = i === rows.length ? 0 : CONTEXT
      if (run.length > head + tail + 2) {
        out.push({ type: 'rows', rows: run.slice(0, head) })
        out.push({ type: 'fold', id: start, rows: run.slice(head, run.length - tail) })
        out.push({ type: 'rows', rows: run.slice(run.length - tail) })
      } else {
        out.push({ type: 'rows', rows: run })
      }
    }
    return out
  }, [rows])
  return (
    <table className="paper-split-table">
      <colgroup>
        <col className="paper-split-col-no" />
        <col />
        <col className="paper-split-col-no" />
        <col />
      </colgroup>
      <tbody>
        {blocks.map((b, bi) =>
          b.type === 'fold' && !opened.has(b.id) ? (
            <tr key={`f${b.id}`} className="paper-split-fold">
              <td colSpan={4}>
                <button type="button" onClick={() => setOpened(s => new Set(s).add(b.id))}>
                  ⋯ 같은 줄 {b.rows.length}개 펼치기
                </button>
              </td>
            </tr>
          ) : (
            <Fragment key={`b${bi}`}>
              {b.rows.map((r, ri) => (
                <tr key={ri} className={`paper-split-row paper-split-row-${r.kind}`}>
                  <CellView cell={'l' in r ? r.l : undefined} side="l" kind={r.kind} />
                  <CellView cell={'r' in r ? r.r : undefined} side="r" kind={r.kind} />
                </tr>
              ))}
            </Fragment>
          )
        )}
      </tbody>
    </table>
  )
}

type FileResult = {
  path: string
  status: 'same' | 'changed' | 'added' | 'deleted' | 'binary'
  rows: Row[]
  add: number
  del: number
}

async function compareFile(projectId: string, older: CompareRef, newer: CompareRef, path: string): Promise<FileResult> {
  const [a, b] = await Promise.all([textAt(projectId, older, path), textAt(projectId, newer, path)])
  if (a.binary || b.binary) return { path, status: 'binary', rows: [], add: 0, del: 0 }
  const rows = buildRows(a.text ?? '', b.text ?? '')
  const { add, del } = countStats(rows)
  const status =
    a.text === null && b.text !== null
      ? 'added'
      : b.text === null && a.text !== null
        ? 'deleted'
        : add || del
          ? 'changed'
          : 'same'
  return { path, status, rows, add, del }
}

const STATUS_LABEL: Record<FileResult['status'], string> = {
  same: '같음',
  changed: '바뀜',
  added: '새 파일',
  deleted: '지운 파일',
  binary: '바이너리',
}

export default function SplitDiffView() {
  const { projectId, selection, setSelection } = useHistoryContext()
  const { picks } = useCompareState()
  const [older, newer] = useMemo(() => [...picks].sort((a, b) => a.date - b.date), [picks])

  // 보기: 바뀐 파일 전체(all) / 왼쪽 목록에서 고른 파일만(file)
  const [mode, setMode] = useState<'all' | 'file'>('all')
  const path = selection.selectedFile?.pathname ?? selection.previouslySelectedPathname ?? 'main.tex'
  // 왼쪽 파일 목록에서 다른 파일을 누르면 그 파일만 보기로
  const lastPath = useRef(path)
  useEffect(() => {
    if (lastPath.current !== path) {
      lastPath.current = path
      setMode('file')
    }
  }, [path])
  // 두 시점을 새로 고르면 전체 보기부터
  const pairKey = older && newer ? `${refKey(older)}|${refKey(newer)}` : ''
  useEffect(() => setMode('all'), [pairKey])

  const pickFile = (name: string) => {
    setSelection(prev => {
      const file = prev.files.find(f => f.pathname === name) ?? { pathname: name, editable: true }
      return { ...prev, selectedFile: file, previouslySelectedPathname: name }
    })
    lastPath.current = name
    setMode('file')
  }

  // 비교할 후보 파일: 왼쪽 목록의 글 파일 + (두 커밋이면) git 이 바뀌었다고 한 파일
  const treeFiles = useMemo(
    () => selection.files.map(f => f.pathname).filter(p => TEXT_FILE.test(p)),
    [selection.files]
  )
  const [gitChanged, setGitChanged] = useState<string[]>([])
  useEffect(() => {
    setGitChanged([])
    if (older?.kind === 'git' && newer?.kind === 'git') {
      gitApi
        .diff(newer.hash, older.hash)
        .then(r => setGitChanged((r.changed || []).map(c => c.path).filter(p => TEXT_FILE.test(p))))
        .catch(() => {})
    }
  }, [older, newer])
  const candidates = useMemo(
    () => Array.from(new Set([...treeFiles, ...gitChanged])).sort(),
    [treeFiles, gitChanged]
  )

  // 모든 후보를 비교해 바뀐 파일을 찾는다
  const [results, setResults] = useState<FileResult[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!older || !newer) return
    let alive = true
    setResults(null)
    setError(null)
    Promise.all(
      candidates.map(p =>
        compareFile(projectId, older, newer, p).catch(
          (): FileResult => ({ path: p, status: 'same', rows: [], add: 0, del: 0 })
        )
      )
    )
      .then(r => alive && setResults(r))
      .catch(e => alive && setError(String(e?.message || e)))
    return () => {
      alive = false
    }
  }, [projectId, older, newer, candidates])

  // 고른 파일 하나 (후보에 없던 파일도)
  const [single, setSingle] = useState<FileResult | null>(null)
  useEffect(() => {
    if (!older || !newer || mode !== 'file') return
    let alive = true
    setSingle(null)
    compareFile(projectId, older, newer, path)
      .then(r => alive && setSingle(r))
      .catch(e => alive && setError(String(e?.message || e)))
    return () => {
      alive = false
    }
  }, [projectId, older, newer, path, mode])

  const changed = useMemo(
    () => (results || []).filter(r => r.status !== 'same' && r.status !== 'binary'),
    [results]
  )
  const total = useMemo(
    () => changed.reduce((s, r) => ({ add: s.add + r.add, del: s.del + r.del }), { add: 0, del: 0 }),
    [changed]
  )

  if (!older || !newer) return null
  const shown = mode === 'all' ? total : single

  return (
    <div className="doc-panel paper-split-panel">
      <div className="history-header toolbar-container paper-split-toolbar">
        <div className="paper-split-modes" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'all'}
            className={mode === 'all' ? 'active' : undefined}
            onClick={() => setMode('all')}
          >
            바뀐 파일 전체{results ? ` (${changed.length})` : ''}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'file'}
            className={mode === 'file' ? 'active' : undefined}
            onClick={() => setMode('file')}
            title="왼쪽 파일 목록에서 다른 파일을 누르면 그 파일을 비교합니다"
          >
            이 파일만: <span className="paper-split-file">{path}</span>
          </button>
        </div>
        {shown && (
          <span className="paper-split-stats">
            <span className="paper-split-stats-add">+{shown.add}</span>{' '}
            <span className="paper-split-stats-del">−{shown.del}</span>
          </span>
        )}
        <button type="button" className="btn btn-sm btn-secondary paper-split-close" onClick={clearPicks}>
          비교 닫기
        </button>
      </div>
      {changed.length > 0 && (
        <div className="paper-split-changed">
          <span>바뀐 파일:</span>
          {changed.map(f => (
            <button
              type="button"
              key={f.path}
              className={mode === 'file' && f.path === path ? 'active' : undefined}
              onClick={() => pickFile(f.path)}
              title={STATUS_LABEL[f.status]}
            >
              {f.path} <span className="paper-split-stats-add">+{f.add}</span>{' '}
              <span className="paper-split-stats-del">−{f.del}</span>
            </button>
          ))}
        </div>
      )}
      <div className="paper-split-heads">
        <RefTitle r={older} side="왼쪽 (이전)" />
        <RefTitle r={newer} side="오른쪽 (이후)" />
      </div>
      <div className="paper-split-container">
        {error ? (
          <div className="paper-split-note">불러오지 못했습니다: {error}</div>
        ) : mode === 'all' ? (
          !results ? (
            <div className="paper-split-note">바뀐 파일을 찾는 중…</div>
          ) : changed.length === 0 ? (
            <div className="paper-split-note">두 시점 사이에 바뀐 글 파일이 없습니다.</div>
          ) : (
            changed.map(f => (
              <section key={f.path} className="paper-split-section">
                <button type="button" className="paper-split-section-head" onClick={() => pickFile(f.path)}>
                  <span className="paper-split-file">{f.path}</span>
                  <span className={`paper-split-status paper-split-status-${f.status}`}>{STATUS_LABEL[f.status]}</span>
                  <span className="paper-split-stats">
                    <span className="paper-split-stats-add">+{f.add}</span>{' '}
                    <span className="paper-split-stats-del">−{f.del}</span>
                  </span>
                </button>
                <FileDiffTable rows={f.rows} />
              </section>
            ))
          )
        ) : !single ? (
          <div className="paper-split-note">불러오는 중…</div>
        ) : single.status === 'binary' ? (
          <div className="paper-split-note">바이너리 파일은 나란히 비교할 수 없습니다.</div>
        ) : (
          <>
            {single.status === 'added' && <div className="paper-split-note">왼쪽 시점에는 이 파일이 없습니다.</div>}
            {single.status === 'deleted' && <div className="paper-split-note">오른쪽 시점에는 이 파일이 없습니다.</div>}
            {single.status === 'same' && (
              <div className="paper-split-note">
                두 시점의 이 파일 내용이 같습니다.
                {changed.length > 0 && ' 위의 "바뀐 파일" 이나 "바뀐 파일 전체" 를 눌러 보세요.'}
              </div>
            )}
            <FileDiffTable rows={single.rows} />
          </>
        )}
      </div>
    </div>
  )
}
