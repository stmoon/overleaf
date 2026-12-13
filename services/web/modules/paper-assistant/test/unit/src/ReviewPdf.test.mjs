import { describe, expect, it } from 'vitest'
import {
  anchorFor,
  changedSentences,
  diffTokens,
  outsideBlocks,
  tableCells,
  escapeNote,
  hlSource,
  injectReviewPreamble,
  markupDoc,
} from '../../../app/src/ReviewPdf.mjs'
import { paragraphsOf } from '../../../app/src/PaperOutline.mjs'

const BASE = String.raw`\documentclass{article}
\begin{document}
\section{Intro}
First paragraph is unchanged and stays plain. It has two sentences here.

Second paragraph has a word here. Another sentence stays the same.

\begin{equation}
a = b
\end{equation}
\end{document}
`

describe('diffTokens', () => {
  it('바꾼 조각과 지운 곳', () => {
    expect(diffTokens(['a', 'b', 'c'], ['a', 'x', 'c'])).toEqual({ added: [[1, 2]], removedAt: [2] })
    expect(diffTokens(['a', 'b', 'c'], ['a', 'c'])).toEqual({ added: [], removedAt: [1] })
    expect(diffTokens([], ['a'])).toEqual({ added: [[0, 1]], removedAt: [] })
  })

  it('큰 글은 한 번씩 나오는 단어를 기준점으로 나눠 비교한다', () => {
    const a = Array.from({ length: 6000 }, (_, i) => `w${i % 3000}x${Math.floor(i / 3000)}`)
    const b = [...a]
    b[2500] = 'changed'
    b.splice(4000, 0, 'inserted')
    expect(diffTokens(a, b)).toEqual({ added: [[2500, 2501], [4000, 4001]], removedAt: [2501] })
  })
})

describe('changedSentences', () => {
  it('끝에 붙인 새 문단 때문에 바로 앞 문장이 칠해지지 않는다', () => {
    const base = 'Fourth paragraph stays.\n\\end{document}\n'
    const now = 'Fourth paragraph stays.\n\nA brand new paragraph. With two sentences.\n\\end{document}\n'
    const r = changedSentences(now, base)
    expect(r.ranges.map(x => now.slice(x.from, x.to))).toEqual(['A brand new paragraph. With two sentences.'])
  })

  it('새 문단(여러 문장)은 그 문장들을 모두 칠한다', () => {
    const now = BASE.replace('\\end{document}', 'New first sentence here. And a second one too.\n\n\\end{document}')
    const r = changedSentences(now, BASE)
    expect(r.ranges.map(x => now.slice(x.from, x.to))).toEqual(['New first sentence here. And a second one too.'])
  })

  it('바뀐 단어가 든 문장만 칠한다', () => {
    const now = BASE.replace('has a word here', 'has a new word here')
    const r = changedSentences(now, BASE)
    expect(r.ranges.map(x => now.slice(x.from, x.to))).toEqual(['Second paragraph has a new word here.'])
    expect(r.outside).toEqual([])
  })

  it('띄어쓰기·줄바꿈만 바뀌면 칠하지 않는다', () => {
    const now = BASE.replace('It has two', 'It has\ntwo')
    expect(changedSentences(now, BASE).ranges).toEqual([])
  })

  it('본문 밖(수식) 수정은 줄로 따로 알린다', () => {
    const now = BASE.replace('a = b', 'a = c')
    const r = changedSentences(now, BASE)
    expect(r.ranges).toEqual([])
    expect(r.outside.map(x => now.slice(x.from, x.to))).toEqual(['a = c'])
  })

  it('지운 곳은 그 앞 문장을 칠한다', () => {
    const now = BASE.replace(' Another sentence stays the same.', '')
    const r = changedSentences(now, BASE)
    expect(r.ranges.map(x => now.slice(x.from, x.to))).toEqual(['Second paragraph has a word here.'])
  })
})

describe('본문 밖 수정', () => {
  it('주석만 바뀌면 바뀐 것이 아니다', () => {
    const base = 'Some text here is fine.\n% old note\n'
    const now = 'Some text here is fine.\n% new note words\n'
    expect(changedSentences(now, base)).toEqual({ ranges: [], outside: [] })
  })

  it('표 안 여러 줄 수정은 표 하나로 묶고 캡션을 보인다', () => {
    const text = 'Intro words go here.\n\\begin{table}\n\\caption{Results of runs.}\n\\begin{tabular}{ll}\na & 1 \\\\\nb & 2 \\\\\n\\end{tabular}\n\\end{table}\n'
    const a = text.indexOf('a & 1')
    const b = text.indexOf('b & 2')
    const blocks = outsideBlocks(text, [
      { from: a, to: a + 8 },
      { from: b, to: b + 8 },
    ])
    expect(blocks).toHaveLength(1)
    expect(blocks[0].kind).toBe('표 수정')
    expect(blocks[0].snippet).toBe('Results of runs.}')
  })
})

describe('hlSource', () => {
  it('글은 칠하고 \\cite·수식은 \\mbox 로 싼다', () => {
    expect(hlSource(String.raw`Terrain $H(x,y)$ is shown~\cite{a,b}.`)).toBe(
      String.raw`\paperChg{Terrain \mbox{$H(x,y)$} is shown\mbox{~\cite{a,b}}.}`
    )
  })

  it('각주·라벨은 칠하는 덩어리 밖으로, 각주 안 글은 따로 칠한다', () => {
    const out = hlSource(String.raw`We fly low.\footnote{See the text.} Then\label{x} we climb.`)
    expect(out).toBe(
      String.raw`\paperChg{We fly low.}\footnote{\paperChg{See the text.}} \paperChg{Then}\label{x} \paperChg{we climb.}`
    )
  })

  it('긴 \\emph 는 인자 안에서 칠하고 짧은 것은 상자로', () => {
    expect(hlSource(String.raw`An \emph{important long phrase} and \textbf{X}.`)).toBe(
      String.raw`\paperChg{An} \emph{\paperChg{important long phrase}} \paperChg{and \mbox{\textbf{X}}.}`
    )
  })

  it('줄 주석은 그대로 두고 칠하지 않는다', () => {
    expect(hlSource('Alpha beta % note here\ngamma.')).toBe('\\paperChg{Alpha beta} % note here\n\\paperChg{gamma.}')
  })

  it('조각 밖에서 닫히는 괄호도 균형을 지킨다', () => {
    const out = hlSource('end of group} and more words.')
    expect(out).toBe('\\paperChg{end of group}} \\paperChg{and more words.}')
  })

  it('악센트·기호 명령', () => {
    expect(hlSource(String.raw`T\r{u}mov\'a et al.\ said 5\% more.`)).toBe(
      String.raw`\paperChg{T\mbox{\r{u}}mov\mbox{\'a} et al. said 5\mbox{\%} more.}`
    )
  })
})

describe('코멘트 자리', () => {
  const TEXT = String.raw`\begin{document}
Plain sentence one here. Second sentence with $x+y$ math inside.

\begin{figure}
\caption{A caption with words in it.}
\end{figure}

Next paragraph after the figure is here.
\end{document}`
  const paras = paragraphsOf(TEXT)

  it('본문 안이면 코멘트 끝 자리', () => {
    const to = TEXT.indexOf(' here.') + 5
    expect(anchorFor(TEXT, paras, [], TEXT.indexOf('Plain'), to)).toBe(to)
  })

  it('인라인 수식 안이면 그 문장 끝으로', () => {
    const from = TEXT.indexOf('x+y')
    const at = anchorFor(TEXT, paras, [], from, from + 3)
    expect(TEXT.slice(at - 7, at)).toBe('inside.')
  })

  it('그림 캡션 안이면 다음 본문 문단 앞으로', () => {
    const from = TEXT.indexOf('caption with')
    const at = anchorFor(TEXT, paras, [], from, from + 7)
    expect(TEXT.slice(at, at + 14)).toBe('Next paragraph')
  })
})

describe('markupDoc', () => {
  it('바뀐 문장 칠하기 + 코멘트 + 본문 밖 수정 안내', () => {
    const now = BASE.replace('has a word here', 'has a new word here').replace('a = b', 'a = c')
    const from = now.indexOf('unchanged')
    const r = markupDoc(now, BASE, [
      {
        from,
        to: from + 'unchanged'.length,
        label: 'C1',
        quote: 'unchanged',
        messages: [{ author: '문성태', content: '근거 보강 50% & $x$' }],
      },
    ])
    expect(r.changed).toBe(1)
    expect(r.comments).toBe(1)
    expect(r.outside).toBe(1)
    expect(r.text).toContain(String.raw`\paperChg{Second paragraph has a new word here.}`)
    expect(r.text).toContain(String.raw`\paperCmtHl{unchanged}\paperCmt{C1}{\paperQuote{unchanged}\paperWho{문성태} 근거 보강 50\% \& \$x\$}`)
    expect(r.text).toContain('\\paperNote{')
    // 괄호 균형
    const bal = s => [...s.replace(/\\[{}]/g, '')].reduce((d, ch) => d + (ch === '{') - (ch === '}'), 0)
    expect(bal(r.text)).toBe(bal(now))
  })

  it('기준이 빈 글(새 파일)이면 모든 문장을 칠한다', () => {
    const r = markupDoc(BASE, '', [])
    expect(r.changed).toBeGreaterThan(0)
    expect(r.text).toContain('\\paperChg{First paragraph is unchanged and stays plain. It has two sentences here.}')
  })
})

describe('서문', () => {
  it('\\begin{document} 앞에 넣고, 주석 줄의 것은 무시', () => {
    const tex = '\\documentclass{article}\n% \\begin{document} in comment\n\\begin{document}\nHi.\n\\end{document}'
    const out = injectReviewPreamble(tex, { header: '기준 abc' })
    expect(out.indexOf('paper-review')).toBeGreaterThan(out.indexOf('in comment'))
    expect(out.indexOf('paper-review')).toBeLessThan(out.indexOf('\\begin{document}\nHi'))
    expect(out).toContain('\\hl{#1}')
    expect(injectReviewPreamble(tex, { header: 'x', simple: true })).not.toContain('soul')
  })

  it('escapeNote', () => {
    expect(escapeNote('a\\b {c} ~ ^ 😀\n줄')).toBe('a\\textbackslash{}b \\{c\\} \\textasciitilde{} \\textasciicircum{} \\newline 줄')
  })
})


describe('표·캡션·제목도 칠한다', () => {
  const TBASE = String.raw`\begin{document}
\section{Old Title}
Some prose sentence stays here.

\begin{table}
\caption{Results of the runs. Second caption sentence.}
\begin{tabular*}{\textwidth}{@{\extracolsep{\fill}}lrr@{}}
\toprule
Method & Time & Cost \\
\midrule
FM & \textbf{100.0} & 2{,}120.4 \\
\multicolumn{2}{c}{Total runs} & 48 \\
\bottomrule
\end{tabular*}
\end{table}

\paperfigure{a.pdf}{Information flow in the framework. Solid arrows show data.}{fig:x}
\begin{equation}
a = b
\end{equation}
\end{document}
`

  it('표 칸 나누기 (선 명령은 빼고)', () => {
    const cells = tableCells(TBASE).map(c => TBASE.slice(c.from, c.to))
    expect(cells).toEqual(['Method', 'Time', 'Cost', 'FM', '\\textbf{100.0}', '2{,}120.4', '\\multicolumn{2}{c}{Total runs}', '48'])
  })

  it('바뀐 칸·캡션 문장·제목·명령 인자 문장만 칠하고, 수식만 안내로 남긴다', () => {
    const now = TBASE.replace('Old Title', 'New Title')
      .replace('Second caption sentence.', 'Second caption sentence, revised.')
      .replace('2{,}120.4', '2{,}130.4')
      .replace('Total runs', 'All runs')
      .replace('Solid arrows show data.', 'Solid arrows show the data.')
      .replace('a = b', 'a = c')
    const r = markupDoc(now, TBASE, [])
    expect(r.text).toContain('\\section{\\texorpdfstring{\\paperChgBox{New Title}}{New Title}}')
    expect(r.text).toContain('\\caption{Results of the runs. \\paperChg{Second caption sentence, revised.}}')
    expect(r.text).toContain('FM & \\textbf{100.0} & \\paperChg{2\\mbox{{,}}130.4} \\\\')
    expect(r.text).toContain('\\multicolumn{2}{c}{\\paperChg{All runs}} & 48')
    expect(r.text).toContain('{Information flow in the framework. \\paperChg{Solid arrows show the data.}}{fig:x}')
    expect(r.outside).toBe(1)
    expect(r.text).toContain('\\paperNote{수식 수정}')
  })

  it('지운 표 칸은 그 줄의 다음 칸을 칠하고, \\label 만 바뀐 것은 무시한다', () => {
    const base = TBASE.replace('FM & \\textbf{100.0}', 'FM & 7 & \\textbf{100.0}').replace('\\section{Old Title}', '\\section{Old Title}\\label{sec:a}')
    const now = TBASE.replace('\\section{Old Title}', '\\section{Old Title}\\label{sec:b}')
    const r = markupDoc(now, base, [])
    expect(r.text).toContain('FM & \\paperChg{\\mbox{\\textbf{100.0}}}')
    expect(r.text).toContain('\\section{Old Title}\\label{sec:b}')
    expect(r.outside).toBe(0)
  })
})
