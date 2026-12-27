// 고른 두 시점(Git 커밋·기록·레이블)의 파일을 왼쪽(이전)·오른쪽(이후)으로 나란히 비교한다.
//  - 지운 줄은 왼쪽 빨강, 넣은 줄은 오른쪽 초록, 고친 줄은 양쪽 노랑에 바뀐 단어만 진하게
//  - 같은 줄이 길게 이어지면 접고, 눌러서 펼친다
import { Fragment, useEffect, useMemo, useState } from 'react'
import { diffLines, diffWordsWithSpace } from 'diff'
import { useHistoryContext } from '@/features/history/context/history-context'
import { diffDoc } from '@/features/history/services/api'
import { gitApi } from '../../util/api'
import { clearPicks, type CompareRef, useCompareState } from './store'

type Side = { text: string | null; binary?: boolean }
type Cell = { no: number; text: string; other?: string }
type Row =
  | { kind: 'same'; l: Cell; r: Cell }
  | { kind: 'change'; l: Cell; r: Cell }
  | { kind: 'del'; l: Cell }
  | { kind: 'add'; r: Cell }

const CONTEXT = 3

async function textAt(projectId: string, ref: CompareRef, path: string): Promise<Side> {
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

export default function SplitDiffView() {
  const { projectId, selection } = useHistoryContext()
  const { picks } = useCompareState()
  const [older, newer] = useMemo(() => [...picks].sort((a, b) => a.date - b.date), [picks])

  // 고를 수 있는 파일: 히스토리가 아는 파일 + (둘 다 커밋이면) 두 커밋 사이에 바뀐 파일
  const [changed, setChanged] = useState<string[]>([])
  useEffect(() => {
    setChanged([])
    if (older?.kind === 'git' && newer?.kind === 'git') {
      gitApi
        .diff(newer.hash, older.hash)
        .then(r => setChanged((r.changed || []).filter(c => c.status !== 'D').map(c => c.path)))
        .catch(() => {})
    }
  }, [older, newer])
  const files = useMemo(() => {
    const names = new Set<string>(changed)
    selection.files.forEach(f => {
      if (f.pathname) names.add(f.pathname)
    })
    return [...names].sort()
  }, [changed, selection.files])

  const initial =
    selection.selectedFile?.pathname ?? selection.previouslySelectedPathname ?? changed[0] ?? 'main.tex'
  const [path, setPath] = useState<string>(initial)
  useEffect(() => {
    if (changed.length && !changed.includes(path) && !selection.selectedFile) setPath(changed[0])
  }, [changed]) // eslint-disable-line react-hooks/exhaustive-deps

  const [sides, setSides] = useState<{ a: Side; b: Side } | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!older || !newer) return
    let alive = true
    setSides(null)
    setError(null)
    Promise.all([textAt(projectId, older, path), textAt(projectId, newer, path)])
      .then(([a, b]) => alive && setSides({ a, b }))
      .catch(e => alive && setError(String(e?.message || e)))
    return () => {
      alive = false
    }
  }, [projectId, older, newer, path])

  const rows = useMemo(
    () => (sides && !sides.a.binary && !sides.b.binary ? buildRows(sides.a.text ?? '', sides.b.text ?? '') : []),
    [sides]
  )
  const stats = useMemo(() => {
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
  }, [rows])

  // 같은 줄이 CONTEXT*2 보다 길게 이어지면 접는다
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

  if (!older || !newer) return null
  const missingA = sides && sides.a.text === null && !sides.a.binary
  const missingB = sides && sides.b.text === null && !sides.b.binary

  return (
    <div className="doc-panel paper-split-panel">
      <div className="history-header toolbar-container paper-split-toolbar">
        <select className="form-select form-select-sm paper-split-file" value={path} onChange={e => setPath(e.target.value)}>
          {(files.includes(path) ? files : [path, ...files]).map(f => (
            <option key={f} value={f}>
              {changed.includes(f) ? '● ' : ''}
              {f}
            </option>
          ))}
        </select>
        {sides && (
          <span className="paper-split-stats">
            <span className="paper-split-stats-add">+{stats.add}</span> <span className="paper-split-stats-del">−{stats.del}</span>
          </span>
        )}
        <button type="button" className="btn btn-sm btn-secondary paper-split-close" onClick={clearPicks}>
          비교 닫기
        </button>
      </div>
      <div className="paper-split-heads">
        <RefTitle r={older} side="왼쪽 (이전)" />
        <RefTitle r={newer} side="오른쪽 (이후)" />
      </div>
      <div className="doc-container paper-split-container">
        {error ? (
          <div className="paper-split-note">불러오지 못했습니다: {error}</div>
        ) : !sides ? (
          <div className="paper-split-note">불러오는 중…</div>
        ) : sides.a.binary || sides.b.binary ? (
          <div className="paper-split-note">바이너리 파일은 나란히 비교할 수 없습니다.</div>
        ) : (
          <>
            {(missingA || missingB) && (
              <div className="paper-split-note">
                {missingA ? '왼쪽' : '오른쪽'} 시점에는 이 파일이 없습니다.
              </div>
            )}
            {!rows.some(r => r.kind !== 'same') && <div className="paper-split-note">두 시점의 이 파일 내용이 같습니다.</div>}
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
          </>
        )}
      </div>
    </div>
  )
}
