// Ctrl+Alt+L (맥은 Ctrl+Option+L): 화면 전체를 검정 바탕 ↔ 흰 바탕으로 바꾼다.
//  - 전체 테마(overallTheme)와 편집기 테마(editorTheme)를 함께 바꾼다 (둘이 따로 저장되기 때문)
//  - 편집기 테마는 밝은·어두운 쪽 각각 사용자가 고른 것을 기억해 두었다가 되돌린다
//  - 어두운 쪽으로 갈 때 PDF 어두운 모드도 켠다 (PDF·Visual 의 그림·표도 어둡게)
//  - 설정은 계정에 저장되어 새로고침·다른 프로젝트에서도 유지된다
import { useEffect, useRef } from 'react'
import { useUserSettingsContext } from '@/shared/context/user-settings-context'
import { useActiveOverallTheme } from '@/shared/hooks/use-active-overall-theme'
import { saveUserSettings } from '@/features/ide-settings/utils/api'
import getMeta from '@/utils/meta'

const DARK_DEFAULT = 'overleaf_dark'
const LIGHT_DEFAULT = 'textmate'

/** 편집기 테마가 어두운 것인지 (Overleaf 가 주는 테마 목록의 dark 표시로) */
function isDark(name: string | undefined) {
  if (!name) return false
  const list = [
    ...((getMeta('ol-editorThemes') as { name: string; dark: boolean }[] | undefined) || []),
    ...((getMeta('ol-legacyEditorThemes') as { name: string; dark: boolean }[] | undefined) || []),
  ]
  const t = list.find(x => x.name === name)
  return t ? t.dark : /dark|night|monokai|dracula|cobalt|ambiance|chaos|clouds_midnight|idle_fingers|kr_theme|merbivore|mono_industrial|pastel_on_dark|solarized_dark|terminal|tomorrow_night|twilight|vibrant_ink/.test(name)
}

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
      // 바꿀 편집기 테마: 기억해 둔 것이 그쪽(어두운/밝은) 테마일 때만 쓴다
      const editorTheme = toDark
        ? isDark(s.editorDarkTheme)
          ? s.editorDarkTheme
          : isDark(current)
            ? current
            : DARK_DEFAULT
        : s.editorLightTheme && !isDark(s.editorLightTheme)
          ? s.editorLightTheme
          : current && !isDark(current)
            ? current
            : LIGHT_DEFAULT
      // 지금 편집기 테마가 그쪽 테마면 기억해 둔다 (다음에 돌아올 때 쓴다)
      const remember: Partial<typeof s> = {}
      if (current && isDark(current)) remember.editorDarkTheme = current
      if (current && !isDark(current)) remember.editorLightTheme = current
      // PDF 도 어둡게 (Overleaf 의 "PDF 어두운 모드": 어두운 화면일 때만 적용된다)
      const pdf = toDark ? { darkModePdf: true } : {}
      const next = { overallTheme, editorTheme, ...remember, ...pdf } as Partial<typeof s>
      setUserSettings(prev => ({ ...prev, ...next }))
      for (const [k, v] of Object.entries(next)) {
        saveUserSettings(k as keyof typeof s, v as never)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [setUserSettings])
}
