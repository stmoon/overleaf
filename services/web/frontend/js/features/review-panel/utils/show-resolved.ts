// paper-assistant: 검토 패널에 해결된 코멘트도 함께 보일지 (브라우저에 기억)
import { useEffect, useState } from 'react'

const KEY = 'paper-review-show-resolved'
const EVENT = 'review-panel:show-resolved'

export function getShowResolved() {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

export function setShowResolved(value: boolean) {
  try {
    localStorage.setItem(KEY, value ? '1' : '0')
  } catch {}
  window.dispatchEvent(new Event(EVENT))
}

export function useShowResolved() {
  const [value, setValue] = useState(getShowResolved)
  useEffect(() => {
    const onChange = () => setValue(getShowResolved())
    window.addEventListener(EVENT, onChange)
    return () => window.removeEventListener(EVENT, onChange)
  }, [])
  return value
}
