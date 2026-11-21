// CodeMirror 확장
//  - 현재 편집기를 editorBridge 에 등록 (AI·Git 패널이 선택 영역을 읽고 고치도록)
//  - Ctrl(⌘)+마우스 오버: 단어 뜻 풀이 (Paper Reviewer 방식)
//  - Mod-Alt-e: 선택 문단을 AI 패널에서 수정
import {
  EditorView,
  keymap,
  showTooltip,
  Tooltip,
  ViewPlugin,
  ViewUpdate,
} from '@codemirror/view'
import { Extension, StateEffect, StateField } from '@codemirror/state'
import { aiApi, errorMessage, usableProvider } from '../util/api'
import { editorBridge, openPaperRailTab } from '../util/editor-bridge'

// ---- Ctrl(⌘)+마우스 오버: 단어 뜻 ----
// CodeMirror 의 hoverTooltip 은 "마우스가 움직일 때" 만 검사해서, 단어 위에 마우스를
// 올려 둔 채 Ctrl 을 누르면 아무 일도 일어나지 않았다. 그래서 마우스 위치를 직접 기억하고
//  - Ctrl(⌘)을 누른 채 마우스를 움직여 단어 위에 잠시 멈추거나
//  - 단어 위에 마우스를 둔 채 Ctrl(⌘)을 누르면
// 뜻을 보여준다. Ctrl 키는 편집기에 포커스가 없어도 받도록 window 에서 듣는다.

type DefineTarget = { from: number; to: number; word: string; sentence: string }

const setDefinition = StateEffect.define<DefineTarget | null>()

const definitionCache = new Map<string, string>()

function sentenceAround(lineText: string, offset: number) {
  // 문장 경계(. ? !)로 자르고, 너무 길면 단어 주변 400자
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

function definitionTooltip(target: DefineTarget): Tooltip {
  const { word, sentence } = target
  const key = `${word.toLowerCase()}\u0000${sentence}`
  return {
    pos: target.from,
    end: target.to,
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
        usableProvider()
          .then(provider => aiApi.define({ provider, word, sentence }))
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
}

const definitionField = StateField.define<{
  target: DefineTarget
  tooltip: Tooltip
} | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setDefinition)) {
        return effect.value
          ? { target: effect.value, tooltip: definitionTooltip(effect.value) }
          : null
      }
    }
    return value && tr.docChanged ? null : value
  },
  provide: field => showTooltip.from(field, value => value?.tooltip ?? null),
})

function targetAt(view: EditorView, x: number, y: number): DefineTarget | null {
  const pos = view.posAtCoords({ x, y }, false)
  if (pos == null) return null
  const range = view.state.wordAt(pos)
  if (!range) return null
  // 줄 끝 빈 곳 등 단어에서 멀리 떨어진 곳이면 무시
  const start = view.coordsAtPos(range.from)
  const end = view.coordsAtPos(range.to, -1)
  if (!start || !end || x < start.left - 2 || x > end.right + 2) return null
  if (y < start.top - 2 || y > start.bottom + 2) return null
  const word = view.state.sliceDoc(range.from, range.to)
  if (word.length < 2 || word.length > 60 || !/\p{L}/u.test(word)) return null
  const line = view.state.doc.lineAt(range.from)
  const sentence = sentenceAround(line.text, range.from - line.from).trim()
  return { from: range.from, to: range.to, word, sentence }
}

const HOVER_DELAY = 300

const definitionController = ViewPlugin.fromClass(
  class {
    mouse: { x: number; y: number } | null = null
    timer: number | null = null

    constructor(readonly view: EditorView) {
      window.addEventListener('keydown', this.onKeyDown, true)
    }

    destroy() {
      window.removeEventListener('keydown', this.onKeyDown, true)
      this.cancel()
    }

    cancel() {
      if (this.timer != null) {
        window.clearTimeout(this.timer)
        this.timer = null
      }
    }

    current() {
      return this.view.state.field(definitionField, false)?.target ?? null
    }

    show(target: DefineTarget | null) {
      const current = this.current()
      if (
        target &&
        current &&
        current.from === target.from &&
        current.to === target.to
      ) {
        return
      }
      if (!target && !current) return
      this.view.dispatch({ effects: setDefinition.of(target) })
    }

    lookupSoon(delay: number) {
      this.cancel()
      this.timer = window.setTimeout(() => {
        this.timer = null
        if (!this.mouse) return
        const target = targetAt(this.view, this.mouse.x, this.mouse.y)
        if (target) this.show(target)
      }, delay)
    }

    onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        this.cancel()
        this.show(null)
        return
      }
      if ((event.key === 'Control' || event.key === 'Meta') && !event.repeat) {
        if (this.mouse) this.lookupSoon(0)
      }
    }

    onMouseMove(event: MouseEvent) {
      this.mouse = { x: event.clientX, y: event.clientY }
      if (event.ctrlKey || event.metaKey) {
        this.lookupSoon(HOVER_DELAY)
        return
      }
      this.cancel()
      // Ctrl 없이 다른 곳으로 옮기면 닫는다 (뜻 풀이 위로 옮기는 것은 허용)
      const current = this.current()
      if (
        current &&
        !(event.target as HTMLElement | null)?.closest?.('.paper-define-tooltip')
      ) {
        const target = targetAt(this.view, event.clientX, event.clientY)
        if (!target || target.from !== current.from) this.show(null)
      }
    }
  },
  {
    eventObservers: {
      mousemove(event) {
        this.onMouseMove(event)
      },
      mouseleave() {
        this.mouse = null
        this.cancel()
      },
    },
  }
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
  definitionField,
  definitionController,
  definitionTheme,
  rewriteKeymap,
]
