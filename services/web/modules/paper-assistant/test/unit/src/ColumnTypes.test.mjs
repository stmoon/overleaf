import { describe, it, expect, vi } from 'vitest'

vi.mock('../../../frontend/js/util/paper-numbering.ts', () => ({ manuscriptDocs: () => ({}), manuscriptVersion: () => 0 }))
const { collectColumnTypes } = await import('../../../frontend/js/util/column-types.ts')

const preamble = String.raw`\usepackage{tabularx}
\newcolumntype{Y}{>{\raggedright\arraybackslash}X}
\newcolumntype{L}[1]{>{\raggedright\arraybackslash}p{#1}}
% \newcolumntype{Z}{c}`

describe('Visual 표: \\newcolumntype 정의 모으기', () => {
  it('인자 없는 것과 있는 것, 주석은 뺀다', () => {
    const t = collectColumnTypes(preamble)
    expect(t.Y).toEqual({ args: 0, body: String.raw`>{\raggedright\arraybackslash}X` })
    expect(t.L).toEqual({ args: 1, body: String.raw`>{\raggedright\arraybackslash}p{#1}` })
    expect(t.Z).toBeUndefined()
  })
})
