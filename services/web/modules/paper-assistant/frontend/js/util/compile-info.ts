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
