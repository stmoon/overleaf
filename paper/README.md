# 마크다운 논문 작성 안내

본문은 마크다운으로 쓴다. 컴파일하면 문서 맨 위 YAML의 `journal:`에 맞는 저널 양식 LaTeX(`main.tex`)와 PDF가 자동으로 만들어진다.
**원본은 `main.md` 하나다.** 생성된 `main.tex`는 컴파일 결과물이다. 로그·출력 파일 목록에서 볼 수는 있지만 고치지 않는다.

## 시작

프로젝트 목록 → 새 프로젝트 → 템플릿 → 「마크다운 논문 — ...」에서 시작하거나, `/paper/new`로 들어간다.
기존 프로젝트에서는 `main.md`를 만들고 메뉴 → 설정 → Main document를 `main.md`로 바꾼다.

## 메타정보 (YAML)

```yaml
---
journal: ieee-access          # ieee-access | ieee-sensors | mdpi-drones
title: 논문 제목
short-title: 짧은 제목         # 머리글용 (선택)
author:
  - name: Gildong Hong
    affiliation: 1             # affiliations 의 id
    email: hong@example.ac.kr
    corresponding: true        # 교신저자
    membership: Member, IEEE   # IEEE 회원 등급 (선택)
affiliations:
  - id: 1
    name: Dept. of ..., ... University, Cheongju, Korea
abstract: |
  초록. 여러 문단 가능, 수식 $x$ 가능.
keywords: [UAV, path planning]
bibliography: refs.bib
funding: This work was supported by ...   # (선택)
mdpi-journal: drones                       # MDPI 일 때 저널 (선택)
---
```

## 본문 문법

| 하고 싶은 것 | 마크다운 | 결과 LaTeX |
| --- | --- | --- |
| 절 | `# Introduction {#sec:intro}` | `\section{Introduction}\label{sec:intro}` |
| 인용 | `[@kim2024; @lee2023]`, `@kim2024` | `\cite{kim2024,lee2023}` |
| 그림 | `![캡션](figures/a.png){#fig:arch width=80%}` | `figure` + `\label{fig:arch}` |
| 두 단 폭 그림·표 | `{#fig:x .wide}`, 표 캡션 `{#tbl:x .wide}` | `figure*`, `table*` |
| 번호 붙은 수식 | `$$ E=mc^2 $$ {#eq:energy}` | `equation` + `\label{eq:energy}` |
| 참조 | `@fig:arch`, `@tbl:res`, `@eq:energy`, `@sec:intro` | `Fig.~\ref{}`, `Table~\ref{}`, `(\ref{})`, `Section~\ref{}` |
| 표 | 파이프 표 + 다음 줄 `: 캡션 {#tbl:res}` | `table` + `tabular` (booktabs) |
| 그 밖의 모든 것 | LaTeX를 그대로 쓴다 (`\begin{algorithm}...`) | 그대로 통과 |

- 셀 병합 같은 복잡한 표는 LaTeX `tabular`로 직접 쓴다.
- 인라인 수식은 `$...$`, 별행 수식은 `$$...$$`로 쓴다.
- 줄 안에 `\cite{}`, `\ref{}`, `\textbf{}` 같은 LaTeX 명령을 그대로 써도 된다.

## 편집기 기능

- **AI 도우미** (왼쪽 레일의 로봇 아이콘)
  - 문단 수정: 문단을 선택한 뒤 지시하면 바꾸기 전후 비교가 나온다. 수락하면 반영되고, Ctrl+Z로 되돌릴 수 있다.
  - 질문: Claude나 ChatGPT에 묻는다. 현재 문서를 맥락으로 함께 보낼 수 있다. 답은 커서 위치에 넣을 수 있다.
  - `Ctrl/⌘+Alt+E`를 누르면 이 패널이 열린다.
- **단어 뜻**: Ctrl(⌘)을 누른 채 단어 위에 마우스를 올리면, 문맥에 맞는 뜻이 한국어로 나온다.
- **버전 관리 (Git)** (갈래 아이콘)
  - 마지막 커밋과의 차이를 확인한 뒤 커밋한다.
  - 브랜치를 만들고 전환한다. 전환하면 프로젝트 내용이 그 브랜치의 내용으로 바뀐다.
  - 커밋을 누르면 마크다운 차이가 보인다. 「PDF 차이 보기」를 누르면 latexdiff 수정 표시본이 나온다. 리비전 제출용으로 쓴다.
  - GitHub 같은 원격 저장소에 push할 수 있다.

## 파일 구성

```
paper/
  bin/md2tex.sh          변환 스크립트 (CLSI·git-service 공용)
  templates/*.latex      저널별 Pandoc 템플릿 (+ support/bibliography 부분 템플릿)
  filters/paper.lua      인용·상호참조·수식 번호·표·그림 변환 필터
  examples/              예제 논문
```

새 저널 양식을 더할 때는 다음 세 가지를 한다.

1. `templates/<id>.latex`를 만든다. 기존 템플릿을 복사해서 고치면 된다.
2. `services/web/modules/paper-assistant/app/src/PaperProjectController.mjs`의 `JOURNALS`에 추가한다.
3. `deploy/overleaf/paper-settings.js`의 `templateLinks`에 추가한다.
