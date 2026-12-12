// Visual 편집기의 그림 자리에 컴파일된 PDF 의 그 부분을 그대로 그린다.
//  1. 그림 원문 줄들을 SyncTeX(sync/code)로 물어 PDF 상자를 얻고 (빌드마다 줄별로 기억)
//  2. 상자들을 합쳐 그림+캡션 사각형을 만든 뒤 (figure-crop.ts)
//  3. 그 사각형 안 PDF 글에 "Fig. N" 이 있는지 확인하고 (원고가 컴파일 뒤 바뀌어 줄이 어긋난 경우를 거른다)
//     잘라낸 곳의 둘레 빈 곳은 낮은 해상도로 한 번 그려 걷어낸다 (SyncTeX 그림 상자가 실제보다 큰 경우)
//  4. PDF.js 로 그 부분만 화면 해상도(devicePixelRatio × 확대)에 맞춰 캔버스에 그린다
// 하나라도 안 되면 null 을 돌려주고, 부르는 쪽은 원래 그림 파일 미리보기를 쓴다.
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import { CompileInfo } from './compile-info'
import {
  Crop,
  SyncBox,
  captionInText,
  contentBounds,
  figureCrop,
  fixImageBoxes,
  paintedRects,
  parseLabelPages,
  textInCrop,
  trimCrop,
} from './figure-crop'

// ---- SyncTeX ----

const syncCache = new Map<string, Promise<SyncBox[]>>()
let syncFor = ''
const MAX_PARALLEL = 3
let running = 0
const waiting: (() => void)[] = []

async function limited<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= MAX_PARALLEL) await new Promise<void>(resolve => waiting.push(resolve))
  running++
  try {
    return await fn()
  } finally {
    running--
    waiting.shift()?.()
  }
}

function syncLine(info: CompileInfo, line: number): Promise<SyncBox[]> {
  if (syncFor !== info.pdfUrl) {
    syncFor = info.pdfUrl
    syncCache.clear()
  }
  const key = `${info.file}|${line}`
  let hit = syncCache.get(key)
  if (!hit) {
    hit = limited(async () => {
      const params = new URLSearchParams({ file: info.file!, line: String(line), column: '0' })
      if (info.clsiServerId) params.set('clsiserverid', info.clsiServerId)
      if (info.editorId) params.set('editorId', info.editorId)
      if (info.build) params.set('buildId', info.build)
      const res = await fetch(`/project/${info.projectId}/sync/code?${params}`, {
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      })
      if (!res.ok) throw new Error(String(res.status))
      const data = await res.json()
      return Array.isArray(data?.pdf) ? (data.pdf as SyncBox[]) : []
    }).catch(() => [] as SyncBox[])
    syncCache.set(key, hit)
  }
  return hit
}

// ---- 라벨 쪽 (output.aux) ----

let pagesFor = ''
let pagesPromise: Promise<Map<string, number>> | null = null

function labelPages(info: CompileInfo) {
  if (pagesFor !== info.pdfUrl || !pagesPromise) {
    pagesFor = info.pdfUrl
    const url = info.auxUrl || info.pdfUrl.replace(/output\.pdf(?=$|\?)/, 'output.aux')
    pagesPromise = fetch(url, { credentials: 'same-origin' })
      .then(res => (res.ok ? res.text() : ''))
      .then(parseLabelPages)
      .catch(() => new Map<string, number>())
  }
  return pagesPromise
}

// ---- PDF 문서 (빌드마다 하나) ----

let docFor = ''
let docPromise: Promise<PDFDocumentProxy> | null = null

function pdfDocument(info: CompileInfo) {
  if (docFor !== info.pdfUrl || !docPromise) {
    const old = docPromise
    docFor = info.pdfUrl
    docPromise = import('@/features/pdf-preview/util/pdf-js').then(
      ({ loadPdfDocumentFromUrl }) => loadPdfDocumentFromUrl(info.pdfUrl).promise
    )
    // 앞 빌드 문서는 조금 뒤에 닫는다 (그리던 그림이 끝나도록)
    if (old) window.setTimeout(() => old.then(d => d.destroy()).catch(() => {}), 30_000)
    docPromise.catch(() => {
      if (docFor === info.pdfUrl) docPromise = null
    })
  }
  return docPromise
}

const textCache = new WeakMap<PDFPageProxy, Promise<{ str: string; transform: number[] }[]>>()
function pageText(page: PDFPageProxy) {
  let hit = textCache.get(page)
  if (!hit) {
    hit = page
      .getTextContent()
      .then(tc => (tc.items as any[]).filter(it => typeof it.str === 'string'))
      .catch(() => [])
    textCache.set(page, hit)
  }
  return hit
}

const paintedCache = new WeakMap<PDFPageProxy, Promise<ReturnType<typeof paintedRects>>>()
function pagePainted(page: PDFPageProxy) {
  let hit = paintedCache.get(page)
  if (!hit) {
    hit = Promise.all([page.getOperatorList(), import('@/features/pdf-preview/util/pdf-js')])
      .then(([list, { PDFJS }]) => paintedRects(list.fnArray, list.argsArray, PDFJS.OPS as any, page.view))
      .catch(() => [])
    paintedCache.set(page, hit)
  }
  return hit
}

export type FigureLocation = { crop: Crop; page: PDFPageProxy }

/**
 * 그림 자리 찾기.
 * @param firstLine 그림 원문 첫 줄의 (1부터 세는) 줄 번호
 * @param lines 원문 안 상대 줄 (figureSyncLines / macroSyncLines)
 * @param label 그림의 \label (쪽 고르기)
 * @param number 그림 번호 (잘라낸 곳에 "Fig. N" 이 있는지 확인, null 이면 확인하지 않음)
 */
export async function locateFigure(
  info: CompileInfo,
  firstLine: number,
  lines: number[],
  label: string | null,
  number: string | null
): Promise<FigureLocation | null> {
  if (!info.file || !lines.length) return null
  const [boxes, pages] = await Promise.all([
    Promise.all(lines.map(l => syncLine(info, firstLine + l))).then(all => all.flat()),
    labelPages(info),
  ])
  const doc = await pdfDocument(info)
  // SyncTeX 그림 상자를 실제로 그려진 자리로 고친다 (원래 크기로 기록된 상자 때문에 엉뚱하게 크게 잘리지 않게)
  let fixed = boxes
  for (const p of new Set(boxes.map(b => b.page))) {
    if (p < 1 || p > doc.numPages) continue
    try {
      const pg = await doc.getPage(p)
      const [vx0, vy0, vx1, vy1] = pg.view
      fixed = fixImageBoxes(fixed, vx1 - vx0, vy1 - vy0, await pagePainted(pg), p)
    } catch {}
  }
  let crop = figureCrop(fixed, label ? pages.get(label) : null)
  if (!crop) return null
  if (crop.page < 1 || crop.page > doc.numPages) return null
  const page = await doc.getPage(crop.page)
  const [vx0, vy0, vx1, vy1] = page.view
  crop.x1 = Math.min(crop.x1, vx1 - vx0)
  crop.y1 = Math.min(crop.y1, vy1 - vy0)
  if (crop.x1 - crop.x0 < 4 || crop.y1 - crop.y0 < 4) return null
  if (number) {
    const text = textInCrop(await pageText(page), page.view, crop)
    if (!captionInText(text, number)) return null
  }
  // 둘레의 빈 곳 걷어내기 (1pt = 1.5px 로 그려 본다)
  try {
    const scale = 1.5
    const c = await drawCrop(page, crop, scale)
    const data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
    const b = contentBounds(data, c.width, c.height)
    if (b) {
      crop = trimCrop(crop, {
        x0: crop.x0 + b.x0 / scale,
        y0: crop.y0 + b.y0 / scale,
        x1: crop.x0 + b.x1 / scale,
        y1: crop.y0 + b.y1 / scale,
      })
    }
  } catch {}
  return { crop, page }
}

/** 쪽의 사각형 부분을 새 캔버스에 (흰 바탕) */
async function drawCrop(page: PDFPageProxy, crop: Crop, scale: number) {
  const w = crop.x1 - crop.x0
  const h = crop.y1 - crop.y0
  const viewport = page.getViewport({ scale })
  const off = document.createElement('canvas')
  off.width = Math.max(1, Math.round(w * scale))
  off.height = Math.max(1, Math.round(h * scale))
  const ctx = off.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, off.width, off.height)
  await page.render({
    canvasContext: ctx,
    viewport,
    transform: [1, 0, 0, 1, -crop.x0 * scale, -crop.y0 * scale],
  } as any).promise
  return off
}

/** 캔버스에 잘라낸 부분을 그린다 (pixelWidth: 캔버스 실제 픽셀 폭) */
export async function renderFigure(canvas: HTMLCanvasElement, loc: FigureLocation, pixelWidth: number) {
  const { crop, page } = loc
  const w = crop.x1 - crop.x0
  const h = crop.y1 - crop.y0
  // 너무 큰 캔버스는 브라우저가 못 그린다 (4096² 픽셀 안)
  let scale = pixelWidth / w
  const maxPixels = 4096 * 4096
  if (w * h * scale * scale > maxPixels) scale = Math.sqrt(maxPixels / (w * h))
  const off = await drawCrop(page, crop, scale)
  // 다 그린 뒤에 바꿔 끼운다 (다시 그리는 동안 빈 캔버스가 보이지 않게)
  canvas.width = off.width
  canvas.height = off.height
  canvas.getContext('2d')?.drawImage(off, 0, 0)
}
