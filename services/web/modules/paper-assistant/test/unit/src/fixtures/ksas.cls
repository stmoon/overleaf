% ksas.cls — 한국항공우주학회(KSAS) 학술대회 논문 양식 (SUVPaper)
% 학회가 배포한 2027 춘계학술대회 Word/HWP 템플릿의 치수를 옮긴 비공식 LaTeX 클래스
% 컴파일: pdfLaTeX + kotex
\NeedsTeXFormat{LaTeX2e}
\ProvidesClass{ksas}[2026/12/31 KSAS conference paper]

% [guide] 옵션: \guide{...} 안내문을 보인다. 제출할 때는 옵션을 지운다.
\newif\ifksas@guide
\DeclareOption{guide}{\ksas@guidetrue}
\DeclareOption*{\PassOptionsToClass{\CurrentOption}{article}}
\ProcessOptions\relax
\LoadClass[10pt,a4paper,twocolumn,fleqn]{article}

% ---------- 글꼴: 본문 고딕(나눔고딕, 굴림 대체), 영문 Helvetica(Arial 대체) ----------
\RequirePackage[T1]{fontenc}
\RequirePackage[scaled=0.95]{helvet}
\RequirePackage{textcomp}
\RequirePackage{kotex}
\renewcommand{\familydefault}{\sfdefault}
\renewcommand{\ttdefault}{pcr}
\renewcommand{\bfdefault}{bx}   % 나눔고딕 굵은 글꼴은 bx 로 등록돼 있다

% ---------- 쪽: 위 35, 아래 25, 좌우 20, 단 간격 10 mm ----------
\RequirePackage[a4paper,top=35mm,bottom=25mm,left=20mm,right=20mm,
  headheight=14pt,headsep=8mm,columnsep=10mm]{geometry}
\RequirePackage[fleqn]{amsmath}
\RequirePackage{amssymb}
\RequirePackage{graphicx}
\RequirePackage{xcolor}
\RequirePackage{array}
\RequirePackage{fancyhdr}
\RequirePackage{titlesec}
\RequirePackage{caption}
\RequirePackage[nospace]{cite}

% ---------- 글자 크기: 본문 9pt / 줄 간격 13pt ----------
\renewcommand{\normalsize}{\@setfontsize\normalsize{9}{13}%
  \abovedisplayskip 5pt plus 2pt \belowdisplayskip 5pt plus 2pt
  \abovedisplayshortskip 5pt \belowdisplayshortskip 5pt}
\normalsize
\setlength{\parindent}{10pt}
\setlength{\parskip}{4pt plus 1pt}
\setlength{\mathindent}{10pt}
\emergencystretch=2em
\flushbottom

% ---------- 머리말 (쪽 번호 없음) ----------
\newcommand{\ksas@year}{2027}
\newcommand{\ksas@ko}{춘계}
\newcommand{\ksas@en}{Spring}
% \conference{연도}{춘계|추계}{Spring|Fall}
\newcommand{\conference}[3]{\def\ksas@year{#1}\def\ksas@ko{#2}\def\ksas@en{#3}}
\pagestyle{fancy}
\fancyhf{}
\renewcommand{\headrulewidth}{0pt}
\fancyhead[L]{\normalsize 한국항공우주학회 \ksas@year\ \ksas@ko 학술대회 논문집}
\fancyhead[R]{\normalsize KSAS \ksas@year\ \ksas@en\ Conference}

% ---------- 안내문 ----------
\newcommand{\guide}[1]{\ifksas@guide{\color{red}#1}\fi}

% ---------- 제목부 ----------
\newcommand{\ksas@def}[1]{\expandafter\newcommand\csname #1\endcsname[1]{%
  \expandafter\gdef\csname ksas@#1\endcsname{##1}}\expandafter\gdef\csname ksas@#1\endcsname{}}
\ksas@def{titleko}\ksas@def{titleen}\ksas@def{authorko}\ksas@def{authoren}
\ksas@def{affiliation}\ksas@def{keywords}
\newcommand{\inst}[1]{\textsuperscript{#1}}
\renewcommand{\maketitle}{%
  \twocolumn[{%
    \setlength{\parskip}{0pt}\setlength{\parindent}{0pt}%
    \begin{center}
      {\fontsize{12}{19}\selectfont\bfseries\ksas@titleko\par}\vspace{6pt}
      {\fontsize{10}{16}\selectfont\ksas@authorko\par}\vspace{5pt}
      {\fontsize{10}{16}\selectfont\ksas@affiliation\par}\vspace{16pt}
      {\fontsize{12}{17}\selectfont\bfseries\ksas@titleen\par}\vspace{6pt}
      {\fontsize{10}{16}\selectfont\ksas@authoren\par}
    \end{center}
    \vspace{2pt}\noindent\rule{\textwidth}{1.8pt}\par\vspace{9pt}
    {\leftskip=67pt \rightskip=0pt \noindent
     \hskip-58pt\hbox to 58pt{\textbf{Key Words}\hfil:\hskip4pt}\ksas@keywords\par}
    \vspace{30pt}}]%
  \thispagestyle{fancy}}

% ---------- 절 제목: 번호 없음 ----------
\setcounter{secnumdepth}{0}
\titleformat{\section}{\fontsize{11}{16}\selectfont\bfseries\filcenter}{}{0pt}{}
\titlespacing{\section}{0pt}{15pt plus 3pt}{5pt}
\titleformat{\subsection}{\fontsize{10}{16}\selectfont\bfseries}{}{0pt}{}
\titlespacing{\subsection}{0pt}{13pt plus 2pt}{0pt}

% ---------- 그림·표 캡션: 영문, 굵게, 가운데 ----------
\renewcommand{\figurename}{Fig.}
\renewcommand{\tablename}{Table}
\DeclareCaptionFont{ksas}{\fontsize{10}{14}\selectfont\bfseries}
\captionsetup{font=ksas,labelsep=period,justification=centering,singlelinecheck=false}
\captionsetup[figure]{position=bottom,aboveskip=5pt,belowskip=0pt}
\captionsetup[table]{position=top,aboveskip=0pt,belowskip=4pt}

% ---------- 인용: 위첨자 (1), (2,3), (2~4) ----------
\renewcommand{\citeleft}{(}
\renewcommand{\citeright}{)}
\renewcommand{\citedash}{\textasciitilde}
\renewcommand{\citepunct}{,}
\let\ksas@cite\cite
\renewcommand{\cite}[1]{\textsuperscript{\ksas@cite{#1}}}

% ---------- 참고문헌: 1) 2) 3) ----------
\renewcommand{\refname}{참고문헌}
\renewenvironment{thebibliography}[1]{%
  \section{\refname}%
  \begin{list}{\@arabic\c@enumiv)}{%
    \usecounter{enumiv}\let\p@enumiv\@empty
    \renewcommand\theenumiv{\@arabic\c@enumiv}%
    \setlength{\leftmargin}{0pt}\setlength{\itemindent}{22pt}%
    \setlength{\labelwidth}{10pt}\setlength{\labelsep}{3pt}%
    \setlength{\topsep}{0pt}\setlength{\itemsep}{0pt}\setlength{\parsep}{4pt}}%
  \sloppy\clubpenalty4000\widowpenalty4000\sfcode`\.\@m}%
 {\end{list}}
\endinput

