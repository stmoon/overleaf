# pandoc JSON(문서 변환 결과) → 한글 hwpx. pypandoc-hwpx(MIT) 를 쓴다.
# pypandoc-hwpx 는 입력을 늘 pandoc 으로 다시 읽으므로, JSON 입력이면 그 내용을 그대로 넘기게 한다.
import sys

import pypandoc

_convert_file = pypandoc.convert_file


def _convert(path, to, *args, **kwargs):
    if str(path).endswith('.json') and to == 'json':
        with open(path, encoding='utf-8') as f:
            return f.read()
    return _convert_file(path, to, *args, **kwargs)


pypandoc.convert_file = _convert

from pypandoc_hwpx import cli  # noqa: E402

if __name__ == '__main__':
    sys.exit(cli.main())
