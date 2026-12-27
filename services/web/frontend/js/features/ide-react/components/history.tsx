import { createPortal } from 'react-dom'
import HistoryFileTree from '@/features/history/components/history-file-tree'
import LoadingSpinner from '@/shared/components/loading-spinner'
import DiffView from '@/features/history/components/diff-view/diff-view'
import ChangeList from '@/features/history/components/change-list/change-list'
import { useHistoryContext } from '@/features/history/context/history-context'
// paper-assistant: Git 커밋을 기록 목록에 함께, 두 시점을 골라 왼쪽·오른쪽 나란히 비교
import SplitDiffView from '../../../../../modules/paper-assistant/frontend/js/components/history-compare/split-diff-view'
import {
  useCompareState,
  useGitCommitsLoader,
} from '../../../../../modules/paper-assistant/frontend/js/components/history-compare/store'

export default function History() {
  const { updatesInfo } = useHistoryContext()
  useGitCommitsLoader()
  const { picks } = useCompareState()
  const fileTreeContainer = document.getElementById('history-file-tree')

  return (
    <>
      {fileTreeContainer &&
        createPortal(<HistoryFileTree />, fileTreeContainer)}
      <div className="history-react">
        {updatesInfo.loadingState === 'loadingInitial' ? (
          <LoadingSpinner />
        ) : (
          <>
            {picks.length === 2 ? <SplitDiffView /> : <DiffView />}
            <ChangeList />
          </>
        )}
      </div>
    </>
  )
}
