import { describe, expect, it } from 'vitest'
import { Text } from '@codemirror/state'
import { computeChanges, oldTextFor } from '../../../frontend/js/extensions/git-changes.ts'

const run = (base, now) => {
  const doc = Text.of(now.split('\n'))
  const c = computeChanges(doc, base)
  return {
    c,
    doc,
    painted: c.ranges.filter(r => r.kind !== 'del').map(r => now.slice(r.from, r.to)),
    kinds: c.ranges.map(r => r.kind),
    lines: [...c.lines].sort(),
  }
}

describe('git-changes: 바뀐 단어에 배경(넣은 글 녹색), 줄 번호를 누르면 예전 글', function () {
  it('고친 단어만 노란색으로 칠한다 (문장 전체가 아니라)', function () {
    const { painted, kinds, lines } = run(
      'First sentence stays. The signed distance is exact here. Last one stays too.',
      'First sentence stays. The signed distances are exact here. Last one stays too.'
    )
    expect(painted).toEqual(['distances are'])
    expect(kinds).toEqual(['mod'])
    expect(lines).toEqual([1])
  })

  it('새로 넣은 문장은 녹색(add)으로 그 문장만', function () {
    const { painted, kinds } = run(
      'Alpha one is here. Beta two.',
      'Alpha one is here. Beta two. When the clearance is small, contact happens.'
    )
    expect(painted).toEqual(['When the clearance is small, contact happens.'])
    expect(kinds).toEqual(['add'])
  })

  it('지운 문장이 있던 자리: 한 점(del)', function () {
    const { c, kinds } = run('Alpha one is here. Removed sentence goes. Beta two.', 'Alpha one is here. Beta two.')
    expect(kinds).toEqual(['del'])
    expect(c.ranges[0].from).toBe('Alpha one is here.'.length)
  })

  it('띄어쓰기·줄바꿈만 바뀐 것은 칠하지 않는다', function () {
    expect(run('a b\nc d.', 'a  b c\nd.').painted).toEqual([])
  })

  it('본문 문장이 아닌 줄(수식)은 줄로 칠한다', function () {
    const { painted } = run('Text here is fine.\n\n\\[\nx = 1\n\\]\n', 'Text here is fine.\n\n\\[\nx = 2\n\\]\n')
    expect(painted).toEqual(['2'])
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
