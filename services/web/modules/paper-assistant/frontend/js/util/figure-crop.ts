// Visual 편집기의 그림을 컴파일된 PDF 에서 잘라 보이기 위한 계산 (DOM·네트워크 없음: 단위 테스트 대상)
//  - figureSyncLines: 그림 원문에서 SyncTeX 로 물어볼 줄 (그림 안쪽 내용이 있는 줄만)
//  - parseLabelPages: output.aux 의 \newlabel{key}{{번호}{쪽}..} → 쪽
//  - figureCrop: SyncTeX 상자들 → 한 쪽 안의 잘라낼 사각형 (pt, 쪽 왼쪽 위가 원점)
//  - captionInText: 잘라낸 곳의 PDF 글에 "Fig. N" 이 있는지 (원고가 컴파일 뒤 바뀌어 줄이 어긋났는지 확인)

/** SyncTeX(sync/code) 가 돌려주는 상자. h = 왼쪽, v = 기준선(아래쪽), height = 기준선 위 높이 */
export type SyncBox = { page: number; h: number; v: number; width: number; height: number }

/** 쪽 안의 사각형 (pt, 왼쪽 위 원점, 아래로 갈수록 y 가 크다) */
export type Crop = { page: number; x0: number; y0: number; x1: number; y1: number }

/** 내용이 있는 줄: 그림·캡션·하위 그림 명령, 그림 파일 이름 */
const CONTENT_LINE =
  /\\(includegraphics|caption|subcaption|subfloat|subfigure|subcaptionbox|sidesubfloat|label|input|import|pgfimage|resizebox|scalebox|adjustbox|tikz|draftpanel|figurepanel|pathimage)\b|\.(pdf|png|jpe?g|eps|svg)\b|\\begin\{(subfigure|minipage|tikzpicture|tabular|overpic)\}/

const MAX_LINES = 24

const stripComment = (line: string) => line.replace(/(^|[^\\])%.*$/, '$1')

function closeBrace(text: string, at: number) {
  let depth = 0
  for (let i = at; i < text.length; i++) {
    const c = text[i]
    if (c === '\\') {
      i++
      continue
    }
    if (c === '{') depth++
    else if (c === '}' && --depth === 0) return i
  }
  return -1
}

/**
 * figure 환경 원문(첫 줄 \begin{figure}, 끝 줄 \end{figure}) → SyncTeX 로 물어볼 줄 번호(0부터, 원문 안 상대 줄).
 * \begin{figure} 줄과 \centering 같은 설정 줄은 SyncTeX 가 본문 글(그림이 놓이기 전 자리)을 돌려주므로 묻지 않는다.
 */
export function figureSyncLines(src: string): number[] {
  const lines = src.split('\n')
  const n = lines.length
  if (n <= 2) return Array.from({ length: n }, (_, i) => i)
  const out = new Set<number>()
  for (let i = 1; i < n - 1; i++) {
    if (CONTENT_LINE.test(stripComment(lines[i]))) out.add(i)
  }
  // 캡션이 여러 줄이면 그 줄 모두 (캡션 뒷줄의 글은 뒷 원문 줄에 기록된다)
  const at = src.search(/\\caption\s*(\[[^\]]*\])?\s*\{/)
  if (at >= 0) {
    const open = src.indexOf('{', at)
    const close = closeBrace(src, open)
    const first = src.slice(0, at).split('\n').length - 1
    const last = close < 0 ? first : src.slice(0, close).split('\n').length - 1
    for (let i = Math.max(1, first); i <= Math.min(last, n - 2); i++) out.add(i)
    // 캡션이 \end{figure} 줄에서 끝나면 그 줄도
    if (last === n - 1) out.add(n - 1)
  }
  if (!out.size) {
    for (let i = 1; i < n - 1; i++) {
      const t = stripComment(lines[i]).trim()
      if (t && !/^\\(centering|def|setlength|vspace|hspace|small|footnotesize)\b/.test(t)) out.add(i)
    }
  }
  return [...out].sort((a, b) => a - b).slice(0, MAX_LINES)
}

/** 여러 줄에 걸친 그림 명령(\paperfigure{..}{..}{..}) 원문 → 모든 줄 */
export function macroSyncLines(raw: string): number[] {
  const n = raw.split('\n').length
  return Array.from({ length: Math.min(n, MAX_LINES) }, (_, i) => i)
}

/** output.aux 의 \newlabel{key}{{번호}{쪽}...} → key → 쪽 */
export function parseLabelPages(aux: string) {
  const pages = new Map<string, number>()
  const re = /\\newlabel\{([^}]+)\}\{/g
  let m: RegExpExecArray | null
  while ((m = re.exec(aux))) {
    let i = m.index + m[0].length
    if (aux[i] !== '{') continue
    const e1 = closeBrace(aux, i)
    if (e1 < 0) continue
    i = e1 + 1
    if (aux[i] !== '{') continue
    const e2 = closeBrace(aux, i)
    if (e2 < 0) continue
    const page = parseInt(aux.slice(i + 1, e2).replace(/[{}]/g, ''), 10)
    if (Number.isFinite(page)) pages.set(m[1].trim(), page)
  }
  return pages
}

/** 기준선 아래 글자 내림(depth) 몫과 둘레 여백 (pt). 아래는 바로 밑 본문 줄 글자 머리가 들어오지 않게 좁게 */
const DEPTH = 2.5
const PAD = 3
const PAD_BOTTOM = 0.5
/** 같은 그림으로 묶을 상자 사이 거리 (pt). 틀 상자끼리는 그림 안 \vspace·범례 줄 몫까지 넉넉히 */
const GAP_Y = 10
const GAP_Y_FRAME = 40
const GAP_X = 36
/** 이보다 낮은 상자는 글 한 줄 */
const LINE_HEIGHT = 20
/** 틀과 같은 폭·왼쪽으로 볼 차이 (pt, 넘친 상자 몫) */
const FRAME_TOL = 3

type R = { x0: number; y0: number; x1: number; y1: number }
const area = (r: R) => (r.x1 - r.x0) * (r.y1 - r.y0)

/**
 * SyncTeX 상자들 → 그림 자리.
 *  - 쪽: aux 의 라벨 쪽(preferPage)에 상자가 있으면 그 쪽, 아니면 상자 넓이가 가장 큰 쪽
 *  - 틀: 가장 넓은 한 줄 상자(캡션 줄)와 왼쪽·폭이 같은 상자들 (float vbox + 캡션 줄)
 *  - 가장 큰 상자(그림 몸통)에서 시작해 가까이 붙은 상자만 합친다 (멀리 떨어진 본문 글은 뺀다)
 * 그림 둘레의 빈 곳은 그린 뒤 contentBounds 로 한 번 더 걷어낸다.
 */
export function figureCrop(boxes: SyncBox[], preferPage?: number | null): Crop | null {
  const valid = boxes.filter(
    b =>
      [b.page, b.h, b.v, b.width, b.height].every(Number.isFinite) && b.width > 0.5 && b.height > 0.5
  )
  if (!valid.length) return null
  let page: number
  if (preferPage != null && valid.some(b => b.page === preferPage)) page = preferPage
  else {
    const byPage = new Map<number, number>()
    for (const b of valid) byPage.set(b.page, (byPage.get(b.page) || 0) + b.width * b.height)
    page = [...byPage].sort((a, b) => b[1] - a[1])[0][0]
  }
  const onPage = valid.filter(b => b.page === page)
  // 그림 틀: 가장 넓은 한 줄 상자(캡션 줄 = \hsize 폭)와 왼쪽·폭이 같은 상자들(float 의 vbox, 캡션 줄들).
  // 그림 안쪽 상자는 그림 원래 크기·\rlap 따위로 실제보다 크게 기록되기도 해서(옆 단·위 캡션까지 덮는다) 쓰지 않는다
  const lineBoxes = onPage.filter(b => b.height < LINE_HEIGHT)
  let pick = onPage
  let gapLimit = GAP_Y
  let clipX: [number, number] | null = null
  if (lineBoxes.length) {
    const widest = lineBoxes.reduce((a, b) => (b.width > a.width ? b : a))
    const frame = onPage.filter(
      b => Math.abs(b.width - widest.width) <= FRAME_TOL && Math.abs(b.h - widest.h) <= FRAME_TOL
    )
    if (frame.some(b => b.height >= LINE_HEIGHT)) {
      pick = frame
      gapLimit = GAP_Y_FRAME
    }
    // float 상자가 없으면 나머지 상자를 틀 폭 안으로 자른다 (그림 상자가 쪽 밖까지 크게 기록된 경우)
    else clipX = [widest.h, widest.h + widest.width]
  }
  const rects: R[] = pick
    .map(b => ({ x0: b.h, x1: b.h + b.width, y0: b.v - b.height, y1: b.v + DEPTH }))
    .map(r => (clipX ? { ...r, x0: Math.max(r.x0, clipX[0]), x1: Math.min(r.x1, clipX[1]) } : r))
    .filter(r => r.x1 > r.x0)
  if (!rects.length) return null
  rects.sort((a, b) => area(b) - area(a))
  const u = { ...rects[0] }
  const used = new Set([0])
  for (let grew = true; grew; ) {
    grew = false
    rects.forEach((r, i) => {
      if (used.has(i)) return
      const gapY = Math.max(r.y0 - u.y1, u.y0 - r.y1, 0)
      const gapX = Math.max(r.x0 - u.x1, u.x0 - r.x1, 0)
      if (gapY > gapLimit || gapX > GAP_X) return
      u.x0 = Math.min(u.x0, r.x0)
      u.y0 = Math.min(u.y0, r.y0)
      u.x1 = Math.max(u.x1, r.x1)
      u.y1 = Math.max(u.y1, r.y1)
      used.add(i)
      grew = true
    })
  }
  return {
    page,
    x0: Math.max(0, u.x0 - PAD),
    y0: Math.max(0, u.y0 - PAD),
    x1: u.x1 + PAD,
    y1: u.y1 + PAD_BOTTOM,
  }
}

/** PDF 글 조각(PDF.js textContent 의 str 과 transform[4], transform[5]) → 사각형 안의 글 */
export function textInCrop(
  items: { str: string; transform: number[] }[],
  viewBox: number[],
  crop: Crop
) {
  return items
    .filter(it => {
      const x = it.transform[4] - viewBox[0]
      const y = viewBox[3] - it.transform[5]
      return x >= crop.x0 - 1 && x <= crop.x1 && y >= crop.y0 && y <= crop.y1 + 1
    })
    .map(it => it.str)
    .join(' ')
}

/** 글에 "Fig. 3" / "Figure 3" 이 있는지 (번호 뒤에 다른 숫자가 이어지면 아니다) */
export function captionInText(text: string, number: string) {
  const n = number.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`Fig(?:ure|\\.)?\\s*${n}(?![0-9A-Za-z])`, 'i').test(text.replace(/\s+/g, ' '))
}

/**
 * RGBA 픽셀(가로 w, 세로 h)에서 흰 바탕이 아닌 부분의 경계 (픽셀, x1·y1 은 끝 다음).
 * 모두 흰색이면 null.
 */
export function contentBounds(data: ArrayLike<number>, w: number, h: number, white = 245) {
  let x0 = w
  let y0 = h
  let x1 = -1
  let y1 = -1
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      if (data[i + 3] > 16 && (data[i] < white || data[i + 1] < white || data[i + 2] < white)) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
    }
  }
  return x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 }
}

/** 빈 곳을 걷어낸 사각형: 내용 경계(쪽 pt)에 여백을 두르되 원래 사각형 밖으로는 넓히지 않는다 */
export function trimCrop(crop: Crop, content: { x0: number; y0: number; x1: number; y1: number }): Crop {
  const c = {
    page: crop.page,
    x0: Math.max(crop.x0, content.x0 - PAD),
    y0: Math.max(crop.y0, content.y0 - PAD),
    x1: Math.min(crop.x1, content.x1 + PAD),
    y1: Math.min(crop.y1, content.y1 + PAD_BOTTOM),
  }
  return c.x1 - c.x0 > 4 && c.y1 - c.y0 > 4 ? c : crop
}

// ---- 그림이 실제로 그려진 자리 (PDF 연산 목록) ----

/** 쪽 안 사각형 (pt, 왼쪽 위 원점) */
export type Rect = { x0: number; y0: number; x1: number; y1: number }

type Matrix = [number, number, number, number, number, number]
const mul = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
]

/**
 * PDF.js 연산 목록(fnArray, argsArray) → 그림(이미지·그림 XObject)이 그려진 사각형들.
 * ops 는 PDF.js 의 OPS 상수 (save, restore, transform, paintImageXObject, paintInlineImageXObject,
 * paintImageMaskXObject, paintFormXObjectBegin, paintFormXObjectEnd, beginGroup). view = page.view
 */
export function paintedRects(
  fnArray: ArrayLike<number>,
  argsArray: ArrayLike<any>,
  ops: Record<string, number>,
  view: number[]
): Rect[] {
  const out: Rect[] = []
  let ctm: Matrix = [1, 0, 0, 1, 0, 0]
  const stack: Matrix[] = []
  const toRect = (m: Matrix, bx0: number, by0: number, bx1: number, by1: number) => {
    const pts = [
      [bx0, by0], [bx1, by0], [bx0, by1], [bx1, by1],
    ].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]])
    const xs = pts.map(p => p[0] - view[0])
    const ys = pts.map(p => view[3] - p[1])
    return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }
  }
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i]
    const args = argsArray[i]
    if (fn === ops.save) stack.push(ctm)
    else if (fn === ops.restore) ctm = stack.pop() ?? ctm
    else if (fn === ops.transform && args?.length >= 6) ctm = mul(ctm, args.slice(0, 6) as Matrix)
    else if (fn === ops.paintImageXObject || fn === ops.paintInlineImageXObject || fn === ops.paintImageMaskXObject) {
      out.push(toRect(ctm, 0, 0, 1, 1))
    } else if (fn === ops.paintFormXObjectBegin) {
      stack.push(ctm)
      const [matrix, bbox] = args || []
      if (Array.isArray(matrix) || ArrayBuffer.isView(matrix)) ctm = mul(ctm, Array.from(matrix as ArrayLike<number>).slice(0, 6) as Matrix)
      if (bbox && bbox.length >= 4) {
        const b = Array.from(bbox as ArrayLike<number>)
        out.push(toRect(ctm, b[0], b[1], b[2], b[3]))
      }
    } else if (fn === ops.beginGroup) {
      // PDF.js 5: 투명 그룹이 있는 그림(PDF 로 넣은 그림)은 위치(bbox·matrix)가 여기에 오고
      // 뒤따르는 paintFormXObjectBegin 의 인자는 [null, null] 이다
      const g = args?.[0]
      if (g?.bbox && g.bbox.length >= 4) {
        const m = g.matrix && g.matrix.length >= 6 ? mul(ctm, Array.from(g.matrix as ArrayLike<number>).slice(0, 6) as Matrix) : ctm
        const b = Array.from(g.bbox as ArrayLike<number>)
        out.push(toRect(m, b[0], b[1], b[2], b[3]))
      }
    } else if (fn === ops.paintFormXObjectEnd) ctm = stack.pop() ?? ctm
  }
  return out.filter(r => r.x1 - r.x0 > 1 && r.y1 - r.y0 > 1)
}

/**
 * SyncTeX 의 그림 상자는 그림 원래 크기(예: PNG 픽셀 수)로 기록되기도 한다 (1600×900 "pt").
 * 왼쪽 아래(h, v)가 실제로 그려진 그림의 왼쪽 아래와 같으면, 그 상자를 그려진 사각형으로 바꾼다
 * (상자가 쪽보다 크거나, 가로세로 비가 그려진 그림과 같을 때만). 쪽보다 큰데 맞는 그림이 없으면 버린다.
 */
export function fixImageBoxes(boxes: SyncBox[], pageW: number, pageH: number, painted: Rect[], page: number): SyncBox[] {
  const TOL = 4
  const out: SyncBox[] = []
  for (const b of boxes) {
    if (b.page !== page) {
      out.push(b)
      continue
    }
    const oversized = b.width > pageW || b.height > pageH || b.v - b.height < -TOL
    const hit = painted.find(r => Math.abs(r.x0 - b.h) <= TOL && Math.abs(r.y1 - b.v) <= TOL)
    const sameShape =
      hit && Math.abs(b.width / b.height - (hit.x1 - hit.x0) / (hit.y1 - hit.y0)) <= 0.02 * (b.width / b.height)
    if (hit && (oversized || sameShape)) {
      out.push({ page, h: hit.x0, v: hit.y1, width: hit.x1 - hit.x0, height: hit.y1 - hit.y0 })
    } else if (!oversized) out.push(b)
  }
  return out
}
