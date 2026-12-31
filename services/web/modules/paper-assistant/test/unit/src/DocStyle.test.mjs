import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
vi.mock('@/features/mathjax/load-mathjax', () => ({ loadMathJax: async () => null }))
vi.mock('../../../frontend/js/util/math-macros', () => ({ ensureMathMacros: async () => {} }))
const { deriveStyle, formatCite } = await import('../../../frontend/js/util/doc-style.ts')
const { latexToHtml } = await import('../../../frontend/js/util/latex-html.ts')

const fixture = name => readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf8')
const main = fixture('ksas-main.tex')
const cls = fixture('ksas.cls')

describe('클래스 파일로 Visual 규칙 뽑기 (KSAS)', () => {
  const style = deriveStyle(main, { '/ksas.cls': cls })

  it('고딕 본문, 가운데 절 제목, 제목 크기 비율', () => {
    expect(style.sans).toBe(true)
    expect(style.sectionCenter).toBe(true)
    expect(style.sectionScale).toBeCloseTo(11 / 9, 2)
    expect(style.subsectionScale).toBeCloseTo(10 / 9, 2)
  })

  it('인용: 위첨자, (2~4) 처럼 묶는다', () => {
    expect(style.cite.sup).toBe(true)
    expect(formatCite(['1'], style.cite)).toBe('(1)')
    expect(formatCite(['3', '2'], style.cite)).toBe('(2,3)')
    expect(formatCite(['2', '3', '4'], style.cite)).toBe('(2~4)')
    expect(formatCite(['1', '2'], null)).toBe('[1], [2]')
  })

  it('제목부: \\maketitle 순서대로 값과 굵기·크기, 머리말', () => {
    const fields = style.title.filter(i => i.kind === 'field')
    expect(fields.map(f => f.name)).toEqual(['titleko', 'authorko', 'affiliation', 'titleen', 'authoren', 'keywords'])
    expect(fields[0]).toMatchObject({ value: '논문 한글제목', bold: true, center: true })
    expect(fields[0].size).toBeCloseTo(12 / 9, 2)
    expect(fields[5]).toMatchObject({ center: false, label: 'Key Words :' })
    expect(style.title.some(i => i.kind === 'rule')).toBe(true)
    expect(style.header).toEqual(['한국항공우주학회 2027 춘계학술대회 논문집', 'KSAS 2027 Spring Conference'])
  })

  it('사용자 명령: \\inst → 위첨자, \\guide → 빨간 글 ([guide] 가 없으면 사라짐)', () => {
    const ctx = { macros: style.macros }
    expect(latexToHtml('홍길동\\inst{1*}', ctx)).toBe('홍길동<sup>1*</sup>')
    expect(latexToHtml('\\guide{안내}', ctx)).toBe('<span style="color:red">안내</span>')
    const off = deriveStyle(main.replace('\\documentclass[guide]', '\\documentclass'), { '/ksas.cls': cls })
    expect(latexToHtml('\\guide{안내}', { macros: off.macros })).toBe('')
  })

  it('\\quad·\\textbackslash·\\par', () => {
    expect(latexToHtml('서\\quad 론')).toBe('서\u2003론')
    expect(latexToHtml('\\texttt{\\textbackslash cite\\{키\\}}')).toBe('<code>\\cite{키}</code>')
    expect(latexToHtml('가\\par\n나\\par')).toBe('가<br>\n나')
  })

  it('클래스 파일이 없으면 기본 모양', () => {
    const s = deriveStyle('\\documentclass{article}\n\\begin{document}\n\\end{document}', {})
    expect(s.title).toBeNull()
    expect(s.cite).toBeNull()
    expect(s.sans).toBe(false)
  })
})
