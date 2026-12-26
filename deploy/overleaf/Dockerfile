# syntax=docker/dockerfile:1
# ------------------------------------------------------------------
# 마크다운 논문 작성용 Overleaf 이미지
#
# 1단계(build.sh)에서 이 저장소의 소스(수정한 web·clsi 포함)로 공식 CE 이미지를
# 만든 뒤, 그 위에 Pandoc·저널 템플릿·TeX 패키지를 얹는다.
# 빌드 컨텍스트는 deploy/overleaf, 저장소의 paper/ 는 이름 있는 컨텍스트로 넘긴다:
#   docker build --build-context paper=paper -t paper/overleaf deploy/overleaf
# ------------------------------------------------------------------
ARG OVERLEAF_CE_IMAGE=paper/overleaf-ce:latest
FROM ${OVERLEAF_CE_IMAGE}

# Pandoc — 배포판 패키지는 버전이 오래되어 공식 릴리스를 고정해 설치한다
ARG PANDOC_VERSION=3.6.4
RUN arch="$(dpkg --print-architecture)" \
 && wget -q -O /tmp/pandoc.deb \
      "https://github.com/jgm/pandoc/releases/download/${PANDOC_VERSION}/pandoc-${PANDOC_VERSION}-1-${arch}.deb" \
 && dpkg -i /tmp/pandoc.deb \
 && rm /tmp/pandoc.deb \
 && pandoc --version | head -1

# 파일 > 변환 의 한글(hwpx): pypandoc-hwpx(MIT) 가 pandoc 결과를 hwpx 로 쓴다. Pillow 는 그림 크기 읽기용
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3-pip python3-pil \
 && pip3 install --no-cache-dir --break-system-packages pypandoc==1.15 pypandoc-hwpx==0.1.1 \
 && python3 -c "import pypandoc_hwpx" \
 && rm -rf /var/lib/apt/lists/*

# TeX Live 보강 — 기본 이미지는 scheme-basic 이라 저널 양식에 필요한 패키지가 없다.
# IEEEtran(collection-publishers), MDPI 클래스가 쓰는 패키지(collection-latexextra),
# 한글(collection-langkorean: kotex·은/나눔 글꼴, xelatex·lualatex 용 xetexko·luatexko) 등.
# 용량을 줄이려면 --build-arg TEXLIVE_COLLECTIONS="..." 로 조정.
ARG TEXLIVE_COLLECTIONS="collection-latexrecommended collection-latexextra collection-publishers collection-fontsrecommended collection-mathscience collection-plaingeneric collection-langkorean xetexko luatexko"
ARG TEXLIVE_MIRROR=
RUN if [ -n "${TEXLIVE_MIRROR}" ]; then tlmgr option repository "${TEXLIVE_MIRROR}"; fi \
 && tlmgr update --self \
 && tlmgr install ${TEXLIVE_COLLECTIONS} \
 && tlmgr path add \
 && rm -rf /usr/local/texlive/*/tlpkg/backups/* /tmp/*

# 출판사 배포 클래스(ieeeaccess.cls, ieeecolor.cls + Sensors.sty, MDPI Definitions/ 등)는
# deploy/overleaf/texmf/ 에 넣으면 이미지에 포함된다. 없으면 템플릿이 IEEEtran/article 로 대체한다.
COPY texmf/ /usr/local/texlive/texmf-local/tex/latex/paper/
RUN mktexlsr

# 마크다운 → LaTeX 변환 스크립트·저널 템플릿·필터
COPY --from=paper . /paper/
RUN chmod +x /paper/bin/md2tex.sh
ENV MD2TEX_PATH=/paper/bin/md2tex.sh

# 설정 덮어쓰기 (AI·Git 서비스 주소, 새 논문 메뉴)
COPY paper-settings.js /etc/overleaf/paper-settings.js
COPY upload-size.sh /etc/my_init.d/201_paper_upload_size.sh
RUN chmod +x /etc/my_init.d/201_paper_upload_size.sh
ENV OVERLEAF_CONFIG=/etc/overleaf/paper-settings.js
