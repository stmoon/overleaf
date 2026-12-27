// 히스토리 화면: Git 커밋을 기록 목록에 함께 보이고, 아무 두 시점(커밋·기록·레이블)을 골라 나란히 비교한다.
//  - picks 가 둘이면 가운데가 왼쪽(이전)·오른쪽(이후) 나란히 보기로 바뀐다 (split-diff-view.tsx)
//  - 커밋은 git-service 의 log 로, 시점의 파일 내용은 git file / history diff(같은 버전) 로 읽는다
import { useEffect, useSyncExternalStore } from 'react'
import { gitApi, type Commit } from '../../util/api'

export type CompareRef =
  | { kind: 'git'; hash: string; title: string; date: number }
  | { kind: 'history'; v: number; title: string; date: number }

export const refKey = (r: CompareRef) =>
  r.kind === 'git' ? `git:${r.hash}` : `v:${r.v}`

type State = {
  picks: CompareRef[]
  commits: Commit[]
  commitsLoaded: boolean
}

let state: State = { picks: [], commits: [], commitsLoaded: false }
const listeners = new Set<() => void>()

function set(patch: Partial<State>) {
  state = { ...state, ...patch }
  listeners.forEach(l => l())
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useCompareState() {
  return useSyncExternalStore(subscribe, () => state)
}

/** 체크칸: 고르거나 빼기. 셋째를 고르면 가장 먼저 고른 것을 뺀다 */
export function togglePick(ref: CompareRef) {
  const key = refKey(ref)
  if (state.picks.some(p => refKey(p) === key)) {
    set({ picks: state.picks.filter(p => refKey(p) !== key) })
  } else {
    set({ picks: [...state.picks, ref].slice(-2) })
  }
}

export function setPicks(picks: CompareRef[]) {
  set({ picks })
}

export function clearPicks() {
  if (state.picks.length) set({ picks: [] })
}

export const isPicked = (ref: CompareRef) =>
  state.picks.some(p => refKey(p) === refKey(ref))

export const commitRef = (c: Commit): CompareRef => ({
  kind: 'git',
  hash: c.hash,
  title: c.message.split('\n')[0] || c.shortHash,
  date: Date.parse(c.date),
})

/** 커밋 하나를 누르면: 바로 앞(부모) 커밋과 비교. 첫 커밋이면 그 커밋만 고른다 */
export function pickCommitWithParent(c: Commit) {
  const parent = state.commits.find(x => x.hash === c.parents[0])
  set({ picks: parent ? [commitRef(parent), commitRef(c)] : [commitRef(c)] })
}

let loading: Promise<void> | null = null

/** 히스토리 화면(history.tsx)을 열 때마다 커밋 목록을 새로 읽는다 (커밋 기능이 없으면 빈 목록). 닫으면 고른 것을 비운다 */
export function useGitCommitsLoader() {
  useEffect(() => {
    if (loading) return
    loading = gitApi
      .log()
      .then(r => set({ commits: r.commits || [], commitsLoaded: true }))
      .catch(() => set({ commits: [], commitsLoaded: true }))
      .finally(() => {
        loading = null
      })
    return () => {
      set({ picks: [] })
    }
  }, [])
}

/**
 * 날짜 내림차순 목록(items)에 커밋을 날짜에 맞춰 끼워 넣는다.
 * 각 item 앞에 와야 할 커밋들과, 맨 끝에 남는 커밋들을 돌려준다.
 */
export function interleave<T>(
  items: T[],
  dateOf: (item: T) => number,
  commits: Commit[],
  atEnd: boolean
) {
  const sorted = [...commits].sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
  const before: Commit[][] = items.map(() => [])
  let i = 0
  items.forEach((item, idx) => {
    const d = dateOf(item)
    while (i < sorted.length && Date.parse(sorted[i].date) >= d) {
      before[idx].push(sorted[i])
      i++
    }
  })
  // 기록을 더 불러올 수 있으면, 마지막 기록보다 오래된 커밋은 다음 묶음을 불러온 뒤에 보인다
  const tail = atEnd ? sorted.slice(i) : []
  return { before, tail }
}
