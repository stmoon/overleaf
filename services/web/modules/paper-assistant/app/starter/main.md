---
# 저널 양식: ieee-access | ieee-sensors | mdpi-drones
journal: __JOURNAL__
title: __TITLE__
short-title: __TITLE__
author:
  - name: First Author
    affiliation: 1
    email: first.author@example.ac.kr
    corresponding: true
  - name: Second Author
    affiliation: 2
affiliations:
  - id: 1
    name: Department, University, City, Country
  - id: 2
    name: Institute, City, Country
abstract: |
  Write the abstract here.
keywords: [keyword one, keyword two, keyword three]
bibliography: refs.bib
---

# Introduction {#sec:intro}

Write in Markdown. Cite with [@lamport1994], refer to @tbl:example,
@eq:example, and @sec:method. Figures are referenced the same way
(e.g. `@fig:example`).

# Method {#sec:method}

Inline math $a^2 + b^2 = c^2$ and numbered equations:

$$ E = mc^2 $$ {#eq:example}

| Item | Value |
| :--- | ----: |
| A    |   1.0 |
| B    |   2.0 |

: Example table. {#tbl:example}

<!-- 그림: figures/ 폴더에 올린 뒤 아래 줄의 주석을 풀고, 본문에서 @fig:example 로 참조하세요.
![Example figure.](figures/example.png){#fig:example width=90%}
-->

Complex tables or anything Markdown can't express can be written in raw LaTeX:

\begin{table}[!t]
\centering
\caption{Merged cells.}
\begin{tabular}{|c|c|}\hline
\multicolumn{2}{|c|}{Merged} \\ \hline
a & b \\ \hline
\end{tabular}
\end{table}

# Conclusion

Summarize the contributions.
