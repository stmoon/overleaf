// Ctrl + '+' / Ctrl + '-': 활성인 쪽(초록 테두리)을 키우고 줄인다.
//  - PDF 가 활성이면 PDF 확대·축소 (너비 맞춤 기준 단계, Ctrl+0 은 너비 맞춤). 편집기 글자는 그대로
//  - 편집기가 활성이면 원고(LaTeX) 편집기 글자 (Code·Visual 모두)
//  - 설정 > 편집기 글자 크기와 같은 값(10~24px)을 한 칸씩 옮기고 계정에 저장한다
//  - 브라우저 전체 확대(메뉴까지 커짐) 대신 이 동작을 한다. 맥은 ⌘ + '+' / '-' 도 같다
//  - Ctrl(⌘)+0 은 잡지 않는다 (이미 커진 브라우저 확대를 되돌리는 데 쓴다)
import { useEffect, useRef } from 'react'
import { useUserSettingsContext } from '@/shared/context/user-settings-context'
import { saveUserSettings } from '@/features/ide-settings/utils/api'
import { activePane } from './active-pane'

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
      const zero = e.code === 'Digit0' || e.code === 'Numpad0' || e.key === '0'
      if (activePane() === 'pdf') {
        const pdf = document.querySelector<HTMLElement>('.pdfjs-viewer-outer')
        if (pdf && pdf.offsetParent !== null && (up || down || zero)) {
          // PDF 안에 포커스가 있으면 PDF 뷰어가 직접 처리한다
          if (pdf.contains(e.target as Node)) return
          e.preventDefault()
          e.stopPropagation()
          pdf.dispatchEvent(
            new KeyboardEvent('keydown', {
              key: up ? '+' : down ? '-' : '0',
              ctrlKey: e.ctrlKey,
              metaKey: e.metaKey,
              bubbles: true,
              cancelable: true,
            })
          )
          return
        }
      }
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
