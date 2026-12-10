// Ctrl+B: 왼쪽 탭(파일 목록·검색 등 레일 패널)을 닫고, 다시 누르면 연다 (VS Code 처럼).
//  - 맥은 굵게가 ⌘+B 라 Ctrl+B 와 겹치지 않는다. Windows·Linux 에서는 Ctrl+B 굵게 대신 이 동작을 한다
//    (굵게는 도구 막대 B 버튼으로)
import { useEffect, useRef } from 'react'
import { useRailContext } from '@/features/ide-react/context/rail-context'

export function useRailToggle() {
  const { togglePane } = useRailContext()
  const toggle = useRef(togglePane)
  toggle.current = togglePane
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'KeyB' || !e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
      e.preventDefault()
      e.stopPropagation()
      toggle.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
}
