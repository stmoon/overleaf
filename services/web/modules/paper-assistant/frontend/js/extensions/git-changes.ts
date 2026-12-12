// 편집기에 Git 비교 기준(마지막 커밋 또는 고른 커밋)과 달라진 곳을 색으로 보인다 (Code·Visual 모두).
//  - 단어(와 문장부호) 단위로 비교하고, 띄어쓰기·줄바꿈 차이는 무시한다
//  - 넣은 단어: 초록 / 지운 단어: 그 자리에 빨간 취소선 / 바뀐 것이 있는 줄: 노란 띠 (줄 전체가 새 글이면 초록 띠)
// 기준 글은 comment-bridge 처럼 편집기 안에 붙는 git-changes-bridge.tsx 가 받아 넣는다.
import { Extension, Range, StateEffect, StateField, Text } from '@codemirror/state'
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate, WidgetType } from '@codemirror/view'
import { diffArrays, diffChars } from 'diff'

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
    el.textContent =
      this.text.length > 120
        ? `${this.text.slice(0, 100)}… (지운 단어 ${this.text.split(' ').length}개)`
        : this.text
    el.title = this.text
    return el
  }

  ignoreEvent() {
    return true
  }
}


export type Token = { text: string; from: number; to: number }

/** 글 → 단어·문장부호 조각 (공백·줄바꿈은 조각이 아니다: 비교에서 무시된다) */
export function tokenize(text: string, offset = 0): Token[] {
  const out: Token[] = []
  const re = /[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) out.push({ text: m[0], from: offset + m.index, to: offset + m.index + m[0].length })
  return out
}

type CharChange = { kind: 'add'; from: number; to: number } | { kind: 'del'; text: string; at: number }
const CHAR_DIFF_MAX = 2000

/** 바뀐 단어 묶음(지운 것 ↔ 넣은 것)을 글자 단위로 비교한다.
 *  둘이 많이 닮았을 때만(공통 글자 40% 이상) 바뀐 글자 조각을 돌려주고, 아니면 null (단어 단위로 표시) */
export function charDiff(
  baseText: string, oldTok: Token[], oi: number, nr: number,
  nowText: string, newTok: Token[], ni: number, na: number
): CharChange[] | null {
  if (!nr || !na) return null
  const oFrom = oldTok[oi].from
  const oStr = baseText.slice(oFrom, oldTok[oi + nr - 1].to)
  const nFrom = newTok[ni].from
  const nStr = nowText.slice(nFrom, newTok[ni + na - 1].to)
  if (oStr.length > CHAR_DIFF_MAX || nStr.length > CHAR_DIFF_MAX) return null
  const parts = diffChars(oStr, nStr)
  let common = 0
  for (const c of parts) if (!c.added && !c.removed) common += c.value.replace(/\s/g, '').length
  const longer = Math.max(oStr.replace(/\s/g, '').length, nStr.replace(/\s/g, '').length)
  if (!longer || common / longer < 0.4) return null
  const out: CharChange[] = []
  let pos = nFrom
  for (const c of parts) {
    if (c.added) {
      if (/\S/.test(c.value)) {
        // 앞뒤 공백은 빼고 표시
        const lead = c.value.length - c.value.trimStart().length
        const trail = c.value.length - c.value.trimEnd().length
        out.push({ kind: 'add', from: pos + lead, to: pos + c.value.length - trail })
      }
      pos += c.value.length
    } else if (c.removed) {
      if (/\S/.test(c.value)) out.push({ kind: 'del', text: c.value.replace(/\s+/g, ' ').trim(), at: pos })
    } else {
      pos += c.value.length
    }
  }
  return out
}

const MAX_TOKENS = 200000
const MAX_EDITS = 20000

/** 기준 글과 지금 글의 차이 → 꾸밈.
 *  단어(와 문장부호) 단위로 비교하고 띄어쓰기·줄바꿈 차이는 무시한다.
 *  넣은 단어는 초록, 지운 단어는 그 자리에 빨간 취소선, 바뀐 곳이 있는 줄은 노란 띠
 *  (줄 전체가 새로 넣은 것이면 초록 띠). */
export function buildChanges(doc: Text, baseText: string): DecorationSet {
  const nowText = doc.toString()
  const oldTok = tokenize(baseText)
  const newTok = tokenize(nowText)
  if (oldTok.length > MAX_TOKENS || newTok.length > MAX_TOKENS) return Decoration.none
  const parts = diffArrays(
    oldTok.map(t => t.text),
    newTok.map(t => t.text),
    { maxEditLength: MAX_EDITS } as any
  )
  if (!parts) return Decoration.none // 너무 많이 바뀜: 색을 생략
  const out: Range<Decoration>[] = []
  const touched = new Set<number>() // 바뀐 것이 있는 줄
  const addedChars = new Map<number, number>() // 줄마다 새로 넣은 글자 수
  let oi = 0
  let ni = 0
  const markAdded = (a: number, b: number) => {
    out.push(wordMark.range(a, b))
    for (let x = a; x < b; ) {
      const line = doc.lineAt(x)
      const end = Math.min(b, line.to)
      touched.add(line.number)
      addedChars.set(line.number, (addedChars.get(line.number) || 0) + nowText.slice(x, end).replace(/\s/g, '').length)
      x = end + 1
    }
  }
  const markDeleted = (text: string, at: number, after: boolean) => {
    out.push(Decoration.widget({ widget: new InlineDeleted(text), side: after ? 1 : -1 }).range(at))
    touched.add(doc.lineAt(at).number)
  }
  for (let k = 0; k < parts.length; k++) {
    const p = parts[k]
    const n = p.count ?? p.value.length
    const q = parts[k + 1]
    // 지운 단어 바로 뒤에 넣은 단어(또는 그 반대): 글자 단위로 다시 비교해 바뀐 글자만 표시한다
    if (q && ((p.removed && q.added) || (p.added && q.removed))) {
      const nr = p.removed ? n : (q.count ?? q.value.length)
      const na = p.added ? n : (q.count ?? q.value.length)
      const pair = charDiff(baseText, oldTok, oi, nr, nowText, newTok, ni, na)
      if (pair) {
        for (const c of pair) {
          if (c.kind === 'add') markAdded(c.from, c.to)
          else markDeleted(c.text, c.at, c.at > 0)
        }
        oi += nr
        ni += na
        k++
        continue
      }
    }
    if (p.added) {
      const a = newTok[ni].from
      const b = newTok[ni + n - 1].to
      out.push(wordMark.range(a, b))
      for (let x = ni; x < ni + n; x++) {
        const ln = doc.lineAt(newTok[x].from).number
        touched.add(ln)
        addedChars.set(ln, (addedChars.get(ln) || 0) + newTok[x].text.length)
      }
      ni += n
    } else if (p.removed) {
      const text = baseText.slice(oldTok[oi].from, oldTok[oi + n - 1].to).replace(/\s+/g, ' ')
      // 지운 글은 바로 앞 단어 뒤에 (맨 앞이면 다음 단어 앞에): 지운 자리 앞 문맥에 붙여 읽히게
      const after = ni > 0
      const at = after ? newTok[ni - 1].to : newTok.length ? newTok[0].from : 0
      out.push(Decoration.widget({ widget: new InlineDeleted(text), side: after ? 1 : -1 }).range(at))
      touched.add(doc.lineAt(at).number)
      oi += n
    } else {
      oi += n
      ni += n
    }
  }
  for (const ln of touched) {
    const line = doc.line(ln)
    const letters = line.text.replace(/\s/g, '').length
    const allNew = letters > 0 && (addedChars.get(ln) || 0) >= letters
    out.push((allNew ? addLine : modLine).range(line.from))
  }
  return Decoration.set(out, true)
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
  '.paper-git-del-inline': {
    color: '#dc2626',
    textDecoration: 'line-through',
    backgroundColor: 'rgba(239, 68, 68, .12)',
    borderRadius: '2px',
    margin: '0 1px',
  },
})

export const gitChanges: Extension = [baseField, decoField, recompute, theme]
