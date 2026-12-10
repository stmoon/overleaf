// Ctrl + '+' / Ctrl + '-': 원고(LaTeX) 편집기 글자를 키우고 줄인다 (Code·Visual 모두).
//  - 설정 > 편집기 글자 크기와 같은 값(10~24px)을 한 칸씩 옮기고 계정에 저장한다
//  - 브라우저 전체 확대(메뉴까지 커짐) 대신 이 동작을 한다. 맥은 ⌘ + '+' / '-' 도 같다
//  - Ctrl(⌘)+0 은 잡지 않는다 (이미 커진 브라우저 확대를 되돌리는 데 쓴다)
import { useEffect, useRef } from 'react'
import { useUserSettingsContext } from '@/shared/context/user-settings-context'
import { saveUserSettings } from '@/features/ide-settings/utils/api'

const SIZES = [10, 11, 12, 13, 14, 16, 18, 20, 22, 24]

function step(size: number, dir: 1 | -1) {
  if (dir > 0) return SIZES.find(s => s > size) ?? SIZES[SIZES.length - 1]
  return [...SIZES].reverse().find(s => s < size) ?? SIZES[0]
}

export function useFontSizeKeys() {
  const { userSettings, setUserSettings } = useUserSettingsContext()
  const size = useRef(userSettings.fontSize)
  size.current = userSettings.fontSize

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return
      const up = e.code === 'Equal' || e.code === 'NumpadAdd' || e.key === '+' || e.key === '='
      const down = e.code === 'Minus' || e.code === 'NumpadSubtract' || e.key === '-' || e.key === '_'
      if (!up && !down) return
      e.preventDefault()
      e.stopPropagation()
      const next = step(size.current, up ? 1 : -1)
      if (next === size.current) return
      size.current = next
      setUserSettings(prev => ({ ...prev, fontSize: next }))
      saveUserSettings('fontSize', next)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [setUserSettings])
}
