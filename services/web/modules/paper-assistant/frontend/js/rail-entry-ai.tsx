import type { RailElement } from '@/features/ide-react/util/rail-types'
import PaperAiPanel from './components/paper-ai-panel'

const paperAiRailEntry: RailElement = {
  key: 'paper-ai',
  icon: 'smart_toy',
  title: 'AI 도우미',
  component: <PaperAiPanel />,
  mountOnFirstLoad: false,
}

export default paperAiRailEntry
