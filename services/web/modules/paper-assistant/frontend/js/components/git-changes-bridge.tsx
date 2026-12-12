// 지금 편집기에 열린 파일의 "비교 기준" 글(마지막 커밋 또는 Git 패널에서 고른 커밋)을 받아
// 편집기 확장(git-changes.ts)에 넣는다. 편집기 안에 붙는 보이지 않는 부품.
import { useCallback, useEffect, useRef, useState } from 'react'
import useSocketListener from '@/features/ide-react/hooks/use-socket-listener'
import { useConnectionContext } from '@/features/ide-react/context/connection-context'
import { useFileTreePathContext } from '@/features/file-tree/contexts/file-tree-path'
import { useEditorManagerContext } from '@/features/ide-react/context/editor-manager-context'
import { useEditorOpenDocContext } from '@/features/ide-react/context/editor-open-doc-context'
import { editorBridge } from '../util/editor-bridge'
import { gitBase, onGitBase, refreshGitBase } from '../util/git-base'
import { gitApi } from '../util/api'
import { setGitBaseText } from '../extensions/git-changes'

export default function GitChangesBridge() {
  const { pathInFolder } = useFileTreePathContext()
  const { getCurrentDocumentId } = useEditorManagerContext()
  const { openDocName, currentDocumentId } = useEditorOpenDocContext()
  const [base, setBase] = useState(gitBase)
  const [viewTick, setViewTick] = useState(0)
  // Claude·ChatGPT(MCP)가 원고를 고치면 잠시 뒤 다시 컴파일해 바뀐 PDF 를 보인다 (여러 번 고치면 마지막 뒤 한 번)
  const { socket } = useConnectionContext()
  const recompileTimer = useRef<number | null>(null)
  const onMcpChanged = useCallback(() => {
    if (recompileTimer.current != null) window.clearTimeout(recompileTimer.current)
    recompileTimer.current = window.setTimeout(() => {
      recompileTimer.current = null
      window.dispatchEvent(new Event('pdf:recompile'))
    }, 1500)
  }, [])
  useSocketListener(socket, 'paper-mcp-changed', onMcpChanged)
  useEffect(
    () => () => {
      if (recompileTimer.current != null) window.clearTimeout(recompileTimer.current)
    },
    []
  )
  useEffect(() => onGitBase(() => setBase(gitBase())), [])
  // 다른 곳(다른 탭·Claude MCP·다른 사람)에서 커밋했을 수 있으니 창으로 돌아오면 기준을 다시 받는다
  useEffect(() => {
    const onFocus = () => refreshGitBase()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])
  // 편집기 화면이나 열린 문서가 바뀔 때만 (커서 이동 알림은 무시)
  useEffect(() => {
    let lastView = editorBridge.getView()
    let lastName = editorBridge.getDocName()
    return editorBridge.subscribe(() => {
      const v = editorBridge.getView()
      const n = editorBridge.getDocName()
      if (v !== lastView || n !== lastName) {
        lastView = v
        lastName = n
        setViewTick(t => t + 1)
      }
    })
  }, [])

  useEffect(() => {
    const view = editorBridge.getView()
    if (!view) return
    const docId = getCurrentDocumentId()
    const path = docId ? pathInFolder(docId) : null
    if (!base.enabled || !path) {
      view.dispatch({ effects: setGitBaseText.of(null) })
      return
    }
    let live = true
    gitApi
      .file(base.ref || 'HEAD', path)
      .then(r => {
        // 커밋에 없던 파일은 전체가 새로 넣은 글
        if (live) editorBridge.getView()?.dispatch({ effects: setGitBaseText.of(r.content ?? '') })
      })
      .catch(() => {
        // 아직 커밋이 없거나 Git 서비스가 없음: 색 없이
        if (live) editorBridge.getView()?.dispatch({ effects: setGitBaseText.of(null) })
      })
    return () => {
      live = false
    }
    // viewTick: 편집기가 새 문서로 바뀔 때마다
  }, [base, openDocName, currentDocumentId, viewTick, getCurrentDocumentId, pathInFolder])

  return null
}
