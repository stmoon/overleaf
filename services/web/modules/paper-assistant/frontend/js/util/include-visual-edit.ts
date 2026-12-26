// \input 한 파일의 문단을 Visual 화면 그대로 고치기.
// 문단 원문을 "글"과 "덩어리"(명령·수식·중괄호·주석·환경)로 나눈다. 글은 그대로 고칠 수 있고,
// 덩어리는 한 덩이로 보여 주어(고칠 수 없음, 지우기는 됨) LaTeX 가 깨지지 않게 한다.
// 저장할 때는 바뀐 글만 LaTeX 특수 문자를 이스케이프해 넣고, 바뀌지 않은 글·덩어리는 원문 그대로 둔다.

export type Token = { kind: 'text' | 'atom'; src: string }

const SPECIAL = new Set(['\\', '$', '{', '}', '%', '~'])

function matchClose(text: string, at: number, open: string, close: string) {
  let depth = 0
  for (let i = at; i < text.length; i++) {
    const c = text[i]
    if (c === '\\') {
      i++
      continue
    }
    if (c === open) depth++
    else if (c === close && --depth === 0) return i
  }
  return -1
}

/** 명령 뒤의 [옵션]·{인자} 들의 끝 */
function argsEnd(text: string, i: number) {
  for (;;) {
    let j = i
    while (text[j] === ' ' && (text[j + 1] === '{' || text[j + 1] === '[')) j++
    if (text[j] === '{' || text[j] === '[') {
      const e = text[j] === '{' ? matchClose(text, j, '{', '}') : matchClose(text, j, '[', ']')
      if (e < 0) return i
      i = e + 1
    } else return i
  }
}

export function tokenize(src: string): Token[] {
  const out: Token[] = []
  let text = ''
  const atom = (s: string) => {
    if (text) out.push({ kind: 'text', src: text })
    text = ''
    out.push({ kind: 'atom', src: s })
  }
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (!SPECIAL.has(c)) {
      text += c
      i++
      continue
    }
    let end = i + 1
    if (c === '%') {
      const nl = src.indexOf('\n', i)
      end = nl < 0 ? src.length : nl + 1
    } else if (c === '$') {
      const dbl = src[i + 1] === '$'
      const close = src.indexOf(dbl ? '$$' : '$', i + (dbl ? 2 : 1))
      end = close < 0 ? src.length : close + (dbl ? 2 : 1)
    } else if (c === '{') {
      const e = matchClose(src, i, '{', '}')
      end = e < 0 ? src.length : e + 1
    } else if (c === '\\') {
      const name = src.slice(i + 1).match(/^[A-Za-z@]+\*?/)?.[0]
      if (!name) {
        // \\ \% \& \( \[ 같은 한 글자 명령
        const n = src[i + 1]
        if (n === '(' || n === '[') {
          const close = src.indexOf(n === '(' ? '\\)' : '\\]', i + 2)
          end = close < 0 ? src.length : close + 2
        } else end = Math.min(src.length, i + 2)
      } else if (name === 'begin') {
        const env = src.slice(i).match(/^\\begin\{([^}]+)\}/)?.[1]
        const stop = env ? src.indexOf(`\\end{${env}}`, i) : -1
        end = stop < 0 ? argsEnd(src, i + 6) : stop + `\\end{${env}}`.length
      } else {
        end = argsEnd(src, i + 1 + name.length)
      }
    }
    atom(src.slice(i, end))
    i = end
  }
  if (text) out.push({ kind: 'text', src: text })
  return out
}

/** 글 토큰이 화면에 보이는 모양 (줄바꿈은 빈칸) */
export const shownText = (s: string) => s.replace(/\s*\n\s*/g, ' ')

const ESCAPES: Record<string, string> = {
  '\\': '\\textbackslash{}',
  '%': '\\%',
  '&': '\\&',
  '#': '\\#',
  _: '\\_',
  $: '\\$',
  '{': '\\{',
  '}': '\\}',
  '~': '\\textasciitilde{}',
  '^': '\\^{}',
}

export const escapeText = (s: string) =>
  s.replace(/ /g, ' ').replace(/[\\%&#_${}~^]/g, ch => ESCAPES[ch])

/** 고친 결과(글과 덩어리 번호의 차례)를 원문으로. 바뀌지 않은 글은 원문(줄바꿈 포함) 그대로 */
export type Edited = ({ kind: 'text'; value: string } | { kind: 'atom'; index: number })[]

export function serialize(tokens: Token[], edited: Edited): string {
  // 원래 덩어리 사이의 글: before[k] = k 번째 덩어리 앞의 글 원문 (마지막은 끝 글)
  const atomIdx = tokens.map((t, i) => (t.kind === 'atom' ? i : -1)).filter(i => i >= 0)
  const gapText = (fromTok: number, toTok: number) =>
    tokens
      .slice(fromTok, toTok)
      .filter(t => t.kind === 'text')
      .map(t => t.src)
      .join('')
  let out = ''
  let prevAtom = -1 // 직전에 나온 덩어리의 토큰 번호
  const flush = (value: string, nextAtom: number) => {
    // 원래 같은 두 덩어리 사이에 있던 글과 보이는 모양이 같으면 원문을 쓴다
    const orig = gapText(prevAtom + 1, nextAtom < 0 ? tokens.length : nextAtom)
    const norm = (s: string) => s.replace(/ /g, ' ').replace(/\s+/g, ' ')
    out += norm(value) === norm(shownText(orig)) ? orig : escapeText(value)
  }
  let pending: string | null = null
  for (const e of edited) {
    if (e.kind === 'text') {
      pending = (pending ?? '') + e.value
      continue
    }
    const tok = atomIdx.includes(e.index) ? e.index : -1
    if (tok < 0) continue
    if (pending != null) flush(pending, tok) // 사이 글이 없으면(모두 지웠으면) 아무것도 넣지 않는다
    pending = null
    out += tokens[tok].src
    prevAtom = tok
  }
  if (pending != null) flush(pending, -1)
  return out
}
