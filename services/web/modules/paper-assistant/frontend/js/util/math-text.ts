// 번역·원문 글의 수식($...$, \[...\])을 MathJax 로 그린다 (Overleaf 가 쓰는 것과 같은 MathJax).
import { loadMathJax } from '@/features/mathjax/load-mathjax'
import { ensureMathMacros } from './math-macros'

/** 원고 글에서 읽기에 방해되는 LaTeX 명령을 덜어 낸다 (수식은 남긴다) */
export function readableLatex(s: string, cite?: (keys: string[]) => string) {
  return s
    .replace(/\\[A-Za-z]*cite[A-Za-z]*\*?(?:\[[^\]]*\])*\{([^}]*)\}/g, (_, k: string) =>
      cite ? cite(k.split(',').map(x => x.trim())) : '[?]'
    )
    .replace(/~/g, ' ')
    .replace(/\\(?:textbf|textit|emph|texttt|textsc|underline)\{([^{}]*)\}/g, '$1')
    .replace(/\\(?:label)\{[^}]*\}/g, '')
}

/** el 의 글을 text 로 바꾸고 수식을 그린다 */
export async function setMathText(el: HTMLElement, text: string) {
  el.textContent = text
  if (!/\$|\\\(|\\\[/.test(text)) return
  try {
    const MathJax = await loadMathJax()
    await ensureMathMacros(MathJax)
    if (el.textContent !== text) return // 그 사이 다른 글로 바뀜
    await MathJax.typesetPromise([el])
    MathJax.typesetClear([el])
  } catch {
    // 수식을 못 그려도 글은 그대로 보인다
  }
}
