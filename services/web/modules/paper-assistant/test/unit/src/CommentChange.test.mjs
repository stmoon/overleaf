import { describe, it, expect } from 'vitest'
import { extractChange, versionAt } from '../../../app/src/CommentChangeDiff.mjs'

describe('코멘트 뒤 변경', () => {
  it('코멘트 시각의 판', () => {
    const ups = [
      { fromV: 9, toV: 10, meta: { end_ts: 300 } },
      { fromV: 5, toV: 9, meta: { end_ts: 200 } },
      { fromV: 0, toV: 5, meta: { end_ts: 100 } },
    ]
    expect(versionAt(ups, 250)).toBe(9)
    expect(versionAt(ups, 350)).toBe(10)
    expect(versionAt(ups, 50)).toBe(0)
  })
  it('코멘트가 붙은 문장의 바뀐 부분만', () => {
    const meta = { users: ['u1'], end_ts: 500 }
    const diff = [
      { u: 'First sentence. We use ' },
      { d: 'nominal', meta },
      { i: 'prescribed', meta },
      { u: ' speed here. Last one.' },
    ]
    // 지금 글: "First sentence. We use prescribed speed here. Last one."
    const now = 'First sentence. We use prescribed speed here. Last one.'
    const p = now.indexOf('prescribed')
    const r = extractChange(diff, p, p + 'prescribed'.length)
    expect(r.changed).toBe(true)
    expect(r.segments).toEqual([
      { t: 'u', s: 'We use ' },
      { t: 'd', s: 'nominal' },
      { t: 'i', s: 'prescribed' },
      { t: 'u', s: ' speed here.' },
    ])
    expect(r.users).toEqual(['u1'])
    expect(r.lastChange).toBe(500)
  })
  it('안 바뀌었으면 changed=false', () => {
    const r = extractChange([{ u: 'Nothing changed here. Really.' }], 0, 7)
    expect(r.changed).toBe(false)
  })
})
