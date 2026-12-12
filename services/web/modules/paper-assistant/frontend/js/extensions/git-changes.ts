// 편집기에 Git 비교 기준(마지막 커밋 또는 Git 패널에서 고른 커밋)과 달라진 곳을 보인다 (Code·Visual 모두).
//  - 바뀐 것이 있는 문장(본문 밖은 줄)에 배경색만 칠한다. 지운 글을 끼워 보이지 않는다
//  - 줄 번호를 누르고 있는 동안 그 문단(빈 줄로 나뉜 덩어리)의 예전 글을 보이고, 떼면 지금 글로 돌아온다
//  - 비교 기준은 기준 커밋. 커밋하면 기준이 새 커밋이 되어 색이 사라진다 (git-base.ts)
//  - 띄어쓰기·줄바꿈 차이는 무시한다 (단어·문장부호 단위로 비교)
// 기준 글은 편집기 안에 붙는 git-changes-bridge.tsx 가 받아 넣는다.
import { Extension, Range, StateEffect, StateField, Text } from '@codemirror/state'
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate, WidgetType } from '@codemirror/view'
import { diffArrays } from 'diff'
import { paragraphsOf } from '../util/prep-text'

/** 기준 글 (null 이면 색을 끈다) */
export const setGitBaseText = StateEffect.define<string | null>()

const baseField = StateField.define<string | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setGitBaseText)) return e.value
    return value
  },
})

export type Token = { text: string; from: number; to: number }

/** 글 → 단어·문장부호 조각 (공백·줄바꿈은 조각이 아니다: 비교에서 무시된다) */
export function tokenize(text: string, offset = 0): Token[] {
  const out: Token[] = []
  const re = /[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) out.push({ text: m[0], from: offset + m.index, to: offset + m.index + m[0].length })
  return out
}

const MAX_TOKENS = 200000
const MAX_EDITS = 20000

/** 비교 결과: 지금 글에서 바뀐 범위(문장·줄), 바뀐 줄, 지금 조각 → 기준 조각 대응 */
export type GitChanges = {
  /** 배경을 칠할 범위 (지금 글 위치, 겹치지 않고 정렬됨) */
  ranges: { from: number; to: number }[]
  /** 바뀐 것이 있는 줄 번호 (1부터) */
  lines: Set<number>
  oldTok: Token[]
  newTok: Token[]
  /** oldAt[i] = 지금 조각 i 앞까지 지나온 기준 조각 수 (길이 newTok.length + 1) */
  oldAt: number[]
  /** 지운(또는 바뀐) 기준 조각 */
  removed: Set<number>
}

/** 기준 글과 지금 글을 비교한다. 너무 크거나 너무 많이 바뀌면 null */
export function computeChanges(doc: Text, baseText: string): GitChanges | null {
  const nowText = doc.toString()
  const oldTok = tokenize(baseText)
  const newTok = tokenize(nowText)
  if (oldTok.length > MAX_TOKENS || newTok.length > MAX_TOKENS) return null
  const parts = diffArrays(
    oldTok.map(t => t.text),
    newTok.map(t => t.text),
    { maxEditLength: MAX_EDITS } as any
  )
  if (!parts) return null
  const oldAt: number[] = []
  const removed = new Set<number>()
  // 바뀐 자리 (지금 글 위치): 넣은 조각은 [from, to], 지운 곳은 그 자리 한 점
  const spots: { from: number; to: number }[] = []
  let oi = 0
  let ni = 0
  for (const p of parts) {
    const n = p.count ?? p.value.length
    if (p.added) {
      for (let k = 0; k < n; k++) oldAt[ni + k] = oi
      spots.push({ from: newTok[ni].from, to: newTok[ni + n - 1].to })
      ni += n
    } else if (p.removed) {
      for (let k = 0; k < n; k++) removed.add(oi + k)
      // 지운 곳: 앞 조각 끝 (맨 앞이면 다음 조각 앞)
      const at = ni > 0 ? newTok[ni - 1].to : newTok.length ? newTok[0].from : 0
      spots.push({ from: at, to: at })
      oi += n
    } else {
      for (let k = 0; k < n; k++) oldAt[ni + k] = oi + k
      oi += n
      ni += n
    }
  }
  oldAt[newTok.length] = oldTok.length

  // 바뀐 자리 → 그 자리를 품은 문장 (본문 문장이 아니면 그 줄)
  const sentences = paragraphsOf(nowText).flatMap(p => p.sentences.map(s => ({ from: s.from, to: s.to })))
  const raw: { from: number; to: number }[] = []
  const lines = new Set<number>()
  let si = 0
  spots.sort((a, b) => a.from - b.from)
  for (const s of spots) {
    while (si < sentences.length && sentences[si].to < s.from) si++
    const hit = sentences.slice(si).find(x => x.from <= s.to && s.from <= x.to)
    let from: number
    let to: number
    if (hit) {
      from = hit.from
      to = hit.to
      // 문장 밖으로 걸친 넣은 글도 함께
      from = Math.min(from, s.from)
      to = Math.max(to, s.to)
    } else {
      from = doc.lineAt(s.from).from
      to = doc.lineAt(s.to).to
    }
    raw.push({ from, to })
    for (let l = doc.lineAt(from).number, e = doc.lineAt(to).number; l <= e; l++) lines.add(l)
  }
  raw.sort((a, b) => a.from - b.from)
  const ranges: { from: number; to: number }[] = []
  for (const r of raw) {
    const last = ranges[ranges.length - 1]
    if (last && r.from <= last.to) last.to = Math.max(last.to, r.to)
    else ranges.push({ ...r })
  }
  return { ranges, lines, oldTok, newTok, oldAt, removed }
}

/** 지금 글의 [from, to] 덩어리에 해당하는 기준 글 (줄 단위로 넓힘) + 그 안에서 지운 조각 위치 */
export function oldTextFor(changes: GitChanges, baseText: string, from: number, to: number) {
  const { newTok, oldTok, oldAt, removed } = changes
  let a = newTok.findIndex(t => t.from >= from)
  if (a < 0) a = newTok.length
  let b = a
  while (b < newTok.length && newTok[b].to <= to) b++
  // 덩어리 앞 조각 바로 다음 ~ 덩어리 뒤 조각 바로 앞 (그 사이에 지운 조각도 들어온다)
  const oStart = a > 0 ? oldAt[a - 1] + 1 : 0
  const oEnd = b < newTok.length ? oldAt[b] : oldTok.length
  if (oEnd <= oStart) return { text: '', removed: [] as { from: number; to: number }[] }
  const lineStart = baseText.lastIndexOf('\n', oldTok[oStart].from - 1) + 1
  let lineEnd = baseText.indexOf('\n', oldTok[oEnd - 1].to)
  if (lineEnd < 0) lineEnd = baseText.length
  const text = baseText.slice(lineStart, lineEnd)
  const marks: { from: number; to: number }[] = []
  for (let i = oStart; i < oEnd; i++) {
    if (removed.has(i)) marks.push({ from: oldTok[i].from - lineStart, to: oldTok[i].to - lineStart })
  }
  return { text, removed: marks }
}

// ---- 꾸밈 ----

const changedMark = Decoration.mark({ class: 'paper-git-changed' })
const changedLine = Decoration.line({ class: 'paper-git-line' })

export function buildChanges(doc: Text, changes: GitChanges | null): DecorationSet {
  if (!changes) return Decoration.none
  const out: Range<Decoration>[] = []
  for (const r of changes.ranges) {
    if (r.to > r.from) out.push(changedMark.range(r.from, r.to))
  }
  for (const ln of changes.lines) out.push(changedLine.range(doc.line(ln).from))
  return Decoration.set(out, true)
}

type ChangeState = { deco: DecorationSet; changes: GitChanges | null }
const changesEffect = StateEffect.define<GitChanges | null>()
const changesField = StateField.define<ChangeState>({
  create: () => ({ deco: Decoration.none, changes: null }),
  update(value, tr) {
    for (const e of tr.effects) if (e.is(changesEffect)) return { deco: buildChanges(tr.state.doc, e.value), changes: e.value }
    // 글이 바뀌면 다시 계산될 때까지 색만 따라 옮기고 대응표는 버린다 (예전 글 보기는 다시 계산 뒤에)
    return tr.docChanged ? { deco: value.deco.map(tr.changes), changes: null } : value
  },
  provide: f => EditorView.decorations.from(f, v => v.deco),
})

// ---- 줄 번호를 누르고 있는 동안 예전 글 ----

class OldTextWidget extends WidgetType {
  constructor(
    readonly text: string,
    readonly removed: { from: number; to: number }[]
  ) {
    super()
  }

  eq(o: OldTextWidget) {
    return o.text === this.text
  }

  toDOM() {
    const el = document.createElement('div')
    el.className = 'paper-git-old'
    const label = document.createElement('div')
    label.className = 'paper-git-old-label'
    label.textContent = '기준 커밋의 글 (줄 번호를 떼면 지금 글)'
    el.append(label)
    const body = document.createElement('div')
    body.className = 'paper-git-old-body'
    let at = 0
    for (const r of this.removed) {
      if (r.from < at) continue
      body.append(this.text.slice(at, r.from))
      const s = document.createElement('span')
      s.className = 'paper-git-old-removed'
      s.textContent = this.text.slice(r.from, r.to)
      body.append(s)
      at = r.to
    }
    body.append(this.text.slice(at))
    if (!this.text) body.textContent = '(기준 커밋에는 없던 글입니다)'
    el.append(body)
    return el
  }

  ignoreEvent() {
    return true
  }
}

const showOldEffect = StateEffect.define<{ from: number; to: number; text: string; removed: { from: number; to: number }[] } | null>()
const oldField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(showOldEffect)) {
        if (!e.value) return Decoration.none
        const { from, to, text, removed } = e.value
        return Decoration.set([
          Decoration.replace({ block: true, widget: new OldTextWidget(text, removed) }).range(from, to),
        ])
      }
    }
    return tr.docChanged ? Decoration.none : value
  },
  provide: f => EditorView.decorations.from(f),
})

/** 줄 번호 ln 이 든 덩어리 (앞뒤 빈 줄까지) */
function blockAround(doc: Text, ln: number) {
  let a = ln
  let b = ln
  while (a > 1 && doc.line(a - 1).text.trim() !== '') a--
  while (b < doc.lines && doc.line(b + 1).text.trim() !== '') b++
  return { from: doc.line(a).from, to: doc.line(b).to }
}

const holdOld = ViewPlugin.fromClass(
  class {
    holding = false
    constructor(readonly view: EditorView) {
      view.dom.addEventListener('mousedown', this.down, true)
      window.addEventListener('mouseup', this.up, true)
      window.addEventListener('blur', this.up)
    }

    down = (e: MouseEvent) => {
      if (e.button !== 0) return
      const target = e.target as HTMLElement
      if (!target.closest?.('.cm-lineNumbers')) return
      const { view } = this
      const st = view.state.field(changesField)
      const base = view.state.field(baseField)
      if (!st.changes || base == null) return
      const block = view.lineBlockAtHeight(e.clientY - view.documentTop)
      const ln = view.state.doc.lineAt(block.from).number
      if (!st.changes.lines.has(ln)) return
      e.preventDefault()
      e.stopPropagation()
      const range = blockAround(view.state.doc, ln)
      const old = oldTextFor(st.changes, base, range.from, range.to)
      this.holding = true
      view.dispatch({ effects: showOldEffect.of({ ...range, ...old }) })
    }

    up = () => {
      if (!this.holding) return
      this.holding = false
      this.view.dispatch({ effects: showOldEffect.of(null) })
    }

    destroy() {
      this.view.dom.removeEventListener('mousedown', this.down, true)
      window.removeEventListener('mouseup', this.up, true)
      window.removeEventListener('blur', this.up)
    }
  }
)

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
        const changes = base == null ? null : computeChanges(this.view.state.doc, base)
        this.view.dispatch({ effects: changesEffect.of(changes) })
      }, ms)
    }

    destroy() {
      if (this.timer != null) window.clearTimeout(this.timer)
    }
  }
)

const theme = EditorView.baseTheme({
  '.paper-git-changed': {
    backgroundColor: 'rgba(250, 204, 21, .28)',
    borderRadius: '2px',
  },
  // 바뀐 줄: 줄 번호 쪽 가는 띠 (누르면 예전 글을 볼 수 있다는 표시)
  '.paper-git-line': {
    boxShadow: 'inset 3px 0 0 #eab308',
  },
  '.cm-lineNumbers .cm-gutterElement': {
    cursor: 'default',
  },
  '.paper-git-old': {
    backgroundColor: 'rgba(148, 163, 184, .16)',
    boxShadow: 'inset 3px 0 0 #64748b',
    padding: '2px 6px 4px',
    whiteSpace: 'pre-wrap',
  },
  '.paper-git-old-label': {
    font: '11px sans-serif',
    color: '#64748b',
    marginBottom: '2px',
  },
  '.paper-git-old-removed': {
    backgroundColor: 'rgba(239, 68, 68, .22)',
    borderRadius: '2px',
  },
})

export const gitChanges: Extension = [baseField, changesField, oldField, recompute, holdOld, theme]
