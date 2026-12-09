// 마지막 컴파일 결과(PDF 주소, 빌드, SyncTeX 에 쓸 파일 경로)를 편집기 확장과 나눈다.
// React 쪽(reading-panel 의 useCompileBridge)이 채우고, Visual 편집기 장식(paper-visual.ts)이 읽는다.
export type CompileInfo = {
  projectId: string
  pdfUrl: string
  /** 컴파일 결과의 output.aux (인용 번호) */
  auxUrl?: string
  build: string
  editorId?: string
  clsiServerId?: string
  /** 편집기에 열린 문서의 SyncTeX 경로 (예: main.tex, sections/intro.tex) */
  file: string | null
}

let info: CompileInfo | null = null
const listeners = new Set<() => void>()

export function compileInfo() {
  return info
}

export function setCompileInfo(next: CompileInfo | null) {
  const same =
    info?.pdfUrl === next?.pdfUrl &&
    info?.file === next?.file &&
    info?.build === next?.build
  info = next
  if (!same) listeners.forEach(fn => fn())
}

export function onCompileInfo(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

// ---- 프로젝트의 파일(그림) 경로 목록: Visual 편집기가 그림 이름만 적힌 \includegraphics 를 찾을 때 쓴다 ----
let projectFiles: string[] = []

let filesVersion = 0

export function projectFilesVersion() {
  return filesVersion
}

export function setProjectFiles(paths: string[]) {
  if (paths.join('\n') === projectFiles.join('\n')) return
  projectFiles = paths
  filesVersion++
  listeners.forEach(fn => fn())
}

/** 파일 이름(확장자 없어도 됨)으로 프로젝트 안 경로를 찾는다 */
export function findProjectFile(name: string): string | null {
  const clean = name.replace(/^\.\//, '')
  const base = clean.split('/').pop()!
  const noExt = (p: string) => p.replace(/\.[A-Za-z0-9]+$/, '')
  return (
    projectFiles.find(p => p === clean) ||
    projectFiles.find(p => p.endsWith(`/${clean}`)) ||
    projectFiles.find(p => p.split('/').pop() === base) ||
    projectFiles.find(p => noExt(p.split('/').pop()!) === noExt(base)) ||
    null
  )
}
