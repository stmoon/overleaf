// 원고가 한글로 쓰였는지 본다. 한글 원고면 "한글로 바꿔 보기"(영문/한글 탭, 한글 PDF 자동 생성)가 필요 없다.
// 주석·LaTeX 명령·수식을 빼고 남은 글자에서 한글 음절이 로마자 글자의 15% 를 넘으면 한글 원고로 본다
// (한글 한 음절이 영어 몇 글자 몫이고, 한글 논문에도 영어 용어가 섞이므로 비율을 낮게 잡는다).

const SOURCE = /\.(tex|md|markdown|txt)$/i

export function proseOf(text) {
  return String(text)
    .replace(/(^|[^\\])%.*$/gm, '$1') // 주석
    .replace(/\$\$[\s\S]*?\$\$|\$[^$\n]*\$/g, ' ') // 수식
    .replace(/\\(begin|end|label|ref|eqref|cite\w*|includegraphics|input|include|usepackage|documentclass|bibliography\w*)\s*(\[[^\]]*\])?\s*\{[^}]*\}/g, ' ')
    .replace(/\\[a-zA-Z@]+\*?/g, ' ') // 남은 명령 이름
}

export function isKoreanText(text) {
  const prose = proseOf(text)
  const hangul = (prose.match(/[가-힣]/g) || []).length
  const latin = (prose.match(/[A-Za-z]/g) || []).length
  return hangul >= 20 && hangul > latin * 0.15
}

/** docs: { '/path': { lines: [...] } } (ProjectEntityHandler.getAllDocs 모양) */
export function isKoreanManuscript(docs) {
  const text = Object.entries(docs || {})
    .filter(([path]) => SOURCE.test(path) && path !== '/reading.md')
    .map(([, d]) => (d?.lines || []).join('\n'))
    .join('\n')
  return isKoreanText(text)
}
