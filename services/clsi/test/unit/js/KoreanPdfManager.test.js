import { describe, expect, it } from 'vitest'
import { translateSource } from '../../../app/js/KoreanPdfManager.js'

const tr = pairs => new Map(pairs)
const run = (tex, pairs) => translateSource(tex, tr(pairs), { latex: true }).text

describe('KoreanPdfManager.translateSource', function () {
  it('제목·저자·소속·머리말 명령은 원문 그대로 둔다', function () {
    const tex = String.raw`\documentclass{x}
\begin{document}
\author{A}
\affil{Chungbuk National University, Cheongju, Republic of Korea} \corresp{\textit{Corresponding author: B.}}
\markboth{LIM AND MOON}{APTO TRAJECTORY PLANNING}
\maketitle
Terrain matters a lot.
\end{document}`
    const out = run(tex, [
      [String.raw`\affil{Chungbuk National University, Cheongju, Republic of Korea} \corresp{\textit{Corresponding author: B.}}`, '충북대학교. 교신저자: B.'],
      [String.raw`\markboth{LIM AND MOON}{APTO TRAJECTORY PLANNING}`, 'LIM AND MOON, 머리말'],
      ['Terrain matters a lot.', '지형이 중요하다.'],
    ])
    expect(out).toContain(String.raw`\affil{Chungbuk National University`)
    expect(out).toContain(String.raw`\markboth{LIM AND MOON}`)
    expect(out).toContain('지형이 중요하다.')
  })

  it('번역에 남은 원고 명령(\\hyperref)은 글자가 아니라 명령으로 살린다', function () {
    const tex = String.raw`\begin{document}
\hyperref[sec:protocol]{The Appendix} summarizes model parameters and 50% of settings.
\end{document}`
    const out = run(tex, [
      [String.raw`\hyperref[sec:protocol]{The Appendix} summarizes model parameters and 50% of settings.`,
        String.raw`모델 매개변수와 설정의 50%는 \hyperref[sec:protocol]{부록}에 있다.`],
    ])
    expect(out).toContain(String.raw`\hyperref[sec:protocol]{부록}에 있다.`)
    expect(out).toContain(String.raw`50\%`)
    expect(out).not.toContain('textbackslash')
  })

  it('원고에 없는 명령은 글자로 처리한다', function () {
    const out = run(String.raw`\begin{document}
Plain sentence here.
\end{document}`, [['Plain sentence here.', String.raw`평범한 \input{x} 문장.`]])
    expect(out).toContain(String.raw`\textbackslash{}input\{x\}`)
  })
})
