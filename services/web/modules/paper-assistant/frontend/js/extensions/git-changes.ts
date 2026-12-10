// 편집기에 Git 비교 기준(마지막 커밋 또는 고른 커밋)과 달라진 곳을 색으로 보인다 (Code·Visual 모두).
//  - 새로 넣은 줄: 초록 배경
//  - 고친 줄: 노란 배경 + 바뀐 단어는 진하게
//  - 지운 글: 그 자리에 빨간 취소선으로 (긴 것은 앞 몇 줄만)
// 기준 글은 comment-bridge 처럼 편집기 안에 붙는 git-changes-bridge.tsx 가 받아 넣는다.
import { Extension, StateEffect, StateField, Text } from '@codemirror/state'
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate, WidgetType } from '@codemirror/view'
import { diffArrays, diffWordsWithSpace } from 'diff'

/** 기준 글 (null 이면 색을 끈다) */
export const setGitBaseText = StateEffect.define<string | null>()

const baseField = StateField.define<string | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setGitBaseText)) return e.value
    return value
  },
})

const decoEffect = StateEffect.define<DecorationSet>()
const decoField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(decoEffect)) return e.value
    return tr.docChanged ? value.map(tr.changes) : value
  },
  provide: f => EditorView.decorations.from(f),
})

const addLine = Decoration.line({ class: 'paper-git-add' })
const modLine = Decoration.line({ class: 'paper-git-mod' })
const wordMark = Decoration.mark({ class: 'paper-git-word' })
const MAX_DELETED_SHOWN = 4
const MAX_LINES = 20000

class DeletedWidget extends WidgetType {
  constructor(readonly lines: string[]) {
    super()
  }

  eq(o: DeletedWidget) {
    return o.lines.join('\n') === this.lines.join('\n')
  }

  toDOM() {
    const el = document.createElement('div')
    el.className = 'paper-git-del'
    el.title = `지운 글 ${this.lines.length}줄`
    const shown = this.lines.slice(0, MAX_DELETED_SHOWN)
    for (const l of shown) {
      const d = document.createElement('div')
      d.textContent = l || ' '
      el.append(d)
    }
    if (this.lines.length > MAX_DELETED_SHOWN) {
      const more = document.createElement('div')
      more.className = 'paper-git-del-more'
      more.textContent = `… 지운 줄 ${this.lines.length - MAX_DELETED_SHOWN}개 더`
      el.append(more)
    }
    return el
  }

  ignoreEvent() {
    return true
  }
}

class InlineDeleted extends WidgetType {
  constructor(readonly text: string) {
    super()
  }

  eq(o: InlineDeleted) {
    return o.text === this.text
  }

  toDOM() {
    const el = document.createElement('span')
    el.className = 'paper-git-del-inline'
    el.textContent = this.text.length > 60 ? `${this.text.slice(0, 57)}…` : this.text
    el.title = this.text
    return el
  }

  ignoreEvent() {
    return true
  }
}

type Deco = { from: number; to: number; deco: Decoration; order: number }

/** 두 줄이 얼마나 비슷한지 (같은 단어 비율, 0~1) */
function similarity(a: string, b: string) {
  const wa = a.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []
  const wb = b.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []
  if (!wa.length || !wb.length) return a.trim() === b.trim() ? 1 : 0
  const count = new Map<string, number>()
  for (const w of wa) count.set(w, (count.get(w) || 0) + 1)
  let common = 0
  for (const w of wb) {
    const n = count.get(w) || 0
    if (n > 0) {
      common++
      count.set(w, n - 1)
    }
  }
  return (2 * common) / (wa.length + wb.length)
}

/** 기준 글과 지금 글의 차이 → 꾸밈.
 *  빈 줄은 비교에서 빼서(문단 사이 빈 줄이 엉뚱하게 짝지어지지 않게) 글이 있는 줄끼리 비교한다 */
export function buildChanges(doc: Text, baseText: string): DecorationSet {
  if (doc.lines > MAX_LINES) return Decoration.none
  const old = baseText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter(l => l.trim())
  if (old.length > MAX_LINES) return Decoration.none
  const nowLines: number[] = [] // 글이 있는 줄의 줄 번호
  const now: string[] = []
  for (let n = 1; n <= doc.lines; n++) {
    const t = doc.line(n).text
    if (t.trim()) {
      nowLines.push(n)
      now.push(t)
    }
  }
  const out: Deco[] = []
  const deleted = (lines: string[], k: number) => {
    // k 번째 글 줄 앞에 (끝이면 마지막 줄 뒤에)
    if (!lines.length) return
    if (k < nowLines.length) {
      const at = doc.line(nowLines[k]).from
      out.push({
        from: at,
        to: at,
        deco: Decoration.widget({ widget: new DeletedWidget(lines), side: -1, block: true }),
        order: -1,
      })
    } else {
      out.push({
        from: doc.length,
        to: doc.length,
        deco: Decoration.widget({ widget: new DeletedWidget(lines), side: 1, block: true }),
        order: 3,
      })
    }
  }
  const changed = (oldLine: string, k: number) => {
    const l = doc.line(nowLines[k])
    out.push({ from: l.from, to: l.from, deco: modLine, order: 0 })
    let pos = l.from
    for (const w of diffWordsWithSpace(oldLine, l.text)) {
      if (w.added) {
        if (w.value.trim()) out.push({ from: pos, to: pos + w.value.length, deco: wordMark, order: 2 })
        pos += w.value.length
      } else if (w.removed) {
        if (w.value.trim())
          out.push({
            from: pos,
            to: pos,
            deco: Decoration.widget({ widget: new InlineDeleted(w.value), side: -1 }),
            order: 1,
          })
      } else pos += w.value.length
    }
  }
  const added = (k: number) => {
    const l = doc.line(nowLines[k])
    out.push({ from: l.from, to: l.from, deco: addLine, order: 0 })
  }

  const parts = diffArrays(old, now)
  let k = 0 // 지금 글 줄 순번
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]
    if (!p.added && !p.removed) {
      k += p.count ?? p.value.length
      continue
    }
    if (p.removed) {
      const next = parts[i + 1]
      const removed = p.value
      if (next?.added) {
        // 지우고 넣음: 비슷한 줄끼리 짝지어(고친 줄) 단어 차이, 짝 없는 넣은 줄은 초록, 지운 줄은 빨강
        let r = 0
        for (let a = 0; a < next.value.length; a++) {
          let best = -1
          let bestScore = 0
          for (let x = r; x < removed.length; x++) {
            const sc = similarity(removed[x], next.value[a])
            if (sc > bestScore) {
              best = x
              bestScore = sc
            }
          }
          if (best >= 0 && bestScore >= 0.4) {
            deleted(removed.slice(r, best), k + a)
            r = best + 1
            changed(removed[best], k + a)
          } else added(k + a)
        }
        deleted(removed.slice(r), k + next.value.length)
        k += next.value.length
        i++
      } else {
        deleted(removed, k)
      }
      continue
    }
    for (let a = 0; a < p.value.length; a++) added(k + a)
    k += p.value.length
  }
  // 같은 자리의 줄 꾸밈·블록 위젯 순서는 CodeMirror 가 정렬한다
  return Decoration.set(
    out.map(d => d.deco.range(d.from, d.to)),
    true
  )
}

const recompute = ViewPlugin.fromClass(
  class {
    timer: number | null = null
    constructor(readonly view: EditorView) {
      this.schedule(0)
    }

    update(u: ViewUpdate) {
      const baseChanged = u.startState.field(baseField) !== u.state.field(baseField)
      if (baseChanged) this.schedule(0)
      else if (u.docChanged) this.schedule(400)
    }

    schedule(ms: number) {
      if (this.timer != null) window.clearTimeout(this.timer)
      this.timer = window.setTimeout(() => {
        this.timer = null
        const base = this.view.state.field(baseField)
        const set = base == null ? Decoration.none : buildChanges(this.view.state.doc, base)
        this.view.dispatch({ effects: decoEffect.of(set) })
      }, ms)
    }

    destroy() {
      if (this.timer != null) window.clearTimeout(this.timer)
    }
  }
)

const theme = EditorView.baseTheme({
  '.paper-git-add': {
    backgroundColor: 'rgba(34, 197, 94, .14)',
    boxShadow: 'inset 3px 0 0 #22c55e',
  },
  '.paper-git-mod': {
    backgroundColor: 'rgba(250, 204, 21, .13)',
    boxShadow: 'inset 3px 0 0 #eab308',
  },
  '.paper-git-word': {
    backgroundColor: 'rgba(34, 197, 94, .32)',
    borderRadius: '2px',
  },
  '.paper-git-del': {
    margin: '1px 0',
    padding: '1px 8px',
    backgroundColor: 'rgba(239, 68, 68, .10)',
    boxShadow: 'inset 3px 0 0 #ef4444',
    color: '#dc2626',
    textDecoration: 'line-through',
    fontSize: '.9em',
    opacity: '.85',
    whiteSpace: 'pre-wrap',
  },
  '.paper-git-del-more': { textDecoration: 'none', fontStyle: 'italic' },
  '.paper-git-del-inline': {
    color: '#dc2626',
    textDecoration: 'line-through',
    backgroundColor: 'rgba(239, 68, 68, .12)',
    borderRadius: '2px',
    margin: '0 1px',
  },
})

export const gitChanges: Extension = [baseField, decoField, recompute, theme]
