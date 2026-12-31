// 논문 전체 문단 번호 (P1, P2, …): 루트 문서에서 \input·\include 를 따라 컴파일 순서대로 이어 센다.
//  - 서버 MCP(get_outline·read_paragraph)와 같은 함수(app/src/PaperOutline.mjs buildOutline)로 세므로 번호가 같다
//  - 원고 글은 /project/:id/paper/manuscript 로 받고, 편집기에 열린 파일만 지금 편집기 글로 바꿔 센다
//    (글을 고치면 다시 받지 않아도 번호가 곧바로 맞는다)
//  - 원고를 아직 못 받았으면 열린 파일 안에서만 1부터 센다
import { Text } from '@codemirror/state'
import { getJSON } from '@/infrastructure/fetch-json'
// 서버와 같은 문단 세기 (순수 JS, 의존성 없음. JSDoc 형식이 TS 와 달라 형은 아래에서 정한다)
import { buildOutline as buildOutlineJs } from '../../../app/src/PaperOutline.mjs'
import { editorBridge } from './editor-bridge'
import { paragraphsOf, SourceParagraph } from './prep-text'
import { matchSource, sourceParagraphs } from './source-index'

const buildOutline = buildOutlineJs as unknown as (
  docs: Record<string, string>,
  root: string | null
) => { paragraphs: { p: number; fileP: number; file: string; startLine: number }[] }

type Manuscript = {
  root: string | null
  docs: Record<string, string>
  docIds: Record<string, string>
  /** 클래스·스타일 파일 (경로 → 글) */
  styles?: Record<string, string>
}

/** 논문 문단 하나: n 은 논문 번호, local 은 파일 안 순서(0부터) */
export type PaperPara = { n: number; file: string; local: number; startLine: number }

type Numbering = {
  ms: Manuscript
  doc: Text | null
  path: string | null
  list: PaperPara[]
  byN: Map<number, PaperPara>
  byFile: Map<string, number[]>
}

let projectId: string | null = null
let ms: Manuscript | null = null
let openPath: string | null = null // "/sections/intro.tex"
let fetching = false
let again = false
let cache: Numbering | null = null
let opener: ((docId: string, line: number) => void) | null = null
let msVersion = 0
const listeners = new Set<() => void>()

/** 원고를 새로 받았거나 열린 파일이 바뀌었을 때 */
export function onNumbering(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

function notify() {
  listeners.forEach(fn => fn())
}

const withSlash = (p: string) => (p.startsWith('/') ? p : `/${p}`)
const baseName = (p: string) => p.slice(p.lastIndexOf('/') + 1)

export function setNumberingProject(id: string | null) {
  if (id === projectId) return
  projectId = id
  ms = null
  cache = null
  refreshNumbering()
}

/** 편집기에 열린 파일 (프로젝트 안 경로) */
export function setOpenPath(path: string | null) {
  const p = path ? withSlash(path) : null
  if (p === openPath) return
  openPath = p
  notify()
}

export function getOpenPath() {
  return openPath
}

/** 다른 파일의 문단으로 갈 때 그 파일을 여는 방법 (편집기 쪽에서 넣어 준다) */
export function setDocOpener(fn: ((docId: string, line: number) => void) | null) {
  opener = fn
}

/** 한 파일의 글을 바로 바꿔 넣는다 (Visual 에서 \input 부분을 고친 직후, 서버 글을 다시 받기 전에) */
export function patchManuscriptDoc(path: string, text: string) {
  if (!ms) return
  ms = { ...ms, docs: { ...ms.docs, [withSlash(path)]: text } }
  cache = null
  msVersion++
  notify()
}

/** 원고 글을 서버에서 다시 받는다 (컴파일·다른 파일 열기 뒤) */
export async function refreshNumbering() {
  if (!projectId) return
  if (fetching) {
    again = true
    return
  }
  fetching = true
  const id = projectId
  try {
    const r = await getJSON<Manuscript>(`/project/${id}/paper/manuscript`)
    // 글이 그대로면 다시 그리지 않는다 (Visual 에서 \input 부분을 고치는 중에 편집 칸이 날아가지 않게)
    if (id === projectId && JSON.stringify(r) !== JSON.stringify(ms)) {
      ms = r
      cache = null
      msVersion++
      notify()
    }
  } catch {
    // 못 받으면 열린 파일 안에서만 센다
  } finally {
    fetching = false
    if (again) {
      again = false
      refreshNumbering()
    }
  }
}

/** 지금 편집기 글이 열린 파일의 것일 때만 그 글 (파일을 바꾸는 사이에는 서버 글) */
function liveDoc(): Text | null {
  const view = editorBridge.getView()
  if (!view || !openPath || !ms || ms.docs[openPath] == null) return null
  const name = editorBridge.getDocName()
  if (name && name !== baseName(openPath)) return null
  return view.state.doc
}

function numbering(): Numbering | null {
  if (!ms) return null
  const doc = liveDoc()
  if (cache && cache.ms === ms && cache.doc === doc && cache.path === openPath) return cache
  const docs = doc && openPath ? { ...ms.docs, [openPath]: doc.toString() } : ms.docs
  const outline = buildOutline(docs, ms.root)
  const list: PaperPara[] = outline.paragraphs.map(p => ({
    n: p.p,
    file: p.file,
    local: p.fileP - 1,
    startLine: p.startLine,
  }))
  const byN = new Map(list.map(p => [p.n, p]))
  const byFile = new Map<string, number[]>()
  for (const p of list) {
    let arr = byFile.get(p.file)
    if (!arr) byFile.set(p.file, (arr = []))
    arr[p.local] = p.n
  }
  cache = { ms, doc, path: openPath, list, byN, byFile }
  return cache
}

/** 논문 번호를 셀 수 있는지 (원고를 받았는지) */
export function numberingReady() {
  return numbering() != null && openPath != null
}

/** 열린 파일의 i째(0부터) 문단 → 논문 번호 */
export function numberInOpenFile(i: number) {
  const c = numbering()
  const n = c && openPath ? c.byFile.get(openPath)?.[i] : undefined
  return n ?? i + 1
}

/** 논문 번호 → 문단 (못 세면 열린 파일의 n째로 본다) */
export function paperParagraph(n: number): PaperPara | null {
  const c = numbering()
  if (c && openPath) return c.byN.get(n) ?? null
  return openPath ? { n, file: openPath, local: n - 1, startLine: 0 } : null
}

export function isOpenFile(file: string) {
  return file === openPath
}

const fileParas = new Map<string, { text: string; paras: SourceParagraph[] }>()

function parasOfFile(file: string, text: string) {
  let hit = fileParas.get(file)
  if (!hit || hit.text !== text) fileParas.set(file, (hit = { text, paras: paragraphsOf(text) }))
  return hit.paras
}

/**
 * PDF 에서 누른 곳 앞뒤 글이 열린 파일이 아닌 다른 원고 파일의 문장이면: 그 파일과 문장 첫 줄.
 * score 는 matchSource 점수 (열린 파일의 일치와 견줄 때 쓴다)
 */
export function matchOtherFile(around: string): { file: string; line: number; score: number } | null {
  const c = numbering()
  if (!c) return null
  let best: { file: string; line: number; size: number; score: number } | null = null
  for (const file of c.byFile.keys()) {
    if (file === openPath) continue
    const text = c.ms.docs[file]
    if (!text) continue
    const m = matchSource(parasOfFile(file, text), around)
    if (!m) continue
    // 여러 파일에서 맞으면 점수가 높은 것, 같으면 짧은 문장(더 정확히 맞은 것)
    const size = m.sentence.to - m.sentence.from
    if (!best || m.score > best.score || (m.score === best.score && size < best.size)) {
      best = { file, line: text.slice(0, m.sentence.from).split('\n').length, size, score: m.score }
    }
  }
  return best && { file: best.file, line: best.line, score: best.score }
}

/** 원고를 새로 받을 때마다 바뀌는 번호 (Visual 의 \input 그림을 다시 그릴 때) */
export function manuscriptVersion() {
  return msVersion
}

/** 받아 둔 클래스·스타일 파일 (경로 → 글) */
export function manuscriptStyles(): Record<string, string> {
  return ms?.styles ?? {}
}

/** 루트 문서 경로 (못 받았으면 null) */
export function manuscriptRoot() {
  return ms?.root ?? null
}

/** 받아 둔 원고 파일 전부 (경로 → 글) */
export function manuscriptDocs(): Record<string, string> {
  return ms?.docs ?? {}
}

/** 받아 둔 원고 파일 글 (없으면 null) */
export function manuscriptText(path: string) {
  return ms?.docs[path] ?? null
}

/** \input{이름} → 프로젝트 안 경로 (서버 PaperOutline.resolveInput 과 같다) */
export function resolveInputPath(name: string, fromPath: string | null) {
  if (!ms) return null
  const clean = name.trim().replace(/^\.\//, '')
  const dir = fromPath ? fromPath.slice(0, fromPath.lastIndexOf('/') + 1) : '/'
  for (const base of [`/${clean}`, `${dir}${clean}`]) {
    for (const p of [base, `${base}.tex`]) if (ms.docs[p] != null) return p
  }
  return null
}

/** 그 파일의 i째(0부터) 문단 → 논문 번호 (못 세면 null) */
export function numberInFile(path: string, i: number) {
  return numbering()?.byFile.get(path)?.[i] ?? null
}

/** 그 파일을 그 줄에서 연다. 열었으면 true */
export function openFileAt(file: string, line: number) {
  if (!ms || !opener) return false
  const id = ms.docIds[file]
  if (!id) return false
  opener(id, line)
  return true
}

/** PDF 에 번호를 붙일 문단 전부: 논문 번호와 그 문단의 문장 (못 세면 열린 파일 것만) */
export function allParagraphs(doc: Text): { n: number; para: SourceParagraph }[] {
  const c = numbering()
  if (!c || !openPath) return sourceParagraphs(doc).map((para, i) => ({ n: i + 1, para }))
  const out: { n: number; para: SourceParagraph }[] = []
  for (const p of c.list) {
    let paras: SourceParagraph[]
    if (p.file === openPath && c.doc) {
      paras = sourceParagraphs(c.doc)
    } else {
      paras = parasOfFile(p.file, c.ms.docs[p.file] ?? '')
    }
    const para = paras[p.local]
    if (para) out.push({ n: p.n, para })
  }
  return out
}

/** 번호 세기의 지금 상태 (PDF 위 표시) */
export function numberingKey() {
  return numbering() ?? sourceParagraphsKey()
}
function sourceParagraphsKey() {
  return editorBridge.getView()?.state.doc ?? null
}

/** 다른 파일의 문단이면 그 파일을 그 줄에서 연다. 열었으면 true */
export function openParagraphFile(p: PaperPara) {
  if (isOpenFile(p.file) || !ms || !opener) return false
  const id = ms.docIds[p.file]
  if (!id) return false
  opener(id, p.startLine)
  return true
}
