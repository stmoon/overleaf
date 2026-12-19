import { describe, it, expect, vi } from 'vitest'
vi.mock('../../../frontend/js/util/paper-numbering', () => ({
  manuscriptDocs: () => ({}),
  manuscriptVersion: () => 0,
}))
const { collectMathMacros } = await import('../../../frontend/js/util/math-macros')

describe('collectMathMacros', () => {
  it('converts DeclareMathOperator and keeps newcommand', () => {
    const src = String.raw`\documentclass{article}
\DeclareMathOperator{\clip}{clip}
\DeclareMathOperator*{\argmin}{arg\,min}
\newcommand{\pos}[1]{\left[#1\right]_+}
\newcommand\R{\mathbb{R}}
% \newcommand{\bad}{x}
\def\vect#1{\mathbf{#1}}
\DeclarePairedDelimiter{\abs}{\lvert}{\rvert}
\definecolor{x}{rgb}{0,0,0}`
    const out = collectMathMacros(src).split('\n')
    expect(out).toEqual([
      String.raw`\newcommand{\clip}{\operatorname{clip}}`,
      String.raw`\newcommand{\argmin}{\operatorname*{arg\,min}}`,
      String.raw`\newcommand{\pos}[1]{\left[#1\right]_+}`,
      String.raw`\newcommand{\R}{\mathbb{R}}`,
      String.raw`\def\vect#1{\mathbf{#1}}`,
      String.raw`\newcommand{\abs}[1]{\left\lvert #1\right\rvert}`,
    ])
  })
})
