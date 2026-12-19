import { memo } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import HotkeysModalBottomText from './hotkeys-modal-bottom-text'
import {
  OLModal,
  OLModalBody,
  OLModalFooter,
  OLModalHeader,
  OLModalTitle,
} from '@/shared/components/ol/ol-modal'
import OLButton from '@/shared/components/ol/ol-button'
import OLRow from '@/shared/components/ol/ol-row'
import OLCol from '@/shared/components/ol/ol-col'
import { useFeatureFlag } from '@/shared/context/split-test-context'

export default memo(function HotkeysModal({
  animation = true,
  handleHide,
  show,
  isMac = false,
  trackChangesVisible = false,
}: {
  animation?: boolean
  handleHide: () => void
  show: boolean
  isMac?: boolean
  trackChangesVisible?: boolean
}) {
  const { t } = useTranslation()
  const themed = useFeatureFlag('themed-modals')

  const ctrl = isMac ? 'Cmd' : 'Ctrl'

  return (
    <OLModal
      size="lg"
      onHide={handleHide}
      show={show}
      animation={animation}
      themed={themed}
    >
      <OLModalHeader>
        <OLModalTitle>{t('hotkeys')}</OLModalTitle>
      </OLModalHeader>

      <OLModalBody className="hotkeys-modal">
        <h3>{t('common')}</h3>

        <OLRow>
          <OLCol xs={4}>
            <Hotkey
              combination={`${ctrl} + F`}
              description={t('hotkey_find_and_replace')}
            />
            <Hotkey
              combination={`${ctrl} + Enter`}
              description={t('hotkey_compile')}
            />
          </OLCol>
          <OLCol xs={4}>
            <Hotkey
              combination={`${ctrl} + Z`}
              description={t('hotkey_undo')}
            />
          </OLCol>
          <OLCol xs={4}>
            <Hotkey
              combination={`${ctrl} + Y`}
              description={t('hotkey_redo')}
            />
          </OLCol>
        </OLRow>

        <h3>{t('navigation')}</h3>

        <OLRow>
          <OLCol xs={4}>
            <Hotkey
              combination={`${ctrl} + Home`}
              description={t('hotkey_beginning_of_document')}
            />
          </OLCol>
          <OLCol xs={4}>
            <Hotkey
              combination={`${ctrl} + End`}
              description={t('hotkey_end_of_document')}
            />
          </OLCol>
          <OLCol xs={4}>
            <Hotkey
              combination={`${ctrl} + Shift + L`}
              description={t('hotkey_go_to_line')}
            />
          </OLCol>
        </OLRow>

        <h3>{t('editing')}</h3>

        <OLRow>
          <OLCol xs={4}>
            <Hotkey
              combination={`${ctrl} + /`}
              description={t('hotkey_toggle_comment')}
            />
            <Hotkey
              combination={`${ctrl} + D`}
              description={t('hotkey_delete_current_line')}
            />
            <Hotkey
              combination={`${ctrl} + A`}
              description={t('hotkey_select_all')}
            />
          </OLCol>

          <OLCol xs={4}>
            <Hotkey
              combination="Ctrl + U"
              description={t('hotkey_to_uppercase')}
            />
            <Hotkey
              combination="Ctrl + Shift + U"
              description={t('hotkey_to_lowercase')}
            />
            <Hotkey
              combination="Tab"
              description={t('hotkey_indent_selection')}
            />
          </OLCol>

          <OLCol xs={4}>
            <Hotkey
              combination={`${ctrl} + B`}
              description={t('hotkey_bold_text')}
            />
            <Hotkey
              combination={`${ctrl} + I`}
              description={t('hotkey_italic_text')}
            />
          </OLCol>
        </OLRow>

        <h3>{t('autocomplete')}</h3>

        <OLRow>
          <OLCol xs={4}>
            <Hotkey
              combination="Ctrl + Space"
              description={t('hotkey_autocomplete_menu')}
            />
          </OLCol>
          <OLCol xs={4}>
            <Hotkey
              combination="Up / Down"
              description={t('hotkey_select_candidate')}
            />
          </OLCol>
          <OLCol xs={4}>
            <Hotkey
              combination="Enter / Tab"
              description={t('hotkey_insert_candidate')}
            />
          </OLCol>
        </OLRow>

        <h3>
          <Trans
            i18nKey="autocomplete_references"
            components={{ code: <code /> }}
          />
        </h3>

        <OLRow>
          <OLCol xs={4}>
            <Hotkey
              combination={`Ctrl + Space `}
              description={t('hotkey_search_references')}
            />
          </OLCol>
        </OLRow>

        {trackChangesVisible && (
          <>
            <h3>{t('review')}</h3>

            <OLRow>
              <OLCol xs={4}>
                <Hotkey
                  combination={`${ctrl} + J`}
                  description={t('hotkey_toggle_review_panel')}
                />
              </OLCol>
              <OLCol xs={4}>
                <Hotkey
                  combination={`${ctrl} + Shift + A`}
                  description={t('hotkey_toggle_track_changes')}
                />
              </OLCol>
              <OLCol xs={4}>
                <Hotkey
                  combination={`${ctrl} + Shift + C`}
                  description={t('hotkey_add_a_comment')}
                />
              </OLCol>
            </OLRow>
          </>
        )}
        {/* 논문 도구(paper-assistant): 예전에는 문단 해석 패널 머리에 늘어놓았다 */}
        <h3>논문 읽기·쓰기</h3>

        <OLRow>
          <OLCol xs={4}>
            <Hotkey combination="문장 클릭" description="편집기·PDF 에서 문장 해석 (위 한 줄) · 문단 해석 (아래 패널)" />
            <Hotkey combination="장절 제목 클릭" description="그 장절의 구조 요약" />
            <Hotkey combination={`${ctrl} + 마우스`} description="단어 뜻" />
            <Hotkey combination="PDF 에서 글 고르기 → 💬" description="그 글에 코멘트 (원고의 같은 곳에 붙음)" />
          </OLCol>
          <OLCol xs={4}>
            <Hotkey combination="Ctrl + Alt + M" description="코멘트 달기 (PDF 에서 고른 글·누른 문장, 또는 편집기 커서 문장)" />
            <Hotkey combination="Ctrl + Alt + P" description="문단 번호 보이기·숨기기" />
            <Hotkey combination="Ctrl + Alt + L" description="검정·흰 바탕" />
            <Hotkey combination="Ctrl + B" description="왼쪽 탭 열기·닫기" />
          </OLCol>
          <OLCol xs={4}>
            <Hotkey combination={`${ctrl} + Shift + Enter`} description="마우스(포커스)가 있는 쪽 전체 화면 / 나란히" />
            <Hotkey combination="Alt + ← / →" description="LaTeX·PDF 고르기" />
            <Hotkey combination={`${ctrl} + + / −`} description="초록 테두리 쪽 확대·축소" />
          </OLCol>
        </OLRow>

        <HotkeysModalBottomText />
      </OLModalBody>

      <OLModalFooter>
        <OLButton variant="secondary" onClick={handleHide}>
          {t('close')}
        </OLButton>
      </OLModalFooter>
    </OLModal>
  )
})

function Hotkey({
  combination,
  description,
}: {
  combination: string
  description: string
}) {
  return (
    <div className="hotkey" data-test-selector="hotkey">
      <span className="combination">{combination}</span>
      <span className="description">{description}</span>
    </div>
  )
}
