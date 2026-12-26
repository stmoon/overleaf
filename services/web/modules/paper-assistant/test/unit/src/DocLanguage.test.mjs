import { describe, it, expect } from 'vitest'
import { isKoreanText, isKoreanManuscript } from '../../../app/src/DocLanguage.mjs'

const en = String.raw`\documentclass{article}
% 메모: 서론 고치기 — 한글 주석은 세지 않는다
\begin{document}
\section{Introduction}
Unmanned aerial vehicles require robust odometry in GNSS-denied environments \cite{kim2020}.
We propose a lidar-based method and evaluate it on real flights. Prof. 문성태 supervised.
\end{document}`

const ko = String.raw`\documentclass{article}
\usepackage{kotex}
\begin{document}
\section{서론}
무인 항공기는 GNSS 신호가 닿지 않는 환경에서도 안정적인 위치 추정이 필요하다 \cite{kim2020}.
본 논문에서는 LiDAR 기반의 odometry 기법을 제안하고 실제 비행 데이터로 성능을 평가한다.
$x = \alpha y$ 와 같이 정의한다.
\end{document}`

describe('DocLanguage', () => {
  it('영문 원고(한글 주석·이름이 조금 있어도)는 한글이 아니다', () => {
    expect(isKoreanText(en)).toBe(false)
  })
  it('영어 용어가 섞인 한글 원고는 한글이다', () => {
    expect(isKoreanText(ko)).toBe(true)
  })
  it('reading.md(번역)와 .bib 는 세지 않는다', () => {
    const docs = {
      '/main.tex': { lines: en.split('\n') },
      '/reading.md': { lines: [ko.repeat(20)] },
      '/refs.bib': { lines: [ko.repeat(20)] },
    }
    expect(isKoreanManuscript(docs)).toBe(false)
    expect(isKoreanManuscript({ '/main.tex': { lines: ko.split('\n') } })).toBe(true)
  })
})
