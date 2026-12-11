// 번역문의 그림·표·식·절 번호를 실제 컴파일 번호로 바꾼다.
// 모델은 \ref{fig:4} 의 실제 번호(예: 6)를 모르므로 라벨 이름 "4" 를 번호처럼 쓰거나([fig:4], 그림 4)
// 아무 번호나 짐작한다. 원문 문장의 \ref 들과 output.aux 의 \newlabel 로 바로잡는다.
import { refLabelFor } from '../extensions/paper-visual'

const REF_RE = /\\(ref|eqref|autoref|cref|Cref|pageref)\*?\{([^}]+)\}/g

// 라벨 앞머리(fig:, tab: …) → 번역에서 그 번호 앞에 오는 말
const KIND_WORDS: Record<string, string> = {
  fig: '그림|Fig\\.?|Figure',
  tab: '표|Table',
  eq: '수식|식|Eq\\.?|Equation',
  alg: '알고리즘|Algorithm',
  sec: '절|장|Section',
  app: '부록|Appendix',
}
const ANY_WORDS = Object.values(KIND_WORDS).join('|')
// "3절", "IV-C절" 처럼 번호 뒤에 붙는 말
const AFTER_WORDS = '절|장'
const NUM = '[0-9]+(?:\\.[0-9]+)*|[IVX]+(?:-[A-Z](?:\\.[0-9]+)?)?|[A-Z](?:\\.[0-9]+)?'

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

type Ref = { command: string; key: string; n: string }

function refsOf(source: string): Ref[] {
  const out: Ref[] = []
  for (const m of source.matchAll(REF_RE)) {
    for (const raw of m[2].split(',')) {
      const key = raw.trim()
      const n = refLabelFor('\\ref', key)
      if (key && n && n !== '??') out.push({ command: m[1], key, n })
    }
  }
  return out
}

/** 숫자로 끝나는 번호 뒤 조사(은/는, 이/가, 을/를, 과/와, 으로/로)를 그 번호 읽기에 맞춘다 */
function fixParticle(text: string, at: number, n: string) {
  const last = n.replace(/\)$/, '').match(/[0-9]$/)?.[0]
  if (!last) return text
  const batchim = '013678'.includes(last) // 영·일·삼·육·칠·팔
  const rieul = '178'.includes(last) // 일·칠·팔: "로"
  const rest = text.slice(at)
  const pairs: [RegExp, string][] = [
    [/^(은|는)(?![가-힣])/, batchim ? '은' : '는'],
    [/^(이|가)(?![가-힣])/, batchim ? '이' : '가'],
    [/^(을|를)(?![가-힣])/, batchim ? '을' : '를'],
    [/^(과|와)(?![가-힣])/, batchim ? '과' : '와'],
    [/^(으로|로)(?![가-힣])/, batchim && !rieul ? '으로' : '로'],
  ]
  for (const [re, word] of pairs) {
    if (re.test(rest)) return text.slice(0, at) + rest.replace(re, word)
  }
  return text
}

/** 원문 문장(LaTeX)과 그 번역 → 그림·표·식·절 번호를 실제 번호로 바꾼 번역 */
export function withRealRefs(source: string, tr: string): string {
  if (!tr || !source.includes('\\')) return tr
  const refs = refsOf(source)
  if (!refs.length) return tr
  const slots: string[] = []
  const put = (s: string) => `\u0001${slots.push(s) - 1}\u0001`
  let out = tr
  const left: Ref[] = []

  for (const r of refs) {
    // 라벨을 그대로 쓴 경우: [fig:4] → 6, (eq:speed) → (3), fm\_speed → 3
    // 라벨 꼬리가 글자 이름이면(fm_speed, 3pass) 꼬리만 쓴 것도 찾는다
    const tailName = r.key.includes(':') ? r.key.split(':').pop() || '' : ''
    const names = [r.key, ...(/[A-Za-z]/.test(tailName) && tailName.length >= 3 ? [tailName] : [])]
    const value = r.command === 'eqref' ? `(${r.n})` : r.n
    const forms: [RegExp, string][] = []
    for (const name of names) {
      const k = esc(name).replace(/_/g, '\\\\?_')
      forms.push(
        [new RegExp(`\\[\\s*${k}\\s*\\]`), r.n],
        [new RegExp(`\\(\\s*${k}\\s*\\)`), `(${r.n})`],
        [new RegExp(`(?<![A-Za-z0-9_:])${k}(?![A-Za-z0-9_])`), value]
      )
    }
    let done = false
    for (const [re, v] of forms) {
      if (re.test(out)) {
        out = out.replace(re, () => put(v))
        done = true
        break
      }
    }
    if (done) continue
    // 라벨 꼬리를 번호처럼 쓴 경우: \ref{fig:4} → "그림 4", \eqref{eq:2} → "식 (2)", \ref{sec:3} → "3절"
    const kind = r.key.includes(':') ? r.key.split(':')[0].toLowerCase() : ''
    const tail = r.key.split(':').pop() || ''
    const words = KIND_WORDS[kind] || ANY_WORDS
    if (/^[A-Za-z0-9.-]+$/.test(tail)) {
      const t = esc(tail)
      const before = new RegExp(`(${words})(\\s*)(\\(?)\\s*${t}\\s*(\\)?)(?![0-9A-Za-z])`)
      const after = new RegExp(`(?<![0-9A-Za-z.\\u0001-])${t}(\\s*)(${AFTER_WORDS})`)
      if (before.test(out)) {
        out = out.replace(before, (_m, w, sp, a, b) => `${w}${sp || ' '}${a}${put(r.n)}${b}`)
        continue
      }
      if ((kind === 'sec' || !kind) && after.test(out)) {
        out = out.replace(after, (_m, sp, w) => `${put(r.n)}${sp}${w}`)
        continue
      }
    }
    left.push(r)
  }

  // 남은 것: 모델이 짐작한 번호를 순서대로 맞춘다 (남은 \ref 수와 번호 자리 수가 같을 때만)
  if (left.length) {
    const spot = new RegExp(
      `(?:(${ANY_WORDS})(\\s*)(\\(?)(${NUM})(\\)?)(?![0-9A-Za-z]))|(?:(?<![0-9A-Za-z.\\u0001-])(${NUM})(\\s*)(${AFTER_WORDS}))`,
      'g'
    )
    const found = [...out.matchAll(spot)]
    if (found.length === left.length) {
      let i = 0
      out = out.replace(spot, (_m, w, sp, a, _n, b, n2, sp2, w2) => {
        const value = put(left[i++].n)
        return w != null ? `${w}${sp || ' '}${a || ''}${value}${b || ''}` : `${value}${sp2}${w2}`
      })
    }
  }

  // 자리표시를 실제 번호로, 뒤 조사도 그 번호에 맞게
  let result = ''
  let rest = out
  for (;;) {
    const m = rest.match(/\u0001(\d+)\u0001/)
    if (!m || m.index == null) break
    const value = slots[Number(m[1])]
    result += rest.slice(0, m.index) + value
    rest = rest.slice(m.index + m[0].length)
    const fixed = fixParticle(value + rest, value.length, value)
    rest = fixed.slice(value.length)
  }
  return result + rest
}
