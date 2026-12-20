// 편집기에 색으로 보일 "비교 기준" 커밋.
//  - 기본은 마지막 커밋(HEAD): 마지막 커밋 뒤로 바꾼 곳이 색으로 보인다
//  - Git 패널 기록에서 커밋을 누르면 그 커밋이 기준이 된다 (다시 누르면 마지막 커밋으로)
//  - 커밋하면 version 이 올라 기준 글을 다시 받는다
export type GitBase = { ref: string | null; label: string | null; enabled: boolean; version: number }

const ENABLED_KEY = 'paper-git-colors'
function loadEnabled() {
  try {
    // 바뀐 곳 색 보기는 늘 켠다 (끄는 체크 상자는 없앴다)
    return true
  } catch {
    return true
  }
}

let base: GitBase = { ref: null, label: null, enabled: loadEnabled(), version: 0 }
const listeners = new Set<() => void>()

export function gitBase() {
  return base
}

function set(next: Partial<GitBase>) {
  base = { ...base, ...next }
  listeners.forEach(fn => fn())
}

export function setGitBase(ref: string | null, label: string | null = null) {
  set({ ref, label })
}

export function setGitColors(enabled: boolean) {
  try {
    localStorage.setItem(ENABLED_KEY, enabled ? '1' : '0')
  } catch {
    // 저장이 안 돼도 이번 화면에서는 따른다
  }
  set({ enabled })
}

/** 커밋·브랜치 전환 뒤: 기준 글을 다시 받는다 */
export function refreshGitBase() {
  set({ version: base.version + 1 })
}

export function onGitBase(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
