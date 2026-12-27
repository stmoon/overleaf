import classnames from 'classnames'
import { HistoryContextValue } from '../../context/types/history-context-value'
import { UpdateRange } from '../../services/types/update'
import { ReactNode, MouseEvent } from 'react'
import { ItemSelectionState } from '../../utils/history-details'
// paper-assistant: 커밋·기록·레이블 어느 둘이든 골라 나란히 비교
import ComparePick from '../../../../../../modules/paper-assistant/frontend/js/components/history-compare/compare-pick'
import { clearPicks } from '../../../../../../modules/paper-assistant/frontend/js/components/history-compare/store'

type HistoryVersionDetailsProps = {
  children: ReactNode
  updateRange: UpdateRange
  selectionState: ItemSelectionState
  selectable: boolean
  setSelection: HistoryContextValue['setSelection']
}

function HistoryVersionDetails({
  children,
  selectionState,
  updateRange,
  selectable,
  setSelection,
}: HistoryVersionDetailsProps) {
  const handleSelect = (e: MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement
    if (target.closest('.paper-cmp-pick')) return
    if (!target.closest('.dropdown') && e.currentTarget.contains(target)) {
      clearPicks()
      setSelection(({ previouslySelectedPathname }) => ({
        updateRange,
        comparing: false,
        files: [],
        previouslySelectedPathname,
      }))
    }
  }

  return (
    // TODO: Sort out accessibility for this
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events,jsx-a11y/no-static-element-interactions
    <div
      className={classnames('history-version-details', {
        'history-version-selected':
          selectionState === 'upperSelected' ||
          selectionState === 'lowerSelected' ||
          selectionState === 'selected',
        'history-version-within-selected': selectionState === 'withinSelected',
        'history-version-selectable': selectable,
      })}
      data-testid="history-version-details"
      data-selected={selectionState}
      onClick={
        selectable
          ? handleSelect
          : e => {
              // 이미 보고 있는 기록을 눌러도 나란히 보기에서 나온다
              if (!(e.target as HTMLElement).closest('.paper-cmp-pick, .dropdown')) clearPicks()
            }
      }
    >
      <div className="paper-cmp-pick-slot">
        <ComparePick
          compareRef={{
            kind: 'history',
            v: updateRange.toV,
            title: '기록',
            date: updateRange.toVTimestamp,
          }}
        />
      </div>
      {children}
    </div>
  )
}

export default HistoryVersionDetails
