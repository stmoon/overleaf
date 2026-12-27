import { useUserContext } from '../../../../shared/context/user-context'
import { isVersionSelected } from '../../utils/history-details'
import { Fragment, useMemo } from 'react'
import LabelListItem from './label-list-item'
import useDropdownActiveItem from '../../hooks/use-dropdown-active-item'
import { getVersionWithLabels } from '../../utils/label'
import { useHistoryContext } from '../../context/history-context'
// paper-assistant: Git 커밋을 날짜 순서에 맞춰 함께 보인다
import { GitCommitItems } from '../../../../../../modules/paper-assistant/frontend/js/components/history-compare/git-commit-item'
import {
  interleave,
  useCompareState,
} from '../../../../../../modules/paper-assistant/frontend/js/components/history-compare/store'

function LabelsList() {
  const { id: currentUserId } = useUserContext()
  const { projectId, labels, selection, setSelection } = useHistoryContext()
  const { activeDropdownItem, setActiveDropdownItem, closeDropdownForItem } =
    useDropdownActiveItem()

  const versionWithLabels = useMemo(
    () => getVersionWithLabels(labels),
    [labels]
  )
  const { commits } = useCompareState()
  const labelDate = (labels: typeof versionWithLabels[number]['labels']) =>
    labels[0].lastUpdatedTimestamp ?? Date.parse(labels[0].created_at)
  const gitPlaced = interleave(
    versionWithLabels,
    v => labelDate(v.labels),
    commits,
    true
  )

  return (
    <>
      {versionWithLabels.map(({ version, labels }, index) => {
        const selectionState = isVersionSelected(selection, version)
        const dropdownActive =
          version === activeDropdownItem.item &&
          activeDropdownItem.whichDropDown === 'moreOptions'
        const compareDropdownActive =
          version === activeDropdownItem.item &&
          activeDropdownItem.whichDropDown === 'compare'

        return (
          <Fragment key={version}>
          <GitCommitItems commits={gitPlaced.before[index]} />
          <LabelListItem
            labels={labels}
            version={version}
            currentUserId={currentUserId!}
            projectId={projectId}
            selectionState={selectionState}
            selectable={selectionState !== 'selected'}
            setSelection={setSelection}
            dropdownOpen={activeDropdownItem.isOpened && dropdownActive}
            dropdownActive={dropdownActive}
            compareDropdownActive={compareDropdownActive}
            compareDropdownOpen={
              activeDropdownItem.isOpened && compareDropdownActive
            }
            setActiveDropdownItem={setActiveDropdownItem}
            closeDropdownForItem={closeDropdownForItem}
          />
          </Fragment>
        )
      })}
      <GitCommitItems commits={gitPlaced.tail} />
    </>
  )
}

export default LabelsList
