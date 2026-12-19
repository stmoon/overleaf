// 편집기에 Git 비교 기준(마지막 커밋 또는 Git 패널에서 고른 커밋)과 달라진 곳을 보인다 (Code·Visual 모두).
//  - 바뀐 단어만 칠한다: 새로 넣은 글은 녹색, 고친 글은 노란색, 지운 곳은 빨간 세로선 (지운 글을 끼워 보이지는 않는다)
//  - 왼쪽 띠는 바뀐 글이 있는 화면 줄에만 (원고 한 줄이 문단 전체여도 그 문단 전체에 붙지 않는다)
//  - 줄 번호를 누르고 있는 동안 그 문단(빈 줄로 나뉜 덩어리)의 예전 글을 보이고, 떼면 지금 글로 돌아온다
//  - 비교 기준은 기준 커밋. 커밋하면 기준이 새 커밋이 되어 색이 사라진다 (git-base.ts)
//  - 띄어쓰기·줄바꿈 차이는 무시한다 (단어·문장부호 단위로 비교)
// 기준 글은 편집기 안에 붙는 git-changes-bridge.tsx 가 받아 넣는다.
import { EditorSelection, Extension, Range, StateEffect, StateField, Text } from '@codemirror/state'
import {
  Decoration,
  DecorationSet,
  EditorView,
  layer,
  RectangleMarker,
  ViewPlugin,
  ViewUpdate,
  WidgetType,
} from '@codemirror/view'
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

export type ChangeKind = 'add' | 'mod' | 'del'

/** 비교 결과: 지금 글에서 바뀐 범위(단어 단위), 바뀐 줄, 지금 조각 → 기준 조각 대응 */
export type GitChanges = {
  /** 칠할 범위 (지금 글 위치, 정렬됨). add: 새로 넣은 글, mod: 고친 글, del: 지운 자리(한 점) */
  ranges: { from: number; to: number; kind: ChangeKind }[]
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
  // 바뀐 자리 (지금 글 위치): 넣은 조각은 [from, to] (지운 것과 붙어 있으면 고친 것), 지운 곳만 있으면 그 자리 한 점
  const spots: { from: number; to: number; kind: ChangeKind }[] = []
  let oi = 0
  let ni = 0
  for (let k = 0; k < parts.length; k++) {
    const p = parts[k]
    const n = p.count ?? p.value.length
    const next = parts[k + 1]
    const prev = parts[k - 1]
    if (p.added) {
      for (let j = 0; j < n; j++) oldAt[ni + j] = oi
      const paired = !!(prev?.removed || next?.removed)
      spots.push({ from: newTok[ni].from, to: newTok[ni + n - 1].to, kind: paired ? 'mod' : 'add' })
      ni += n
    } else if (p.removed) {
      for (let j = 0; j < n; j++) removed.add(oi + j)
      // 바로 옆에 넣은 글이 있으면 그것이 "고친 글" 이 된다. 지우기만 했으면: 앞 조각 끝 (맨 앞이면 다음 조각 앞)
      if (!(prev?.added || next?.added)) {
        const at = ni > 0 ? newTok[ni - 1].to : newTok.length ? newTok[0].from : 0
        spots.push({ from: at, to: at, kind: 'del' })
      }
      oi += n
    } else {
      for (let j = 0; j < n; j++) oldAt[ni + j] = oi + j
      oi += n
      ni += n
    }
  }
  oldAt[newTok.length] = oldTok.length

  // 같은 종류가 공백만 사이에 두고 이어지면 하나로
  spots.sort((a, b) => a.from - b.from)
  const ranges: GitChanges['ranges'] = []
  for (const s of spots) {
    const last = ranges[ranges.length - 1]
    if (last && last.kind === s.kind && s.kind !== 'del' && !nowText.slice(last.to, s.from).trim()) {
      last.to = Math.max(last.to, s.to)
    } else ranges.push({ ...s })
  }
  const lines = new Set<number>()
  for (const r of ranges) {
    for (let l = doc.lineAt(r.from).number, e = doc.lineAt(r.to).number; l <= e; l++) lines.add(l)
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

const changedMark = Decoration.mark({ class: 'paper-git-changed', kind: 'mod' })
const addedMark = Decoration.mark({ class: 'paper-git-added', kind: 'add' })

class DeletedWidget extends WidgetType {
  eq() {
    return true
  }

  toDOM() {
    const el = document.createElement('span')
    el.className = 'paper-git-deleted'
    el.title = '여기서 글을 지웠습니다 (줄 번호를 누르고 있으면 예전 글)'
    return el
  }
}
const deletedMark = Decoration.widget({ widget: new DeletedWidget(), side: 1, kind: 'del' })

export function buildChanges(doc: Text, changes: GitChanges | null): DecorationSet {
  if (!changes) return Decoration.none
  const out: Range<Decoration>[] = []
  for (const r of changes.ranges) {
    if (r.kind === 'del') out.push(deletedMark.range(r.from))
    else if (r.to > r.from) out.push((r.kind === 'add' ? addedMark : changedMark).range(r.from, r.to))
  }
  return Decoration.set(out, true)
}

// ---- 왼쪽 띠: 바뀐 글이 있는 화면 줄에만 (원고 한 줄 = 문단 전체여도 그 문단 전체가 아니라) ----

const barLayer = layer({
  above: false,
  class: 'paper-git-bars',
  update: u => u.docChanged || u.viewportChanged || u.geometryChanged || u.transactions.some(t => t.effects.length > 0),
  markers(view) {
    const deco = view.state.field(changesField).deco
    const out: RectangleMarker[] = []
    const seen = new Set<string>()
    const { from: vf, to: vt } = view.viewport
    // 마커 좌표의 원점 (CodeMirror layer 와 같은 계산)
    const sr = view.scrollDOM.getBoundingClientRect()
    const baseLeft = sr.left - view.scrollDOM.scrollLeft * view.scaleX
    deco.between(vf, vt, (from, to, d) => {
      const kind = (d.spec as { kind?: ChangeKind }).kind
      if (!kind) return
      // 띠는 원고 줄의 왼쪽 끝(줄 앞 번호표 P·글보다 왼쪽)에 그린다
      let node: Node | null = view.domAtPos(view.lineBlockAt(from).from).node
      if (node && node.nodeType !== 1) node = node.parentNode
      const lineEl = (node as HTMLElement | null)?.closest?.('.cm-line') as HTMLElement | null
      if (!lineEl) return
      const lr = lineEl.getBoundingClientRect()
      const pad = parseFloat(getComputedStyle(lineEl).paddingLeft) || 0
      // 글 시작보다 6px 왼쪽 (줄 안쪽 여백이 좁으면 줄 밖 여백으로)
      const x = (lr.left + pad - 6 - baseLeft) / view.scaleX
      const rects = RectangleMarker.forRange(view, 'x', kind === 'del' ? EditorSelection.cursor(from) : EditorSelection.range(from, to))
      for (const r of rects) {
        const key = `${kind}:${Math.round(r.top)}`
        if (seen.has(key)) continue
        seen.add(key)
        out.push(new RectangleMarker(`paper-git-bar paper-git-bar-${kind}`, x, r.top, 3, r.height))
      }
    })
    return out
  },
})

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
  // 새로 넣은 글: 녹색
  '.paper-git-added': {
    backgroundColor: 'rgba(34, 197, 94, .25)',
    borderRadius: '2px',
  },
  // 지운 자리: 빨간 세로선
  '.paper-git-deleted': {
    display: 'inline-block',
    width: '2px',
    height: '1.1em',
    marginLeft: '1px',
    marginRight: '1px',
    verticalAlign: 'text-bottom',
    backgroundColor: '#ef4444',
  },
  // 왼쪽 띠: 바뀐 글이 있는 화면 줄만
  '.paper-git-bars .paper-git-bar': { position: 'absolute', borderRadius: '1px' },
  '.paper-git-bar-mod': { backgroundColor: '#eab308' },
  '.paper-git-bar-add': { backgroundColor: '#22c55e' },
  '.paper-git-bar-del': { backgroundColor: '#ef4444' },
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

export const gitChanges: Extension = [baseField, changesField, oldField, barLayer, recompute, holdOld, theme]
