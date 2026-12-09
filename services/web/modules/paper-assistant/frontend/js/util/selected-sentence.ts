// 편집기·PDF 에서 누른 문장 (원고 문장 키). 그 번역은 아래 패널 맨 위 한 줄에 나온다.
type Listener = (key: string | null) => void
let selected: string | null = null
const listeners = new Set<Listener>()

export function selectedSentence() {
  return selected
}

export function setSelectedSentence(key: string | null) {
  if (key === selected) return
  selected = key
  for (const fn of listeners) fn(key)
}

export function onSelectedSentence(fn: Listener) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
