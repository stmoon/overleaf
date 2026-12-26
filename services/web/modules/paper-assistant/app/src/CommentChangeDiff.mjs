// 코멘트 뒤 변경 계산 (외부 의존 없음: 단위 테스트용으로 분리)
const CONTEXT = 400 // 코멘트 앞뒤로 볼 글자 수의 한도 (문장 끝에서 자른다)

/** 시각 ts(ms) 에 이 프로젝트의 히스토리 판. updates 는 최신부터 (fromV, toV, meta.end_ts) */
export function versionAt(updates, ts) {
  let earliest = null
  for (const u of updates) {
    if (u.meta.end_ts <= ts) return u.toV
    earliest = u.fromV
  }
  return earliest // 코멘트가 모든 기록보다 앞이면 가장 처음 판
}

/**
 * 차이(diff: {u}|{i}|{d} 조각, 지금 글 기준)에서 지금 글의 [from, to) 를 둘러싼 문장들만 잘라 낸다.
 * 돌려주는 segments 의 t: u(그대로) i(새로 넣음) d(지움)
 */
export function extractChange(diff, from, to, context = CONTEXT) {
  const now = diff.filter(p => p.d == null).map(p => p.u ?? p.i).join('')
  // 앞뒤로 문장 끝(. ? ! 뒤 빈칸)이나 빈 줄까지, 한도 안에서 넓힌다
  let a = Math.max(0, from - context)
  const before = now.slice(a, from)
  const cut = Math.max(before.lastIndexOf('\n\n'), ...['. ', '? ', '! ', '.\n'].map(s => before.lastIndexOf(s)))
  if (cut >= 0) a += cut + 2
  let b = Math.min(now.length, to + context)
  const after = now.slice(to, b)
  const ends = ['\n\n', '. ', '? ', '! ', '.\n'].map(s => after.indexOf(s)).filter(i => i >= 0)
  if (ends.length) b = to + Math.min(...ends) + 1
  const segments = []
  const users = new Set()
  let last = 0
  const push = (t, s, meta) => {
    if (!s) return
    const prev = segments[segments.length - 1]
    if (prev && prev.t === t) prev.s += s
    else segments.push({ t, s })
    if (t !== 'u' && meta) {
      for (const u of meta.users || []) users.add(String(u?.id ?? u))
      last = Math.max(last, meta.end_ts || 0)
    }
  }
  let pos = 0
  for (const p of diff) {
    if (p.d != null) {
      if (pos >= a && pos <= b) push('d', p.d, p.meta)
      continue
    }
    const s = p.u ?? p.i
    const s0 = Math.max(a, pos)
    const s1 = Math.min(b, pos + s.length)
    if (s1 > s0) push(p.u != null ? 'u' : 'i', s.slice(s0 - pos, s1 - pos), p.meta)
    pos += s.length
  }
  return {
    changed: segments.some(s => s.t !== 'u'),
    segments,
    users: [...users],
    lastChange: last || null,
  }
}
