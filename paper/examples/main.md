---
journal: ieee-access
title: Markdown-Based Paper Writing with Journal Templates
short-title: Markdown Paper Writing
author:
  - name: Gildong Hong
    affiliation: 1
    email: gildong@example.ac.kr
    corresponding: true
  - name: Chulsoo Kim
    affiliation: 2
affiliations:
  - id: 1
    name: Department of Intelligent Systems, Example University, Cheongju, Korea
  - id: 2
    name: Example Research Institute, Daejeon, Korea
abstract: |
  We present a writing environment where authors write in Markdown and
  obtain a journal-formatted PDF. Inline math such as $E = mc^2$ is kept.
keywords: [Markdown, LaTeX, Overleaf, journal templates]
bibliography: refs.bib
---

# Introduction {#sec:intro}

Writing papers in LaTeX is error-prone [@knuth1984; @lamport1994].
@lamport1994 describes the macro package. As shown in @fig:arch and
@tbl:results, the approach works. Details follow in @sec:method.

# Method {#sec:method}

The loss is defined in @eq:loss.

$$ L = \sum_{i=1}^{N} (y_i - \hat{y}_i)^2 $$ {#eq:loss}

![System architecture.](figures/arch.png){#fig:arch width=80%}

| Method   | Accuracy | Time (s) |
|:---------|---------:|---------:|
| Baseline |     0.81 |      2.3 |
| Ours     | **0.93** |      1.1 |

: Experimental results. {#tbl:results}

Raw LaTeX passes through unchanged:

\begin{table}[!t]
\centering
\caption{A table with merged cells.}
\begin{tabular}{|c|c|}\hline
\multicolumn{2}{|c|}{Merged} \\ \hline
a & b \\ \hline
\end{tabular}
\end{table}

# Conclusion

- short list item
- another item
