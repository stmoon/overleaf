#!/bin/sh
# md2tex.sh INPUT.md OUTPUT.tex
#
# 마크다운 논문을 저널 양식 LaTeX 로 변환한다. CLSI(컴파일 서버)와 git-service
# (latexdiff)가 같은 스크립트를 쓰므로, 변환 규칙은 여기 한 곳에만 둔다.
#
# 저널은 문서 맨 위 YAML 의  journal:  값으로 고른다.
#   ieee-access (기본) | ieee-sensors | mdpi-drones
# 환경변수 PAPER_TEMPLATES_DIR, PAPER_FILTERS_DIR 로 위치를 바꿀 수 있다.
set -eu

if [ "$#" -ne 2 ]; then
  echo "usage: md2tex.sh INPUT.md OUTPUT.tex" >&2
  exit 2
fi
INPUT=$1
OUTPUT=$2

HERE=$(cd "$(dirname "$0")/.." && pwd)
TEMPLATES=${PAPER_TEMPLATES_DIR:-$HERE/templates}
FILTERS=${PAPER_FILTERS_DIR:-$HERE/filters}
PANDOC=${PANDOC:-pandoc}
DEFAULT_JOURNAL=${PAPER_DEFAULT_JOURNAL:-ieee-access}

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

FROM='markdown+raw_tex+tex_math_dollars+pipe_tables+grid_tables+citations+yaml_metadata_block+implicit_figures+link_attributes-auto_identifiers'

# YAML 의 journal 값만 뽑아낸다
printf '%s' '$journal$' > "$TMP/journal.plain"
JOURNAL=$("$PANDOC" --quiet -f "$FROM" -t plain --template="$TMP/journal.plain" "$INPUT" | tr -d '[:space:]')
[ -n "$JOURNAL" ] || JOURNAL=$DEFAULT_JOURNAL

case "$JOURNAL" in
  *[!a-z0-9-]*)
    echo "md2tex: 잘못된 journal 값: $JOURNAL" >&2
    exit 1
    ;;
esac

TEMPLATE="$TEMPLATES/$JOURNAL.latex"
if [ ! -f "$TEMPLATE" ]; then
  echo "md2tex: 지원하지 않는 저널 양식입니다: $JOURNAL" >&2
  echo "md2tex: 사용 가능: $(cd "$TEMPLATES" && ls *.latex | sed -n 's/\.latex$//p' | grep -v -e '^support$' -e '^bibliography$' | tr '\n' ' ')" >&2
  exit 1
fi

"$PANDOC" "$INPUT" \
  -f "$FROM" \
  -t latex \
  --standalone \
  --template="$TEMPLATE" \
  --lua-filter="$FILTERS/paper.lua" \
  --wrap=preserve \
  --resource-path="$(dirname "$INPUT")" \
  -o "$OUTPUT"
