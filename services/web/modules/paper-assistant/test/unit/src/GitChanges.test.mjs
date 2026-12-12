import { describe, expect, it } from 'vitest'
import { Text } from '@codemirror/state'
import { buildChanges } from '../../../frontend/js/extensions/git-changes.ts'

// 꾸밈 → [종류, 글] 목록
function marks(base, now) {
  const doc = Text.of(now.split('\n'))
  const set = buildChanges(doc, base)
  const out = []
  const it = set.iter()
  while (it.value) {
    const spec = it.value.spec
    if (spec.class === 'paper-git-word') out.push(['+', now.slice(it.from, it.to)])
    else if (spec.widget) out.push(['-', spec.widget.text])
    else if (spec.class) out.push([spec.class.replace('paper-git-', 'line:'), doc.lineAt(it.from).number])
    it.next()
  }
  return out
}

describe('git-changes 글자 단위 비교', function () {
  it('단어 안에서 바꾼 글자만 표시한다', function () {
    const r = marks('The signed distance is exact here.', 'The signed distances are exact here.')
    expect(r).toContainEqual(['+', 's'])
    expect(r).toContainEqual(['+', 'are'])
    expect(r).toContainEqual(['-', 'is'])
    // 단어 전체(distances)를 통째로 칠하지 않는다
    expect(r).not.toContainEqual(['+', 'distances'])
    expect(r).toContainEqual(['line:mod', 1])
  })

  it('철자 하나 고친 것', function () {
    const r = marks('without voxelisation.', 'without voxelization.')
    expect(r.filter(x => x[0] === '+')).toEqual([['+', 'z']])
    expect(r.filter(x => x[0] === '-')).toEqual([['-', 's']])
  })

  it('전혀 다른 문장으로 바꾼 것은 단어 단위 그대로', function () {
    const r = marks('Alpha beta gamma.', 'Completely unrelated words.')
    expect(r).toContainEqual(['+', 'Completely unrelated words'])
  })

  it('띄어쓰기·줄바꿈만 바뀐 것은 표시하지 않는다', function () {
    expect(marks('a b\nc d.', 'a  b c\nd.')).toEqual([])
  })

  it('새 줄 전체는 초록 띠', function () {
    const r = marks('One.\n', 'One.\nBrand new line here.')
    expect(r).toContainEqual(['line:add', 2])
  })
})
