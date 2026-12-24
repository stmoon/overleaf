import { describe, it, expect, vi } from 'vitest'
vi.mock('../../../../../frontend/js/features/source-editor/components/table-generator/tabular', () => ({}))
vi.mock('../../../../../frontend/js/features/source-editor/components/table-generator/contexts/table-context', () => ({}))
const { paperVisualHooks } = await import('../../../../../frontend/js/features/source-editor/extensions/visual/paper-visual-hooks')
const { parseColumnSpecifications, expandColumnTypes } = await import('../../../../../frontend/js/features/source-editor/components/table-generator/utils')
const types = { Y: { args: 0, body: '>{\\raggedright\\arraybackslash}X' }, L: { args: 1, body: '>{\\raggedright\\arraybackslash}p{#1}' } }
describe('Visual 표: tabularx X 열과 사용자 정의 열 종류', () => {
  it('expand', () => {
    expect(expandColumnTypes('L{2.6cm}YY', types)).toBe('>{\\raggedright\\arraybackslash}p{2.6cm}>{\\raggedright\\arraybackslash}X>{\\raggedright\\arraybackslash}X')
  })
  it('parse with hook', () => {
    paperVisualHooks.columnTypes = () => types
    const cols = parseColumnSpecifications('L{2.6cm}YY')
    expect(cols.length).toBe(3)
    expect(cols.map(c => c.alignment)).toEqual(['left', 'left', 'left'])
    expect(parseColumnSpecifications('lXc').length).toBe(3)
    expect(parseColumnSpecifications('|l|p{3cm}|r|').length).toBe(3)
  })
})
