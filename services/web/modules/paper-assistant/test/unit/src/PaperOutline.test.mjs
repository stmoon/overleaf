import { describe, expect, it } from 'vitest'
import {
  buildOutline,
  normalizeSectionRef,
  paragraphsInSection,
  paragraphsOf,
} from '../../../app/src/PaperOutline.mjs'
// 편집기의 문단 나누기 (P 번호의 기준)
import { paragraphsOf as editorParagraphsOf } from '../../../frontend/js/util/prep-text.ts'

const LATEX = String.raw`\documentclass{article}
\usepackage{amsmath}
\title{A Test Paper}
\begin{document}
\maketitle
\begin{abstract}
We study terrain-following planning for fixed-wing vehicles. The method is fast.
\end{abstract}
\section{Introduction}\label{sec:intro}
Low-altitude flight is constrained by terrain, e.g. ridges and towers. Fig.~\ref{fig:1} shows an example.
This is the second line of the first paragraph.

% a comment that should be ignored entirely
The second paragraph cites prior work~\cite{a,b}. It uses $x = y. z$ inline math.

\begin{figure}[t]
\centering
\includegraphics{a.pdf}
\caption{This caption text is not a paragraph at all.}
\end{figure}

\subsection{Problem}
\begin{itemize}
\item First item explains the main assumption of the setup.
\item Second item explains the other assumption clearly.
\end{itemize}
We define the problem formally in this paragraph. See Table I. Then we continue.

\section*{Acknowledgment}
We thank the reviewers for their helpful comments on the draft.
\section{Method}
The method has three stages and each stage is described below.
\appendix
\section{Proofs}
The proof follows from the triangle inequality and simple algebra.
\end{document}
`

describe('PaperOutline', function () {
  it('편집기와 똑같이 문단을 나눈다 (P 번호가 맞는다)', function () {
    const docs = [
      LATEX,
      '---\ntitle: X\n---\n\n# Intro\n\nMarkdown papers have paragraphs too. They are split by blank lines.\n\n```\ncode block is skipped here\n```\n\nAnother paragraph with enough words here.\n',
      'Sub file without document environment has prose. It is numbered from one.\n\n\\section{Sub}\nAnother paragraph of the included file here.\n',
    ]
    for (const doc of docs) {
      expect(paragraphsOf(doc)).toEqual(editorParagraphsOf(doc))
    }
  })

  it('절 번호·파일 안 P 번호·절 안 번호·줄 범위', function () {
    const o = buildOutline({ '/main.tex': LATEX }, '/main.tex')
    expect(o.sections.map(s => [s.number, s.title])).toEqual([
      ['1', 'Introduction'],
      ['1.1', 'Problem'],
      [null, 'Acknowledgment'],
      ['2', 'Method'],
      ['A', 'Proofs'],
    ])
    const rows = o.paragraphs.map(p => [p.p, p.section, p.local, p.startLine, p.endLine])
    expect(rows).toEqual([
      [1, null, 1, 7, 7], // 초록 (절 앞)
      [2, '1', 1, 10, 11],
      [3, '1', 2, 14, 14],
      [4, '1.1', 1, 24, 24],
      [5, '1.1', 2, 25, 25],
      [6, '1.1', 3, 27, 27],
      [7, null, 1, 30, 30],
      [8, '2', 1, 32, 32],
      [9, 'A', 1, 35, 35],
    ])
    // 1절 안 문단: 하위 1.1 까지
    const sec1 = o.sections.findIndex(s => s.number === '1')
    expect(paragraphsInSection(o, sec1).map(p => p.p)).toEqual([2, 3, 4, 5, 6])
  })

  it('\\input 파일은 그 자리에서 이어 번호를 매기고, P 도 논문 전체에서 이어 센다 (파일 안 순서는 fileP)', function () {
    const docs = {
      '/main.tex': String.raw`\documentclass{article}
\begin{document}
\section{Intro}
The introduction paragraph has several words in it.
\input{sections/method}
\section{Results}
Results are summarized in this final paragraph here.
\end{document}`,
      '/sections/method.tex': String.raw`\section{Method}
The method file has its own first paragraph here.

\subsection{Details}
Details are given in the second paragraph of this file.
`,
    }
    const o = buildOutline(docs, '/main.tex')
    expect(o.files).toEqual(['/main.tex', '/sections/method.tex'])
    expect(o.sections.map(s => `${s.number} ${s.title} ${s.file}`)).toEqual([
      '1 Intro /main.tex',
      '2 Method /sections/method.tex',
      '2.1 Details /sections/method.tex',
      '3 Results /main.tex',
    ])
    expect(o.paragraphs.map(p => `${p.file}#P${p.p}(${p.fileP}) §${p.section}`)).toEqual([
      '/main.tex#P1(1) §1',
      '/sections/method.tex#P2(1) §2',
      '/sections/method.tex#P3(2) §2.1',
      '/main.tex#P4(2) §3',
    ])
  })

  it('절 이름 정리', function () {
    expect(normalizeSectionRef('3.2절')).toBe('3.2')
    expect(normalizeSectionRef('Section 4.1')).toBe('4.1')
    expect(normalizeSectionRef(' A ')).toBe('A')
  })
})

describe('한글 원고 문단', () => {
  it('영어 단어가 적은 한글 문단도 문단으로 센다', async () => {
    const { paragraphsOf, wordsOf } = await import('../../../app/src/PaperOutline.mjs')
    const doc = [
      'PX4 폴더는 작업 폴더(세션 안의 \\path{/work}) 안에 둔다. 세션 터미널에서 빌드한다.',
      '',
      '무엇을 실행할지는 \\path{project.toml}에 적는다.',
    ].join('\n')
    expect(paragraphsOf(doc)).toHaveLength(2)
    expect(wordsOf('무엇을 실행할지는 적는다')).toEqual(['무엇을', '실행할지는', '적는다'])
  })
})
