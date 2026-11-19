import type { RailElement } from '@/features/ide-react/util/rail-types'
import PaperGitPanel from './components/paper-git-panel'

const paperGitRailEntry: RailElement = {
  key: 'paper-git',
  icon: 'call_split',
  title: '버전 관리 (Git)',
  component: <PaperGitPanel />,
}

export default paperGitRailEntry
