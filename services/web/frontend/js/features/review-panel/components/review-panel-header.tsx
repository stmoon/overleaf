import { FC, memo } from 'react'
import { setShowResolved, useShowResolved } from '../utils/show-resolved'
import { useTranslation } from 'react-i18next'
import RailPanelHeader from '@/features/ide-react/components/rail/rail-panel-header'

// paper-assistant: 해결된 코멘트는 팝업 목록 대신 "해결된 것도 보기"로 패널에 함께 보인다
const ShowResolvedToggle: FC = () => {
  const showResolved = useShowResolved()
  return (
    <label className="review-panel-show-resolved">
      <input
        type="checkbox"
        checked={showResolved}
        onChange={e => setShowResolved(e.target.checked)}
      />
      해결된 것도 보기
    </label>
  )
}

const ReviewPanelHeader: FC = () => {
  const { t } = useTranslation()

  return (
    <div className="review-panel-header">
      <RailPanelHeader
        title={t('review')}
        actions={<ShowResolvedToggle key="show-resolved" />}
      />
    </div>
  )
}

export default memo(ReviewPanelHeader)
