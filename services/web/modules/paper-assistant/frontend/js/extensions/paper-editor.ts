// CodeMirror 확장
//  - 현재 편집기를 editorBridge 에 등록 (AI·Git 패널이 선택 영역을 읽고 고치도록)
//  - Ctrl(⌘)+마우스 오버: 단어 뜻 풀이 (Paper Reviewer 방식)
//  - Mod-Alt-e: 선택 문단을 AI 패널에서 수정
import {
  EditorView,
  hoverTooltip,
  keymap,
  ViewPlugin,
  ViewUpdate,
} from '@codemirror/view'
import { Extension } from '@codemirror/state'
import { aiApi, errorMessage, getProvider } from '../util/api'
import { editorBridge, openPaperRailTab } from '../util/editor-bridge'

let modifierDown = false

const modifierTracker = EditorView.domEventHandlers({
  mousemove(event) {
    modifierDown = event.ctrlKey || event.metaKey
    return false
  },
  keydown(event) {
    if (event.key === 'Control' || event.key === 'Meta') modifierDown = true
    return false
  },
  keyup(event) {
    if (event.key === 'Control' || event.key === 'Meta') modifierDown = false
    return false
  },
  blur() {
    modifierDown = false
    return false
  },
})

const definitionCache = new Map<string, string>()

function sentenceAround(lineText: string, offset: number) {
  // 문장 경계(. ? !)로 자르고, 너무 길면 단어 주변 300자
  const before = lineText.slice(0, offset)
  const after = lineText.slice(offset)
  const start = Math.max(
    before.lastIndexOf('. '),
    before.lastIndexOf('? '),
    before.lastIndexOf('! ')
  )
  const endMatch = after.search(/[.?!](\s|$)/)
  const sentence = lineText.slice(
    start === -1 ? 0 : start + 2,
    endMatch === -1 ? lineText.length : offset + endMatch + 1
  )
  return sentence.length > 400
    ? lineText.slice(Math.max(0, offset - 200), offset + 200)
    : sentence
}

const definitionTooltip = hoverTooltip(
  (view, pos) => {
    if (!modifierDown) return null
    const range = view.state.wordAt(pos)
    if (!range) return null
    const word = view.state.sliceDoc(range.from, range.to)
    if (word.length < 2 || word.length > 60 || !/\p{L}/u.test(word)) {
      return null
    }
    const line = view.state.doc.lineAt(pos)
    const sentence = sentenceAround(line.text, range.from - line.from).trim()
    const key = `${word.toLowerCase()}\u0000${sentence}`

    return {
      pos: range.from,
      end: range.to,
      above: true,
      create() {
        const dom = document.createElement('div')
        dom.className = 'paper-define-tooltip'
        const title = document.createElement('div')
        title.className = 'paper-define-word'
        title.textContent = word
        const body = document.createElement('div')
        body.className = 'paper-define-body'
        dom.append(title, body)

        const cached = definitionCache.get(key)
        if (cached) {
          body.textContent = cached
        } else {
          body.textContent = '뜻을 찾는 중…'
          aiApi
            .define({ provider: getProvider(), word, sentence })
            .then(result => {
              definitionCache.set(key, result.text)
              body.textContent = result.text
            })
            .catch(err => {
              body.textContent = errorMessage(err)
              dom.classList.add('paper-define-error')
            })
        }
        return { dom }
      },
    }
  },
  { hoverTime: 400 }
)

const definitionTheme = EditorView.baseTheme({
  '.paper-define-tooltip': {
    maxWidth: '420px',
    padding: '8px 10px',
    fontSize: '13px',
    lineHeight: '1.5',
    whiteSpace: 'pre-wrap',
  },
  '.paper-define-word': {
    fontWeight: 'bold',
    marginBottom: '4px',
  },
  '.paper-define-error .paper-define-body': {
    color: 'var(--content-danger, #b83a33)',
  },
})

const rewriteKeymap = keymap.of([
  {
    key: 'Mod-Alt-e',
    run: () => {
      openPaperRailTab('paper-ai')
      return true
    },
  },
])

function bridgePlugin(docName: string | null) {
  return ViewPlugin.fromClass(
    class {
      constructor(readonly view: EditorView) {
        editorBridge.setView(view, docName)
      }

      update(update: ViewUpdate) {
        if (update.selectionSet || update.docChanged) {
          editorBridge.changed()
        }
        if (update.focusChanged && update.view.hasFocus) {
          editorBridge.setView(update.view, docName)
        }
      }

      destroy() {
        editorBridge.clearView(this.view)
      }
    }
  )
}

export const extension = (options: { docName?: string }): Extension => [
  bridgePlugin(options?.docName ?? null),
  modifierTracker,
  definitionTooltip,
  definitionTheme,
  rewriteKeymap,
]
