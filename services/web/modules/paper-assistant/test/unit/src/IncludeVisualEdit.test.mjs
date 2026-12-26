import { describe, it, expect } from 'vitest'
import { tokenize, serialize, shownText } from '../../../frontend/js/util/include-visual-edit.ts'

// 화면에서 고친 결과를 흉내: 토큰 차례대로, 글은 바꿀 수 있고 덩어리는 번호로
const asShown = tokens => tokens.map((t, i) => (t.kind === 'text' ? { kind: 'text', value: shownText(t.src) } : { kind: 'atom', index: i }))

const SRC = 'Quadrotors can support missions~\\cite{a,b}. Fig.~\\ref{fig:x} shows\nthe $d = 2.5$ cm gap % 메모\nand \\textbf{bold} text.'

describe('Visual 에서 인클루드 문단 고치기', () => {
  it('명령·수식·주석·~ 는 덩어리, 나머지는 글', () => {
    const t = tokenize(SRC)
    expect(t.filter(x => x.kind === 'atom').map(x => x.src)).toEqual(['~', '\\cite{a,b}', '~', '\\ref{fig:x}', '$d = 2.5$', '% 메모\n', '\\textbf{bold}'])
    expect(t.map(x => x.src).join('')).toBe(SRC)
  })
  it('아무것도 안 고치면 원문 그대로 (줄바꿈 포함)', () => {
    const t = tokenize(SRC)
    expect(serialize(t, asShown(t))).toBe(SRC)
  })
  it('글을 고치면 그 부분만 바뀌고 덩어리는 그대로', () => {
    const t = tokenize(SRC)
    const e = asShown(t)
    e[0] = { kind: 'text', value: 'Quadrotors can help missions' }
    expect(serialize(t, e)).toBe(SRC.replace('support', 'help'))
  })
  it('특수 문자는 이스케이프, 지운 덩어리는 빠진다', () => {
    const t = tokenize('Cost 5 units \\cite{a} end.')
    const e = asShown(t)
    e[0] = { kind: 'text', value: 'Cost 50% & more ' }
    expect(serialize(t, [e[0], e[2]])).toBe('Cost 50\\% \\& more  end.')
  })
  it('환경은 \\end 까지 한 덩어리', () => {
    const t = tokenize('see \\begin{equation}x=1\\end{equation} done')
    expect(t.map(x => x.kind)).toEqual(['text', 'atom', 'text'])
  })
})
