// Ctrl+Alt+L (맥은 Ctrl+Option+L): 화면 전체를 검정 바탕 ↔ 흰 바탕으로 바꾼다.
//  - 전체 테마(overallTheme)와 편집기 테마(editorTheme)를 함께 바꾼다 (둘이 따로 저장되기 때문)
//  - 편집기 테마는 밝은·어두운 쪽 각각 사용자가 고른 것을 기억해 두었다가 되돌린다
//  - 설정은 계정에 저장되어 새로고침·다른 프로젝트에서도 유지된다
import { useEffect, useRef } from 'react'
import { useUserSettingsContext } from '@/shared/context/user-settings-context'
import { useActiveOverallTheme } from '@/shared/hooks/use-active-overall-theme'
import { saveUserSettings } from '@/features/ide-settings/utils/api'

const DARK_DEFAULT = 'overleaf_dark'
const LIGHT_DEFAULT = 'textmate'

export function useThemeToggle() {
  const active = useActiveOverallTheme()
  const { userSettings, setUserSettings } = useUserSettingsContext()
  const latest = useRef({ active, userSettings })
  latest.current = { active, userSettings }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // 맥에서 Option 을 누르면 e.key 가 바뀌므로 e.code 로 본다
      if (e.code !== 'KeyL' || !e.ctrlKey || !e.altKey || e.shiftKey || e.metaKey) return
      e.preventDefault()
      e.stopPropagation()
      const { active, userSettings: s } = latest.current
      const toDark = active === 'light'
      const overallTheme = toDark ? '' : 'light-'
      const current = s.editorTheme
      const editorTheme = toDark
        ? s.editorDarkTheme || DARK_DEFAULT
        : s.editorLightTheme || LIGHT_DEFAULT
      // 지금 편집기 테마를 이쪽(밝은/어두운) 기억 자리에 둔다
      const remember = toDark
        ? { editorLightTheme: current || LIGHT_DEFAULT }
        : { editorDarkTheme: current || DARK_DEFAULT }
      setUserSettings(prev => ({ ...prev, overallTheme, editorTheme, ...remember }))
      saveUserSettings('overallTheme', overallTheme)
      saveUserSettings('editorTheme', editorTheme)
      for (const [k, v] of Object.entries(remember)) {
        saveUserSettings(k as 'editorLightTheme' | 'editorDarkTheme', v)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [setUserSettings])
}
