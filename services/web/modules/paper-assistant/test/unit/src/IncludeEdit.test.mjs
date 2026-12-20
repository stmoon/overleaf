import { describe, it, expect, vi } from 'vitest'

vi.mock('@overleaf/logger', () => ({ default: { warn() {} } }))
vi.mock('../../../../../app/src/Features/Authentication/SessionManager.mjs', () => ({ default: {} }))
vi.mock('../../../../../app/src/Features/DocumentUpdater/DocumentUpdaterHandler.mjs', () => ({ default: {} }))
vi.mock('../../../../../app/src/Features/Project/ProjectEntityHandler.mjs', () => ({ default: {} }))
vi.mock('../../../../../app/src/Features/Editor/EditorRealTimeController.mjs', () => ({ default: {} }))

const { locateOriginal } = await import('../../../app/src/IncludeEditController.mjs')

describe('Visual \\input 부분 그 자리 고치기: 원문 자리 찾기', () => {
  const cur = 'A para.\n\nB para here.\n\nC para.'
  it('그 자리 그대로면 그곳', () => {
    expect(locateOriginal(cur, 9, 'B para here.')).toBe(9)
  })
  it('앞쪽이 바뀌어 밀렸으면 한 곳뿐인 원문을 찾는다', () => {
    expect(locateOriginal('XX' + cur, 9, 'B para here.')).toBe(11)
  })
  it('원문이 바뀌었으면 -1', () => {
    expect(locateOriginal(cur, 9, 'B para there.')).toBe(-1)
  })
  it('같은 원문이 두 곳이고 자리가 틀리면 -1 (어느 쪽인지 모른다)', () => {
    expect(locateOriginal('Same.\n\nSame.', 3, 'Same.')).toBe(-1)
  })
})
