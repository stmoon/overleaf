// 원고의 \newcolumntype{Y}{>{\raggedright\arraybackslash}X} / \newcolumntype{L}[1]{...p{#1}} 를 모은다.
// Visual 표 그리기(table-generator)가 사용자 정의 열 종류를 펼쳐 읽게 한다.
import { manuscriptDocs, manuscriptVersion } from './paper-numbering'

export type ColumnType = { args: number; body: string }

const stripComments = (s: string) => s.replace(/(^|[^\\])%.*$/gm, '$1')

/** 여는 { 위치 → 짝 } 위치 (없으면 -1) */
function closeBrace(s: string, open: number) {
  let depth = 0
  for (let i = open; i < s.length; i++) {
    const c = s[i]
    if (c === '\\') {
      i++
      continue
    }
    if (c === '{') depth++
    else if (c === '}' && --depth === 0) return i
  }
  return -1
}

export function collectColumnTypes(src: string): Record<string, ColumnType> {
  const out: Record<string, ColumnType> = {}
  const s = stripComments(src)
  const re = /\\newcolumntype\s*\{\s*(\S)\s*\}\s*(?:\[\s*(\d)\s*\])?\s*\{/g
  let m: RegExpExecArray | null
  while ((m = re.exec(s))) {
    const open = m.index + m[0].length - 1
    const close = closeBrace(s, open)
    if (close < 0) continue
    out[m[1]] = { args: m[2] ? Number(m[2]) : 0, body: s.slice(open + 1, close) }
    re.lastIndex = close + 1
  }
  return out
}

let cachedVersion = -1
let cached: Record<string, ColumnType> = {}

/** 원고 전체의 열 종류 정의 (원고를 새로 받을 때만 다시 만든다) */
export function manuscriptColumnTypes(): Record<string, ColumnType> {
  const v = manuscriptVersion()
  if (v === cachedVersion) return cached
  cachedVersion = v
  const docs = manuscriptDocs()
  cached = Object.assign({}, ...Object.keys(docs).sort().map(p => collectColumnTypes(docs[p])))
  return cached
}
