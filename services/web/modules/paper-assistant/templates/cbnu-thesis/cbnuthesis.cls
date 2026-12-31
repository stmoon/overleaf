%%==========================================================================
%%  cbnuthesis.cls  (v3)
%%  충북대학교 대학원 석·박사 학위논문 LaTeX 클래스
%%  - song_real.hwpx / song_real.pdf 실측 양식 정밀 재현
%%
%%  주 엔진 : pdfLaTeX  (kotex-utf, 명조/고딕)
%%  보조    : XeLaTeX / LuaLaTeX (시스템 글꼴)
%%
%%  실측 요약 (song_real.pdf):
%%   - 용지 A4 (210×297mm)
%%   - 여백 좌우 30mm, 본문상단 35mm, 본문하단 30mm  → 본문폭 150mm, 높이 232mm
%%   - 본문 11pt 명조, 줄간격 205%(=22.55pt), 문단간격 ~8pt, 들여쓰기 1글자
%%   - 장 15pt 고딕(가운데), 절 12pt 고딕, 항 11pt 명조  (모두 굵게 아님)
%%   - 앞부분(표지류·차례·요약) : 글상자 테두리
%%==========================================================================
\NeedsTeXFormat{LaTeX2e}
\ProvidesClass{cbnuthesis}[2026/06/02 v3 Chungbuk National University Thesis]

\newif\ifcbnu@doctor  \cbnu@doctorfalse

\DeclareOption{master}{\cbnu@doctorfalse}
\DeclareOption{doctor}{\cbnu@doctortrue}
\DeclareOption{a4}{}      % 호환용(이제 항상 A4)
\DeclareOption{final}{}   % 호환용
\DeclareOption*{\PassOptionsToClass{\CurrentOption}{report}}
\ExecuteOptions{master}
\ProcessOptions\relax
\LoadClass[11pt]{report}   % 본문 11pt (실측: song_real.pdf 본문 11pt)

%%------------------------- 엔진 / 한글 글꼴 --------------------------------
\RequirePackage{iftex}
\ifPDFTeX
  \RequirePackage[utf8]{inputenc}
  \RequirePackage[hangul]{kotex}
  % 영문(라틴) 세리프 = Times(URW Nimbus) : 원본 함초롬바탕 영문에 더 가깝고
  % Latin Modern보다 가벼움. (한글은 kotex 기본 명조)
  \RequirePackage{mathptmx}
\else
  \RequirePackage{kotex}
  \RequirePackage{fontspec}
  \IfFontExistsTF{AppleMyungjo}{\setmainhangulfont{AppleMyungjo}}{%
    \IfFontExistsTF{NanumMyeongjo}{\setmainhangulfont{NanumMyeongjo}}{}}
  \IfFontExistsTF{Apple SD Gothic Neo}{\setsanshangulfont{Apple SD Gothic Neo}}{%
    \IfFontExistsTF{NanumGothic}{\setsanshangulfont{NanumGothic}}{}}
\fi

%%------------------------- 패키지 -----------------------------------------
\RequirePackage{geometry}
\RequirePackage{setspace}
\RequirePackage{titlesec}
\RequirePackage{tocloft}  % titles 옵션 제거 : TOC/표/그림 차례 제목을 chapter*가 아니라
                          % tocloft 자체(cfttoctitlefont+skip)로 조판해 위치를 독립 제어
\RequirePackage{caption}
\RequirePackage{graphicx}
\RequirePackage{array}
\RequirePackage{chngcntr}
\RequirePackage{fancyhdr}
\RequirePackage{eso-pic}
\RequirePackage{ifthen}

%%------------------------- 용지 / 여백 (A4 실측) --------------------------
% 본문상단 35mm = HWP(위20 + 머리말15) , 본문하단 30mm = HWP(아래15 + 꼬리말15)
\geometry{paperwidth=210mm,paperheight=297mm,
          top=35mm,bottom=30mm,left=30mm,right=30mm,
          headheight=14pt,headsep=6mm,footskip=12mm}
% 원래 본문높이/꼬리말 간격 저장(차례에서 잠시 줄였다가 복원하기 위함)
\newlength{\cbnu@fulltextheight}\setlength{\cbnu@fulltextheight}{\textheight}
\newlength{\cbnu@fullfootskip}\setlength{\cbnu@fullfootskip}{\footskip}

% 본문 줄간격 : 11pt × 205% = 22.55pt  (기본 13.6pt × 1.66)
\setstretch{1.66}
% 본문 문단 : 들여쓰기 1글자(≈11pt), 문단 사이 약 8pt
\setlength{\parindent}{11pt}
\setlength{\parskip}{8pt plus 1pt minus 1pt}

%%------------------------- 쪽 번호 / 테두리 -------------------------------
% 쪽번호 형식 :  - N -  (물리적 페이지 중앙). 본문 여백이 좌우 비대칭이라
% [C](텍스트폭 기준)가 아니라 페이지 전체폭에 \makebox로 가운데정렬한다.
\newcommand{\cbnu@folio}{\normalfont\rmfamily\fontsize{11pt}{13pt}\selectfont -\,\thepage\,-}
% 본문 여백이 좌우 비대칭(좌36/우27)이라 [C](텍스트 중심)는 페이지 중심에서 벗어남.
% 오른쪽에 (좌-우=9mm) 공백을 넣으면 [C]가 절반(4.5mm) 왼쪽으로 당겨 페이지 중심에 옴.
\newcommand{\cbnu@centerfolio}{\cbnu@folio\hspace*{9mm}}

\fancypagestyle{cbnubody}{%
  \fancyhf{}\renewcommand{\headrulewidth}{0pt}\fancyfoot[C]{\cbnu@centerfolio}}
\fancypagestyle{cbnufront}{%
  \fancyhf{}\renewcommand{\headrulewidth}{0pt}\fancyfoot[C]{\cbnu@centerfolio}}
\renewcommand{\headrulewidth}{0pt}
% 앞부분(차례~요약)에서는 쪽번호 없음. 본문에서만 plain에 쪽번호 표시.
\newif\ifcbnu@front \cbnu@frontfalse
\fancypagestyle{plain}{%        % 장(章) 시작 페이지 / \tableofcontents 첫 면
  \fancyhf{}\renewcommand{\headrulewidth}{0pt}%
  \fancyfoot[C]{\ifcbnu@front\else\cbnu@centerfolio\fi}}

% --- 앞부분 테두리(전체 본문영역을 감싸는 사각형 : 차례/표차례/그림차례용) ---
% 본문 상단(고정 35mm)에서 원래 전체 높이만큼 아래로 그림 → 본문높이를 줄여도 테두리는 꽉 참
\newcommand{\cbnu@fullborder}{%
  \AtTextUpperLeft{%
    \put(\LenToUnit{0mm},\LenToUnit{-\cbnu@fulltextheight}){%
      \framebox(\LenToUnit{\textwidth},\LenToUnit{\cbnu@fulltextheight}){}}}}

% --- 글상자 테두리(내용 높이에 맞는 상자 : 표지류용, 원본처럼 내용에 맞춰 감쌈) ---
% 사용: \begin{cbnuframebox} ... \end{cbnuframebox}
\setlength{\fboxsep}{6pt}\setlength{\fboxrule}{0.4pt}
\newenvironment{cbnuframebox}{%
  \noindent\begin{lrbox}{\@tempboxa}%
  \begin{minipage}{\dimexpr\textwidth-2\fboxsep-2\fboxrule\relax}%
  \setlength{\parskip}{0pt}\setlength{\parindent}{0pt}%
}{%
  \end{minipage}\end{lrbox}\usebox{\@tempboxa}}% 테두리 제거 (원래: \fbox{\usebox{\@tempboxa}})

% 앞부분 시작 : (표지류는 쪽번호 없음, 테두리는 페이지별로 직접 그림)
\newcommand{\cbnufront}{\pagestyle{empty}}
% 차례부터 로마숫자(i) 시작 + 본문영역 전체 테두리
\newcommand{\cbnucontents}{%
  \clearpage
  % 하단에도 간격 : 본문높이 줄임(테두리는 고정이라 꽉 참). 꼬리말 간격 늘려 쪽번호 위치 유지
  \newgeometry{top=35mm,left=30mm,right=30mm,textheight=218mm,footskip=26mm,headsep=6mm,headheight=14pt}%
  \cbnu@frontfalse% 앞부분에도 쪽번호(로마숫자) 표시
  \pagenumbering{roman}\pagestyle{cbnufront}%  차례~그림차례 : 하단 중앙 - i - 형식
  \thispagestyle{plain}%
  \singlespacing% (newgeometry 뒤에 둬야 함) 본문용 \setstretch{1.66}가 목차 줄간격을 늘리지 않게
  \setlength{\parskip}{0pt}% 본문용 문단간격이 목차에 새어들지 않게
  \setlength{\topskip}{16mm}% 차례가 다음 면으로 넘어갈 때 각 면 상단 간격
  \raggedbottom% 항목을 늘려 채우지 않게(남는 공간은 하단 여백으로)
  \tableofcontents}% 테두리 제거 (원래: \AddToShipoutPicture{\cbnu@fullborder})
% 본문 시작 : 테두리 끄고 아라비아숫자, 하단중앙 쪽번호, 문단간격 복원
% 첫 장(Ⅰ) 앞에는 차례에서 더 큰 간격(앞부분 목록과 본문 장 구분)
\newcommand{\cbnubody}{%
  \ClearShipoutPicture\clearpage
  \cbnu@frontfalse% 본문 : 쪽번호 표시
  \addtocontents{toc}{\protect\addvspace{10mm}}%
  \setlength{\parskip}{8pt plus 1pt minus 1pt}%
  \setlength{\topskip}{10pt}% 차례에서 키운 topskip 복원
  % 본문 판형 : 190×260mm(사륙배판). 앞부분(A4)과 달리 본문부터 작아짐(원본과 동일)
  \setlength{\pdfpagewidth}{190mm}\setlength{\pdfpageheight}{260mm}%
  \setlength{\paperwidth}{190mm}\setlength{\paperheight}{260mm}%
  % textwidth/textheight를 명시(좌36 폭127 → 우27, 상44 높이170)해 새 판형에 정확히 배치
  \newgeometry{paperwidth=190mm,paperheight=260mm,%
    left=36mm,top=44mm,textwidth=127mm,textheight=170mm,%
    headheight=14pt,headsep=1mm,footskip=14mm}%
  \setlength{\headwidth}{\textwidth}% fancyhdr 꼬리말 폭을 새 본문폭으로 갱신(쪽번호 중앙)
  \pagenumbering{arabic}\pagestyle{cbnubody}}

% 차례에서 각 장(章) 항목 앞에 간격 자동 삽입(앞부분 표/그림/요약 항목은 제외).
% titlesec이 \chapter를 재정의하므로 본문 시작 시점에 후크를 건다.
\AtBeginDocument{%
  \let\cbnu@oldchapter\chapter
  \renewcommand{\chapter}{\addtocontents{toc}{\protect\addvspace{8mm}}\cbnu@oldchapter}}

%%------------------------- 장·절·항·목 번호 -------------------------------
% 전각 로마숫자 (장)
\newcommand{\cbnu@roman}[1]{%
  \ifcase#1\or Ⅰ\or Ⅱ\or Ⅲ\or Ⅳ\or Ⅴ\or Ⅵ\or Ⅶ\or Ⅷ\or Ⅸ\or Ⅹ%
  \or Ⅺ\or Ⅻ\else \@arabic{#1}\fi}

\renewcommand{\thechapter}{\cbnu@roman{\value{chapter}}}
\renewcommand{\thesection}{\arabic{chapter}.\arabic{section}}
\renewcommand{\thesubsection}{\arabic{chapter}.\arabic{section}.\arabic{subsection}}
\renewcommand{\thesubsubsection}{\thesubsection.\arabic{subsubsection}}

% 표·그림·수식 연속 번호(장별 초기화 안 함)
\counterwithout{figure}{chapter}
\counterwithout{table}{chapter}
\counterwithout{equation}{chapter}
\renewcommand{\thefigure}{\arabic{figure}}
\renewcommand{\thetable}{\arabic{table}}
\renewcommand{\theequation}{\arabic{equation}}

% 장 : 15pt 고딕, 가운데, 새 면에서 시작 (굵게 아님, 줄간격 130%→19.5pt)
\titleformat{\chapter}[block]
  {\centering\sffamily\bfseries\fontsize{15pt}{19.5pt}\selectfont}
  {\thechapter}{1.0em}{}
\titlespacing{\chapter}{0pt}{-7mm}{4mm}
% 절 : 12pt 고딕 (굵게 아님). 본문보다 6mm 내어쓰기(원본: 절 L30.6 < 본문 L36.4)
\titleformat{\section}[block]
  {\sffamily\fontsize{12pt}{15.6pt}\selectfont\raggedright}
  {\hspace*{-6mm}\thesection}{0.6em}{}
\titlespacing{\section}{0pt}{16pt}{8pt}
% 항 : 11pt 명조 (실측: 항 제목은 본문과 같은 명조체)
\titleformat{\subsection}[block]
  {\rmfamily\fontsize{11pt}{17.6pt}\selectfont\raggedright}
  {\thesubsection}{0.6em}{}
\titlespacing{\subsection}{0pt}{10pt}{4pt}
% 목 : 11pt 명조
\titleformat{\subsubsection}[block]
  {\rmfamily\fontsize{11pt}{17.6pt}\selectfont\raggedright}
  {\thesubsubsection}{0.6em}{}
\titlespacing{\subsubsection}{0pt}{8pt}{4pt}

%%------------------------- 차례 / 표차례 / 그림차례 -----------------------
% 차례 제목은 \makebox[\linewidth][c]로 전체폭 가운데상자 → tocloft 버전/주변 글루와
% 무관하게 항상 가운데정렬(어떤 pdfLaTeX 환경에서도 호환). 차례 제목만 넓은 자간.
% (표/그림차례 이름은 목차 항목에도 쓰이므로 보통 간격 유지, 제목 자간은 listof에서 국소 처리)
\renewcommand{\contentsname}{\makebox[\linewidth][c]{차\hspace{10.5mm}례}}
\renewcommand{\listtablename}{표 차례}
\renewcommand{\listfigurename}{그림 차례}

% 제목 글꼴 14pt 고딕. 가운데정렬은 위 \makebox가 담당(\hfill에 의존하지 않음)
\renewcommand{\cfttoctitlefont}{\sffamily\fontsize{14pt}{18pt}\selectfont}
\renewcommand{\cftaftertoctitle}{}
\renewcommand{\cftlottitlefont}{\sffamily\fontsize{14pt}{18pt}\selectfont}
\renewcommand{\cftafterlottitle}{}
\renewcommand{\cftloftitlefont}{\sffamily\fontsize{14pt}{18pt}\selectfont}
\renewcommand{\cftafterloftitle}{}
\setlength{\cftbeforetoctitleskip}{2mm}
\setlength{\cftaftertoctitleskip}{4mm}
\setlength{\cftbeforelottitleskip}{-1mm}
\setlength{\cftafterlottitleskip}{16mm}
\setlength{\cftbeforeloftitleskip}{-1mm}
\setlength{\cftafterloftitleskip}{16mm}

% 차례 항목 글꼴/크기 : 9pt, 줄간격 16.2pt (실측)
% 장 항목 : 10pt 굵은 명조(실측). 앞부분(표/그림/요약) 항목은 \cbnu@tocfront로 9pt 보통 처리
\renewcommand{\cftchapfont}{\rmfamily\bfseries\fontsize{10pt}{16.2pt}\selectfont}
\DeclareRobustCommand{\cbnu@tocfront}[1]{{\rmfamily\mdseries\fontsize{9pt}{16.2pt}\selectfont #1}}
\DeclareRobustCommand{\cbnutocfront}[1]{\cbnu@tocfront{#1}}% 사용자(tex)에서 쓸 수 있는 별칭
\renewcommand{\cftsecfont}{\rmfamily\fontsize{9pt}{16.2pt}\selectfont}
\renewcommand{\cftsubsecfont}{\rmfamily\fontsize{9pt}{16.2pt}\selectfont}
\renewcommand{\cftchappagefont}{\normalfont\fontsize{9pt}{16.2pt}\selectfont}
\renewcommand{\cftsecpagefont}{\normalfont\fontsize{9pt}{16.2pt}\selectfont}
\renewcommand{\cftsubsecpagefont}{\normalfont\fontsize{9pt}{16.2pt}\selectfont}
% 점선(촘촘하게) + 마침표 + 위쪽 여백
\renewcommand{\cftdotsep}{1.5}      % 점 사이 간격 좁힘(원본처럼 촘촘)
\renewcommand{\cftchapleader}{\cftdotfill{\cftdotsep}}
\renewcommand{\cftchapdotsep}{\cftdotsep}
\renewcommand{\cftsecdotsep}{\cftdotsep}
\renewcommand{\cftsubsecdotsep}{\cftdotsep}
% 앞부분(표/그림/요약) 항목은 촘촘하게(작은 기본 간격). 장 앞 간격은 아래 후크로 자동 삽입
\setlength{\cftbeforechapskip}{2pt}
\setlength{\cftbeforesecskip}{4pt}
% 페이지 숫자를 오른쪽 테두리에서 약 10mm 안으로(원본과 동일)
\renewcommand{\@tocrmarg}{11mm}
% 페이지 숫자 뒤에 고정 공백을 넣어 숫자를 왼쪽으로(테두리에서 멀리) 밀어냄
\renewcommand{\cftchapafterpnum}{\hspace*{15mm}}
\renewcommand{\cftsecafterpnum}{\hspace*{15mm}}
\renewcommand{\cftsubsecafterpnum}{\hspace*{15mm}}
\renewcommand{\cfttabafterpnum}{\hspace*{15mm}}
\renewcommand{\cftfigafterpnum}{\hspace*{15mm}}
\renewcommand{\@pnumwidth}{0.3em}
\setlength{\cftbeforesubsecskip}{3pt}
\renewcommand{\cftchapaftersnum}{.}
\renewcommand{\cftsecaftersnum}{.}
% 들여쓰기/번호폭 : song_real.pdf 실측(번호 좌측 장10.0 절12.5 항15.2mm,
% 번호↔제목 폭 5.4/6.1/8.0mm). 텍스트 좌여백 30mm 기준.
\setlength{\cftchapindent}{10mm}
\setlength{\cftchapnumwidth}{5.4mm}
\setlength{\cftsecindent}{12.5mm}
\setlength{\cftsecnumwidth}{6.1mm}
\setlength{\cftsubsecindent}{15.2mm}
\setlength{\cftsubsecnumwidth}{8.0mm}
% 표/그림 차례 항목 : "표 N" / "그림 N"
\renewcommand{\cfttabfont}{\rmfamily\fontsize{9pt}{16.2pt}\selectfont}
\renewcommand{\cftfigfont}{\rmfamily\fontsize{9pt}{16.2pt}\selectfont}
\renewcommand{\cfttabpagefont}{\normalfont\fontsize{9pt}{16.2pt}\selectfont}
\renewcommand{\cftfigpagefont}{\normalfont\fontsize{9pt}{16.2pt}\selectfont}
\renewcommand{\cfttabpresnum}{표 }
\renewcommand{\cftfigpresnum}{그림 }
\setlength{\cfttabnumwidth}{9mm}
\setlength{\cftfignumwidth}{11mm}
% 표/그림 차례(LOT/LOF) 항목도 좌측 들여쓰기(장 항목과 동일하게)
\setlength{\cfttabindent}{10mm}
\setlength{\cftfigindent}{10mm}

% 표/그림/요약을 차례에 등록하는 편의 명령 (테두리는 cbnucontents에서 유지)
% 차례 항목엔 보통 이름, 표/그림 차례 페이지 '제목'만 넓은 자간(원본처럼)
% 앞부분 판형 재확인(Abstract가 restoregeometry/topskip을 바꾸므로 차례류에서 독립적으로 복원)
\newcommand{\cbnu@frontlayout}{%
  \newgeometry{top=35mm,left=30mm,right=30mm,textheight=218mm,footskip=26mm,headsep=6mm,headheight=14pt}%
  \setlength{\topskip}{16mm}\singlespacing\setlength{\parskip}{0pt}}
\newcommand{\cbnulistoftables}{\cbnu@frontlayout\clearpage\thispagestyle{plain}\phantomsection
  \addcontentsline{toc}{chapter}{\cbnu@tocfront{\listtablename}}%
  \begingroup\renewcommand{\addvspace}[1]{}\renewcommand{\listtablename}{\makebox[\linewidth][c]{표\hspace{7mm}차\hspace{7mm}례}}\listoftables\endgroup\thispagestyle{plain}}
  
\newcommand{\cbnulistoffigures}{\cbnu@frontlayout\clearpage\thispagestyle{plain}\phantomsection
  \addcontentsline{toc}{chapter}{\cbnu@tocfront{\listfigurename}}%
  \begingroup\renewcommand{\addvspace}[1]{}\renewcommand{\listfigurename}{\makebox[\linewidth][c]{그\hspace{6mm}림\hspace{8.5mm}차\hspace{6mm}례}}\listoffigures\endgroup\thispagestyle{plain}}

%%------------------------- 표 / 그림 캡션 ---------------------------------
% 표 : 상단 "표 N 제목"   /   그림 : 하단 "그림 N 제목"  (가운데)
\DeclareCaptionLabelFormat{cbnutab}{표~#2}
\DeclareCaptionLabelFormat{cbnufig}{그림~#2}
\captionsetup[table]{labelformat=cbnutab,labelsep=quad,
  justification=centering,font={rm,stretch=1.0},skip=4pt}
\captionsetup[figure]{labelformat=cbnufig,labelsep=quad,
  justification=centering,font={rm,stretch=1.0},skip=6pt}

%%------------------------- 메타데이터 -------------------------------------
\def\cbnu@degreefield{공학}
\def\cbnu@koreantitle{국문 제목}
\def\cbnu@englishtitle{English Title}
\def\cbnu@koreanauthor{홍 길 동}
\def\cbnu@koreannamec{홍길동}
\def\cbnu@englishauthor{Hong, Gil-Dong}
\def\cbnu@department{○○학과}
\def\cbnu@deptenglish{Department of Intelligent System \& Robotics}
\def\cbnu@deptabstract{Department of Intelligent System \& Robotics}
\def\cbnu@advisor{○ ○ ○}
\def\cbnu@advisorenglish{OO, OO}
\def\cbnu@year{2026}
\def\cbnu@month{2}
\def\cbnu@chair{}\def\cbnu@vicechair{}
\def\cbnu@memberone{}\def\cbnu@membertwo{}\def\cbnu@memberthree{}
\def\cbnu@chairen{}\def\cbnu@vicechairen{}
\def\cbnu@memberoneen{}\def\cbnu@membertwoen{}\def\cbnu@memberthreeen{}

\newcommand{\degreefield}[1]{\def\cbnu@degreefield{#1}}
\newcommand{\koreantitle}[1]{\def\cbnu@koreantitle{#1}}
\newcommand{\englishtitle}[1]{\def\cbnu@englishtitle{#1}}
\newcommand{\koreanauthor}[1]{\def\cbnu@koreanauthor{#1}}
\newcommand{\koreannamecompact}[1]{\def\cbnu@koreannamec{#1}}
\newcommand{\englishauthor}[1]{\def\cbnu@englishauthor{#1}}
\newcommand{\department}[1]{\def\cbnu@department{#1}}
\newcommand{\departmentenglish}[1]{\def\cbnu@deptenglish{#1}}
\newcommand{\departmentabstract}[1]{\def\cbnu@deptabstract{#1}}
\newcommand{\advisor}[1]{\def\cbnu@advisor{#1}}
\newcommand{\advisorenglish}[1]{\def\cbnu@advisorenglish{#1}}
\newcommand{\submityear}[1]{\def\cbnu@year{#1}}
\newcommand{\submitmonth}[1]{\def\cbnu@month{#1}}
\newcommand{\committeechair}[1]{\def\cbnu@chair{#1}}
\newcommand{\committeevicechair}[1]{\def\cbnu@vicechair{#1}}
\newcommand{\committeememberone}[1]{\def\cbnu@memberone{#1}}
\newcommand{\committeemembertwo}[1]{\def\cbnu@membertwo{#1}}
\newcommand{\committeememberthree}[1]{\def\cbnu@memberthree{#1}}
\newcommand{\committeechairenglish}[1]{\def\cbnu@chairen{#1}}
\newcommand{\committeevicechairenglish}[1]{\def\cbnu@vicechairen{#1}}
\newcommand{\committeememberoneenglish}[1]{\def\cbnu@memberoneen{#1}}
\newcommand{\committeemembertwoenglish}[1]{\def\cbnu@membertwoen{#1}}
\newcommand{\committeememberthreeenglish}[1]{\def\cbnu@memberthreeen{#1}}

\ifcbnu@doctor
  \def\cbnu@levelko{박사}\def\cbnu@levelen{Doctor}
\else
  \def\cbnu@levelko{석사}\def\cbnu@levelen{Master}
\fi
\newcommand{\cbnu@degreeline}{\cbnu@degreefield\cbnu@levelko학위논문}
\newcommand{\cbnu@kordate}{\cbnu@year 년\quad \cbnu@month 월}
\newcommand{\cbnu@engmonth}{%
  \ifcase\cbnu@month\or January\or February\or March\or April\or May\or June%
  \or July\or August\or September\or October\or November\or December\fi}
\newcommand{\cbnu@engdate}{\cbnu@engmonth\ \cbnu@year}

%%------------------------- 속표지 (국문) ----------------------------------
% 실측 글자크기 : 학위논문줄14 / 국문제목16 / 영문제목14 / 지도교수14 /
%                 학과14 / 저자14 / 제출함12 / 날짜12 (줄간격 160%, 제출함 12pt 양식)
\newcommand{\makekoreantitlepage}{%
  \clearpage\thispagestyle{empty}\rmfamily%
  \begin{cbnuframebox}\centering\singlespacing
    \vspace*{11mm}
    {\fontsize{14pt}{22.4pt}\selectfont \cbnu@degreeline}\par
    \vspace{20mm}
    {\bfseries\fontsize{16pt}{25.6pt}\selectfont\spaceskip=0.55em\relax
      \begin{minipage}{120mm}\centering \cbnu@koreantitle\par\end{minipage}\par}
    \vspace{27mm}
    {\bfseries\fontsize{14pt}{22.4pt}\selectfont\spaceskip=0.5em\relax
      \begin{minipage}{120mm}\centering \cbnu@englishtitle\par\end{minipage}\par}
    \vspace{22mm}
    {\fontsize{14pt}{22.4pt}\selectfont 지 도 교 수\quad \cbnu@advisor}\par
    \vspace{14mm}
    {\fontsize{14pt}{22.4pt}\selectfont \cbnu@department}\par
    \vspace{8mm}
    {\fontsize{14pt}{22.4pt}\selectfont \cbnu@koreanauthor}\par
    \vspace{9mm}
    {\fontsize{12pt}{19.2pt}\selectfont
      이 논문을 \cbnu@degreefield\cbnu@levelko\ 학위논문으로 제출함.}\par
    \vspace{9mm}
    {\fontsize{12pt}{19.2pt}\selectfont \cbnu@kordate}\par
    \vspace{23mm}
  \end{cbnuframebox}}

%%------------------------- 인정서 (국문) ----------------------------------
% 심사위원 줄 : 16pt, 줄간격 130%(20.8pt), 가운데, 성명 밑줄
% 심사위원 줄 : 직위(4.8cm, 글자 펼침) + 성명(3.0cm 밑줄) + (인), 블록 가운데정렬
\newcommand{\cbnu@sigrow}[2]{%  #1=직위  #2=성명
  {\fontsize{16pt}{20.8pt}\selectfont
   \makebox[4.8cm][s]{#1}\hspace{8mm}%
   \underline{\makebox[3.0cm][c]{#2}\,(인)}\par}%
  \vspace{5mm}}

\newcommand{\makekoreanapproval}{%
  \clearpage\thispagestyle{empty}\rmfamily%
  \begin{cbnuframebox}\centering\singlespacing
    \vspace*{35mm}
    {\fontsize{14pt}{22.4pt}\selectfont
      본 논문을 \cbnu@koreannamec 의 \cbnu@degreefield\cbnu@levelko학위 논문으로 인정함.}\par
    \vspace{24mm}
    \cbnu@sigrow{심 사 위 원 장}{\cbnu@chair}
    \ifcbnu@doctor \cbnu@sigrow{심 사 부 위 원 장}{\cbnu@vicechair}\fi
    \cbnu@sigrow{심 사 위 원}{\cbnu@memberone}
    \cbnu@sigrow{심 사 위 원}{\cbnu@membertwo}
    \ifcbnu@doctor \cbnu@sigrow{심 사 위 원}{\cbnu@memberthree}\fi
    \vspace{60mm}
    {\fontsize{14pt}{22.4pt}\selectfont 충 북 대 학 교\quad 대 학 원}\par
    \vspace{20mm}
    {\fontsize{12pt}{19.2pt}\selectfont \cbnu@kordate}\par
    \vspace{23.5mm}
  \end{cbnuframebox}}

%%------------------------- 속표지 (영문) ----------------------------------
\newcommand{\makeenglishtitlepage}{%
  \clearpage\thispagestyle{empty}\rmfamily%
  \begin{cbnuframebox}\centering\singlespacing
    \vspace*{27mm}
    {\bfseries\fontsize{14pt}{22.4pt}\selectfont\spaceskip=0.5em\relax
      \begin{minipage}{120mm}\centering \cbnu@englishtitle\par\end{minipage}\par}
    \vspace{14mm}
    {\bfseries\fontsize{14pt}{22.4pt}\selectfont by}\par
    \vspace{6mm}
    {\bfseries\fontsize{14pt}{22.4pt}\selectfont \cbnu@englishauthor}\par
    \vspace{33mm}
    {\bfseries\fontsize{14pt}{22.4pt}\selectfont THESIS}\par
    \vspace{1mm}
    % 원본 줄바꿈 위치를 그대로 재현 (학과명이 두 줄에 걸쳐 끊김)
    {\fontsize{13pt}{20.8pt}\selectfont
      Presented to the Faculty of Department of\\
      Intelligent System \& Robotics, Graduate School of\\
      Chungbuk National University\\
      in Partial Fulfillment\\
      of the Requirements\\
      for the Degree of \cbnu@levelen\par}
    \vspace{16mm}
    {\fontsize{13pt}{20.8pt}\selectfont Supervisor: Professor \cbnu@advisorenglish}\par
    \vspace{12mm}
    {\fontsize{14pt}{22.4pt}\selectfont Chungbuk National University}\par
    \vspace{10mm}
    {\fontsize{12pt}{19.2pt}\selectfont \cbnu@engdate}\par
    \vspace{12mm}
  \end{cbnuframebox}}

%%------------------------- 인정서 (영문) ----------------------------------
% 심사위원 줄 : 밑줄(서명선)을 성명 위에 겹쳐 그림(폭 0). 항목 간격 약 12.3mm
% 서명선과 성명 사이에 약간의 간격(원본처럼 이름 위 여백)
\newcommand{\cbnu@enrow}[1]{%
  \par\vspace{5mm}%
  \noindent\rlap{\raisebox{5mm}{\rule{\linewidth}{0.4pt}}}#1\par}

\newcommand{\makeenglishapproval}{%
  \clearpage\thispagestyle{empty}\rmfamily%
  \begin{cbnuframebox}\singlespacing
    \vspace*{19.5mm}
    % 원본과 동일 : 좌우 15mm 여백(폭 120mm)을 두고 두 줄 모두 양끝맞춤,
    % "certifies that" 뒤에서 줄바꿈
    \begin{center}\begin{minipage}{120mm}
      {\fontsize{13pt}{20.8pt}\selectfont\noindent
       The Thesis Committee for \cbnu@englishauthor\ certifies that\linebreak
       this is the approved version of the following thesis:\par}
    \end{minipage}\end{center}
    \vspace{16mm}
    \begin{center}{\bfseries\fontsize{14pt}{22.4pt}\selectfont
      \begin{minipage}{120mm}\centering \cbnu@englishtitle\par\end{minipage}}\end{center}
    \vspace{23mm}
    % 원본과 동일 : 위원 블록은 왼쪽 끝이 아니라 오른쪽으로 들여써(서명선 78->166mm)
    {\fontsize{13pt}{20.8pt}\selectfont
    \noindent\hspace*{46mm}\begin{minipage}{88mm}
      Committee:\par
      \vspace{4mm}
      \cbnu@enrow{\cbnu@chairen, Chairperson}
      \ifcbnu@doctor \cbnu@enrow{\cbnu@vicechairen, Vice-chairperson}\fi
      \cbnu@enrow{\cbnu@memberoneen}
      \cbnu@enrow{\cbnu@membertwoen}
      \ifcbnu@doctor \cbnu@enrow{\cbnu@memberthreeen}\fi
    \end{minipage}}\par
    \vspace{42mm}
    \begin{center}
      {\fontsize{14pt}{22.4pt}\selectfont The Graduate School of\\
        Chungbuk National University\par}
      \vspace{6mm}
      {\fontsize{12pt}{19.2pt}\selectfont \cbnu@engdate\par}
    \end{center}
    \vspace{2mm}
  \end{cbnuframebox}}

%%------------------------- 영문 요약 (Abstract) ---------------------------
% 양식(1608099267-9078-0.docx) : 제목14굵게 / 저자12이탤릭 / 소속11이탤릭 /
%        Abstract 11 / 본문 10pt(160%) 좌우 들여쓰기, 각주선 전체폭 (12/29 본문 9→10pt)
\newsavebox{\cbnu@abstractbox}
\newenvironment{englishabstract}[1][\cbnu@engdate]{%
  \clearpage\restoregeometry% 차례에서 줄인 본문높이 복원
  \thispagestyle{empty}%  요약 쪽도 쪽번호 없음
  \setlength{\topskip}{10pt}%
  \phantomsection\addcontentsline{toc}{chapter}{\cbnu@tocfront{Abstract}}%
  \def\cbnu@abstractdate{#1}%
  \vspace*{1mm}% 글상자 상단 ≈ 42mm
  \noindent\begin{lrbox}{\cbnu@abstractbox}%
  \begin{minipage}[t][212mm][t]{\dimexpr\textwidth-2\fboxsep-2\fboxrule\relax}% 본문 10pt 확대분 수용(199→212mm)
  \singlespacing\rmfamily\setlength{\parindent}{0pt}%
  \begin{center}
    \vspace*{22mm}
    {\bfseries\fontsize{14pt}{22.4pt}\selectfont\spaceskip=0.55em\relax \cbnu@englishtitle\textsuperscript{*}\par}
    \vspace{6mm}
    {\itshape\fontsize{12pt}{16pt}\selectfont \cbnu@englishauthor\par}
    \vspace{9mm}
    {\itshape\fontsize{11pt}{17.6pt}\selectfont
      \cbnu@deptabstract\\ Graduate School, Chungbuk National University\\
      Cheongju, Korea\\ Supervised by Professor \cbnu@advisorenglish\par}
    \vspace{9mm}
    {\fontsize{11pt}{15pt}\selectfont Abstract}\par
  \end{center}
  \vspace{9mm}%
  % 본문 : 좌우 들여쓰기(테두리에 붙지 않게), 10pt(양식), 양끝맞춤
  \setlength{\leftskip}{15mm}\setlength{\rightskip}{20mm}%
  \fontsize{10pt}{16pt}\selectfont\noindent\ignorespaces
}{%
  \par\setlength{\leftskip}{0pt}\setlength{\rightskip}{0pt}%
  \vfill
  % 각주 : 전체폭 선 + 텍스트
  \noindent\rule{\linewidth}{0.4pt}\par\vspace{1.5mm}%
  {\fontsize{9pt}{14.4pt}\selectfont\noindent
    \textsuperscript{*}\,A thesis for the degree of \cbnu@levelen\ in \cbnu@abstractdate.\par}%
  \vspace{3.5mm}%
  \end{minipage}\end{lrbox}\usebox{\cbnu@abstractbox}}% 테두리 제거 (원래: \fbox{...})
\newcommand{\englishkeywords}[1]{%
  \par\vspace{7mm}\noindent
  {\fontsize{9pt}{14.4pt}\selectfont\textit{Keywords:}\ #1}\par}

%%------------------------- 참고문Z헌 / 부록 / 감사의 글 --------------------
% 참고문헌·감사의 글 : 차례 항목은 9pt 보통(장 항목 10pt 굵게가 아님, 실측)
\newcommand{\cbnu@plainchapter}[1]{%
  \clearpage\phantomsection\addcontentsline{toc}{chapter}{\cbnu@tocfront{#1}}%
  \chapter*{#1}}
\newcommand{\references}{\cbnu@plainchapter{참고문헌}}
\newcommand{\acknowledgements}{\cbnu@plainchapter{감사의 글}}

% 장* (번호없는 장)도 가운데 15pt 고딕으로
\titleformat{name=\chapter,numberless}[block]
  {\centering\sffamily\fontsize{15pt}{18pt}\selectfont}{}{0pt}{}
\titlespacing{name=\chapter,numberless}{0pt}{-7mm}{14mm}

\setcounter{secnumdepth}{3}
\setcounter{tocdepth}{2}
\endinput
