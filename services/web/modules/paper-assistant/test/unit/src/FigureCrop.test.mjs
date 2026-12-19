import { describe, expect, it } from 'vitest'
import {
  captionInText,
  contentBounds,
  figureCrop,
  figureSyncLines,
  macroSyncLines,
  parseLabelPages,
  textInCrop,
  trimCrop,
} from '../../../frontend/js/util/figure-crop.ts'

// APTO main.tex 의 Fig. 3 (figure*, \draftpanel 세 개)
const FIG3 = [
  '\\begin{figure*}[tp]',
  '\\centering',
  '\\def\\xfigwd{\\textwidth}',
  '\\setlength{\\draftfigurewidth}{0.95\\textwidth}',
  '\\draftpanel[c]{Terrain and obstacle layers}{fig:2a}{0.332583}{0.433153}{%',
  '  \\includegraphics[width=0.332583\\draftfigurewidth]{fig02a.pdf}}\\hspace{.015\\draftfigurewidth}%',
  '\\draftpanel[c]{Clearance}{fig:2b}{0.392383}{0.433153}{%',
  '  \\includegraphics[width=0.392383\\draftfigurewidth]{fig02b.pdf}}',
  '\\caption{Separate terrain and obstacle representation.}\\label{fig:2}',
  '\\end{figure*}',
].join('\n')

// 같은 그림에 대한 실제 SyncTeX 출력 (APTO 7쪽) + 본문 글(6쪽, \begin{figure*} 줄의 몫)
const BOXES = [
  { page: 6, h: 50.4, v: 438.18, width: 248.4, height: 9.17 },
  { page: 7, h: 80.89, v: 296.3, width: 161.51, height: 224.3 },
  { page: 7, h: 50.4, v: 296.3, width: 511.2, height: 236.3 },
  { page: 7, h: 249.69, v: 277.59, width: 189.87, height: 200.83 },
  { page: 7, h: 50.4, v: 308.65, width: 511.49, height: 11.74 },
  { page: 7, h: 50.4, v: 318.61, width: 511.2, height: 7.35 },
  // 폭 0 인 상자(머리말 자리)는 버린다
  { page: 7, h: 531.1, v: 72, width: 0, height: 12 },
]

describe('figure-crop: SyncTeX 로 물어볼 줄', function () {
  it('\\begin·\\centering·\\def 줄은 빼고 그림·캡션 줄만', function () {
    expect(figureSyncLines(FIG3)).toEqual([4, 5, 6, 7, 8])
  })

  it('여러 줄 캡션은 그 줄을 모두 묻는다', function () {
    const src = '\\begin{figure}\n\\includegraphics{a.png}\n\\caption{one\ntwo\nthree}\n\\end{figure}'
    expect(figureSyncLines(src)).toEqual([1, 2, 3, 4])
  })

  it('한 줄짜리 그림은 그 줄', function () {
    expect(figureSyncLines('\\begin{figure}\\includegraphics{a.png}\\end{figure}')).toEqual([0])
  })

  it('그림 명령은 모든 줄', function () {
    expect(macroSyncLines('\\paperfigure{a.pdf}\n{cap}\n{fig:4}')).toEqual([0, 1, 2])
  })
})

describe('figure-crop: aux 의 라벨 쪽', function () {
  it('\\newlabel 둘째 인자가 쪽', function () {
    const aux =
      '\\newlabel{fig:2a}{{3a}{7}{}{subfigure.3.1}{}}\n' +
      '\\newlabel{fig:2}{{3}{7}{Separate {terrain} $\\mathbf p$}{figure.3}{}}\n' +
      '\\newlabel{sec:x}{{\\relax II-A}{{3}}}\n'
    const pages = parseLabelPages(aux)
    expect(pages.get('fig:2')).toBe(7)
    expect(pages.get('fig:2a')).toBe(7)
    expect(pages.get('sec:x')).toBe(3)
  })
})

describe('figure-crop: 상자 합치기', function () {
  it('라벨 쪽의 그림 몸통과 캡션 줄을 합치고 다른 쪽 본문은 뺀다', function () {
    const c = figureCrop(BOXES, 7)
    expect(c.page).toBe(7)
    expect(c.x0).toBeCloseTo(47.4, 1)
    expect(c.x1).toBeCloseTo(50.4 + 511.49 + 3, 1)
    expect(c.y0).toBeCloseTo(296.3 - 236.3 - 3, 1) // 그림 위
    expect(c.y1).toBeCloseTo(318.61 + 2.5 + 0.5, 1) // 캡션 끝줄 아래 (본문 줄 머리가 들어오지 않게 좁게)
  })

  it('라벨 쪽을 모르면 넓이가 가장 큰 쪽', function () {
    expect(figureCrop(BOXES, null).page).toBe(7)
    // 라벨 쪽에 상자가 없으면 그 쪽은 무시한다
    expect(figureCrop(BOXES, 12).page).toBe(7)
  })

  it('같은 쪽이라도 멀리 떨어진 본문 줄은 합치지 않는다', function () {
    const far = { page: 7, h: 50.4, v: 600, width: 248.4, height: 9.17 }
    const c = figureCrop([...BOXES, far], 7)
    expect(c.y1).toBeLessThan(330)
  })

  it('그림 안쪽 상자가 크게 기록돼도(옆 단·위 캡션까지) 틀(float 상자+캡션 줄)만 쓴다', function () {
    // APTO Fig. 4 (한 단 figure): \figurepanel 상자가 실제보다 크게 나온다
    const boxes = [
      { page: 7, h: 50.4, v: 396.52, width: 248.4, height: 67.95 },
      { page: 7, h: 52.88, v: 382.58, width: 228.26, height: 103.39 },
      { page: 7, h: 177.08, v: 382.58, width: 228.26, height: 103.39 },
      { page: 7, h: 52.88, v: 396.52, width: 119.23, height: 9.96 },
      { page: 7, h: 50.4, v: 408.87, width: 248.4, height: 11.74 },
      { page: 7, h: 50.4, v: 418.83, width: 248.4, height: 7.35 },
      { page: 7, h: 50.4, v: 428.79, width: 248.4, height: 7.35 },
    ]
    const c = figureCrop(boxes, 7)
    expect(c.x1).toBeLessThan(302) // 오른쪽 단으로 넘지 않는다
    expect(c.y0).toBeGreaterThan(320) // 위 그림의 캡션을 덮지 않는다
    expect(c.y1).toBeCloseTo(428.79 + 3, 1)
  })

  it('float 상자가 없으면 그림 상자를 캡션 폭 안으로 자른다', function () {
    const boxes = [
      { page: 3, h: 50.4, v: 333, width: 604.63, height: 308.69 },
      { page: 3, h: 50.4, v: 361.74, width: 511.2, height: 11.74 },
    ]
    const c = figureCrop(boxes, 3)
    expect(c.x1).toBeCloseTo(50.4 + 511.2 + 3, 1)
  })

  it('쓸 상자가 없으면 null', function () {
    expect(figureCrop([], 1)).toBeNull()
    expect(figureCrop([{ page: 1, h: 0, v: 0, width: 0, height: 5 }], 1)).toBeNull()
  })
})

describe('figure-crop: 캡션 확인', function () {
  const viewBox = [0, 0, 612, 792]
  const crop = { page: 7, x0: 47, y0: 57, x1: 565, y1: 325 }
  const items = [
    { str: 'Fig. 3.', transform: [8, 0, 0, 8, 50.4, 792 - 308.65] },
    { str: 'Separate terrain', transform: [8, 0, 0, 8, 80, 792 - 308.65] },
    { str: 'Fig. 4 body text', transform: [10, 0, 0, 10, 50.4, 792 - 600] },
  ]

  it('사각형 안의 글만', function () {
    const text = textInCrop(items, viewBox, crop)
    expect(text).toContain('Fig. 3.')
    expect(text).not.toContain('body text')
  })

  it('"Fig. N" 이 있는지', function () {
    expect(captionInText('Fig. 3. Separate', '3')).toBe(true)
    expect(captionInText('Figure 12: x', '12')).toBe(true)
    expect(captionInText('Fig. 13. x', '1')).toBe(false)
    expect(captionInText('Fig. 3. x', '4')).toBe(false)
  })
})

describe('figure-crop: 빈 곳 걷어내기', function () {
  it('흰 바탕이 아닌 픽셀의 경계', function () {
    const w = 10
    const h = 6
    const data = new Uint8ClampedArray(w * h * 4).fill(255)
    const dot = (x, y) => data.set([0, 0, 0, 255], (y * w + x) * 4)
    dot(2, 1)
    dot(7, 4)
    expect(contentBounds(data, w, h)).toEqual({ x0: 2, y0: 1, x1: 8, y1: 5 })
    expect(contentBounds(new Uint8ClampedArray(w * h * 4).fill(255), w, h)).toBeNull()
  })

  it('내용 둘레에 여백을 두르되 원래 사각형 밖으로는 넓히지 않는다', function () {
    const crop = { page: 1, x0: 40, y0: 20, x1: 570, y1: 390 }
    const t = trimCrop(crop, { x0: 50, y0: 70, x1: 560, y1: 388 })
    expect(t).toEqual({ page: 1, x0: 47, y0: 67, x1: 563, y1: 388.5 })
  })
})

describe('그려진 그림 자리로 SyncTeX 상자 고치기', function () {
  it('픽셀 크기로 기록된 한 단 그림 상자를 실제 크기로 (위쪽 그림까지 잘리지 않게)', async function () {
    const { fixImageBoxes, figureCrop } = await import('../../../frontend/js/util/figure-crop.ts')
    // 실측 (IEEEtran 한 단 그림, 1600×900 PNG 를 \columnwidth 로)
    const boxes = [
      { page: 2, h: 49, v: 577, width: 251, height: 12 }, // 캡션 줄
      { page: 2, h: 49, v: 559, width: 1600, height: 900 }, // 그림: 픽셀 크기로 기록됨
    ]
    const painted = [{ x0: 49, x1: 300, y0: 559 - 141.2, y1: 559 }]
    const fixed = fixImageBoxes(boxes, 612, 792, painted, 2)
    expect(fixed[1]).toEqual({ page: 2, h: 49, v: 559, width: 251, height: 141.2 })
    const crop = figureCrop(fixed, 2)
    expect(crop.y0).toBeGreaterThan(400) // 위쪽 그림·본문이 섞이지 않는다
    expect(crop.y1).toBeLessThan(585)
    expect(crop.x1).toBeLessThan(310)
  })

  it('맞는 그림이 없는 쪽보다 큰 상자는 버린다', async function () {
    const { fixImageBoxes } = await import('../../../frontend/js/util/figure-crop.ts')
    const out = fixImageBoxes([{ page: 1, h: 10, v: 300, width: 1600, height: 900 }], 612, 792, [], 1)
    expect(out).toEqual([])
  })

  it('PDF 연산 목록 → 그림이 그려진 사각형 (변환·저장·그림 XObject)', async function () {
    const { paintedRects } = await import('../../../frontend/js/util/figure-crop.ts')
    const OPS = { save: 10, restore: 11, transform: 12, paintImageXObject: 85, paintInlineImageXObject: 86, paintImageMaskXObject: 83, paintFormXObjectBegin: 74, paintFormXObjectEnd: 75 }
    const view = [0, 0, 612, 792]
    const fn = [OPS.save, OPS.transform, OPS.paintImageXObject, OPS.restore, OPS.save, OPS.transform, OPS.paintFormXObjectBegin, OPS.paintFormXObjectEnd, OPS.restore]
    const args = [null, [251, 0, 0, 141, 49, 233], null, null, null, [1, 0, 0, 1, 100, 500], [[2, 0, 0, 2, 0, 0], [0, 0, 50, 25]], null, null]
    const r = paintedRects(fn, args, OPS, view)
    expect(r[0]).toEqual({ x0: 49, x1: 300, y0: 792 - 374, y1: 792 - 233 })
    expect(r[1]).toEqual({ x0: 100, x1: 200, y0: 792 - 550, y1: 792 - 500 })
  })

  it('PDF.js 5 투명 그룹 그림: bbox 가 beginGroup 에 오고 paintFormXObjectBegin 은 [null, null] (Fig. 3 의 user_method.pdf)', async function () {
    const { paintedRects, fixImageBoxes, figureCrop } = await import('../../../frontend/js/util/figure-crop.ts')
    const OPS = { save: 10, restore: 11, transform: 12, paintImageXObject: 85, paintInlineImageXObject: 86, paintImageMaskXObject: 83, paintFormXObjectBegin: 74, paintFormXObjectEnd: 75, beginGroup: 76, endGroup: 77 }
    const view = [0, 0, 612, 792]
    const fn = [OPS.save, OPS.transform, OPS.save, OPS.transform, OPS.beginGroup, OPS.paintFormXObjectBegin, OPS.paintFormXObjectEnd, OPS.endGroup, OPS.restore, OPS.restore]
    const args = [null, [1, 0, 0, 1, 84.239, 465.992], null, [0.65697, 0, 0, 0.65697, 0, 0], [{ matrix: null, bbox: [0, 0, 675.12, 420] }], [null, null], null, null, null, null]
    const painted = paintedRects(fn, args, OPS, view)
    expect(painted).toHaveLength(1)
    expect(painted[0].x0).toBeCloseTo(84.24, 1)
    expect(painted[0].y1).toBeCloseTo(326.01, 1)
    expect(painted[0].x1 - painted[0].x0).toBeCloseTo(443.5, 0)
    // SyncTeX 는 그림을 원래 크기(675×420)로 적는다: 그려진 자리로 바뀌어야 그림이 잘린다
    const boxes = [
      { page: 4, h: 54, v: 326.0077, width: 705.3587, height: 420 },
      { page: 4, h: 84.2388, v: 326.0077, width: 675.1199, height: 420 },
      { page: 4, h: 54, v: 345.6659, width: 504, height: 10.6918 },
      { page: 4, h: 54, v: 354.6323, width: 504, height: 16.0955 },
    ]
    const fixed = fixImageBoxes(boxes, 612, 792, painted, 4)
    const crop = figureCrop(fixed, 4)
    expect(crop.y0).toBeLessThan(60)
    expect(crop.y1).toBeGreaterThan(354)
  })
})
