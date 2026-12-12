import { describe, expect, it } from 'vitest'
import { Text } from '@codemirror/state'
import { computeChanges, oldTextFor } from '../../../frontend/js/extensions/git-changes.ts'

const run = (base, now) => {
  const doc = Text.of(now.split('\n'))
  const c = computeChanges(doc, base)
  return { c, doc, painted: c.ranges.map(r => now.slice(r.from, r.to)), lines: [...c.lines].sort() }
}

describe('git-changes: 바뀐 문장에 배경, 줄 번호를 누르면 예전 글', function () {
  it('바뀐 단어가 든 문장 전체만 칠한다 (안 바뀐 문장은 그대로)', function () {
    const { painted, lines } = run(
      'First sentence stays. The signed distance is exact here. Last one stays too.',
      'First sentence stays. The signed distances are exact here. Last one stays too.'
    )
    expect(painted).toEqual(['The signed distances are exact here.'])
    expect(lines).toEqual([1])
  })

  it('지운 문장이 있던 자리: 그 앞 문장을 칠한다', function () {
    const { painted } = run('Alpha one is here. Removed sentence goes. Beta two.', 'Alpha one is here. Beta two.')
    expect(painted.length).toBe(1)
    expect(painted[0]).toBe('Alpha one is here.')
  })

  it('띄어쓰기·줄바꿈만 바뀐 것은 칠하지 않는다', function () {
    expect(run('a b\nc d.', 'a  b c\nd.').painted).toEqual([])
  })

  it('본문 문장이 아닌 줄(수식)은 줄로 칠한다', function () {
    const { painted } = run('Text here is fine.\n\n\\[\nx = 1\n\\]\n', 'Text here is fine.\n\n\\[\nx = 2\n\\]\n')
    expect(painted).toEqual(['x = 2'])
  })

  it('누른 줄의 문단 → 기준 커밋의 글과 지운 조각', function () {
    const base = 'Intro.\n\nThe global stage selects a route.\nSecond line here.\n\nEnd.'
    const now = 'Intro.\n\nThe global stage seeks a clearance-valid path.\nSecond line here.\n\nEnd.'
    const { c, doc } = run(base, now)
    const from = doc.line(3).from
    const to = doc.line(4).to
    const old = oldTextFor(c, base, from, to)
    expect(old.text).toBe('The global stage selects a route.\nSecond line here.')
    expect(old.removed.map(r => old.text.slice(r.from, r.to))).toEqual(['selects', 'route'])
  })
})
