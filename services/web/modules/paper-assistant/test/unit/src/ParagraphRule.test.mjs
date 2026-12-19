import { describe, it, expect } from 'vitest'
import { paragraphsOf as clientParagraphs } from '../../../frontend/js/util/prep-text'
import { paragraphsOf as serverParagraphs } from '../../../app/src/PaperOutline.mjs'

// LaTeX 문단은 빈 줄로만 끝난다: 빈 줄 없이 이어진 수식·주석 줄은 문단을 끊지 않는다
const doc = String.raw`\section{Method}
For rod $i$, let $a_i$ be the recorded angle and its baseline. The signed residual gives processed bending
\begin{equation}
 b_i=\operatorname{sgn}(r_i)\pos{|r_i|-d}.
 \label{eq:deadband}
\end{equation}
where $[z]_+=\max(z,0)$ and $d$ is the subtractive deadband. The baseline tracks slow drift.
% a comment inside the paragraph
It is initialized from the first samples of the run.

A second paragraph starts after the blank line. It has two sentences here.
\[ x = y. \]

Third paragraph after a display and a blank line, with enough words.
`

describe('문단 규칙', () => {
  for (const [name, fn] of [['편집기', clientParagraphs], ['서버', serverParagraphs]]) {
    it(`${name}: 빈 줄 없이 이어진 수식·주석은 같은 문단`, () => {
      const ps = fn(doc)
      expect(ps).toHaveLength(3)
      expect(doc.slice(ps[0].from, ps[0].to)).toMatch(/^For rod[\s\S]*first samples of the run\.$/)
      // 문장은 수식 앞뒤로 나뉜다 (수식 안 글은 문장이 아니다)
      expect(ps[0].sentences.map(s => s.key).join(' | ')).not.toMatch(/sgn/)
      expect(ps[0].sentences.length).toBe(5)
      expect(doc.slice(ps[2].from, ps[2].from + 5)).toBe('Third')
    })
  }
  it('편집기와 서버가 같다', () => {
    expect(serverParagraphs(doc)).toEqual(clientParagraphs(doc))
  })
})
