// paper-assistant 모듈이 Visual 편집기를 PDF 처럼 보이게 하려고 쓰는 연결 고리.
//  - citeLabel: \cite{a,b} 를 PDF 와 같은 번호([1], [2])로
//  - refLabel: \ref / \eqref 를 번호로
//  - floatWidget: figure/table/algorithm 환경을 원고에서 직접 그린 모습으로
//  - equationMath: 수식 오른쪽 번호 (n) (줄마다 \tag{n})
// 모듈이 값을 넣지 않으면 원래 Overleaf 모양 그대로다.
import { EditorState } from '@codemirror/state'
import { WidgetType } from '@codemirror/view'

export type PaperVisualHooks = {
  citeLabel?: (state: EditorState, keys: string[]) => string | null
  /** 인용을 위첨자로 그릴지 (클래스가 \cite 를 \textsuperscript 로 바꾼 경우) */
  citeSup?: (state: EditorState) => boolean
  /** \ref{key} / \eqref{key} → PDF 와 같은 번호 (모르면 null: 원래 모양) */
  refLabel?: (state: EditorState, command: string, key: string) => string | null
  /** figure / table / algorithm 환경 → 직접 그린 모습 */
  floatWidget?: (
    state: EditorState,
    env: { name: string; from: number; to: number }
  ) => WidgetType | null
  /** 번호 붙는 수식 환경(시작 위치, MathJax 에 넘길 글) → 줄마다 \tag{n} 을 넣은 글 (없으면 null) */
  equationMath?: (state: EditorState, envFrom: number, content: string) => string | null
  /** 다른 파일(main.tex 프리앰블 등)에 있는 사용자 정의 명령: MathJax 에 먼저 넘길 정의 글 */
  mathDefinitions?: () => string
  /** 원고의 \newcolumntype 정의 (표 열 형식 Y, L{2cm} 등을 펼쳐 읽는다) */
  columnTypes?: () => Record<string, { args: number; body: string }>
}

export const paperVisualHooks: PaperVisualHooks = {}

export class PaperCiteWidget extends WidgetType {
  constructor(
    readonly label: string,
    readonly sup = false
  ) {
    super()
  }

  toDOM() {
    const el = document.createElement(this.sup ? 'sup' : 'span')
    el.className = 'ol-cm-paper-cite'
    el.textContent = this.label
    return el
  }

  eq(other: PaperCiteWidget) {
    return other.label === this.label && other.sup === this.sup
  }

  ignoreEvent(event: Event) {
    return event.type !== 'mousedown' && event.type !== 'mouseup'
  }
}

/** IEEE 키워드 환경 앞: PDF 처럼 "Index Terms—" */
export class PaperKeywordsWidget extends WidgetType {
  toDOM() {
    const el = document.createElement('span')
    el.className = 'ol-cm-paper-keywords'
    el.textContent = 'Index Terms—'
    el.style.fontWeight = '700'
    el.style.fontStyle = 'italic'
    return el
  }

  eq() {
    return true
  }

  ignoreEvent(event: Event) {
    return event.type !== 'mousedown' && event.type !== 'mouseup'
  }
}
