// 미리 준비한 해석(문장 번역·어려운 단어·단어 뜻)을 받아 두고(PaperReviewer web/js/gloss.js 방식),
// 원고가 바뀌면 아직 없는 단어·문장만 서버에 맡긴다. 준비 중이면 3초마다 진행률을 보고 다시 받는다.
// 해석은 프로젝트 안 reading.md 에 저장되어 있어, 열자마자 그 파일 내용이 온다.
import { aiApi, errorMessage, PrepData, usableProvider } from './api'
import { extract, normalizeSentence } from './prep-text'

const POLL_MS = 3000
// 서버가 쓰는 프로젝트 해석 파일(app/src/ReadingNotes.mjs MARKER 와 같다)
const READING_MARKER = '<!-- paper-reading'

let data: PrepData | null = null
let loading: Promise<void> | null = null
let pollTimer: number | null = null
let syncing = false
let pendingDoc: string | null = null
const listeners = new Set<() => void>()

/** 준비 결과가 새로 들어올 때마다 부른다 (PDF 의 "해석 준비 N%" 표시) */
export function onPrepChange(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

async function load() {
  try {
    data = await aiApi.prep()
    listeners.forEach(fn => fn())
  } catch {
    // 준비 결과가 없어도 편집과 실시간 뜻은 된다
  }
}

function ensureLoaded() {
  if (!loading) loading = load()
  return loading
}

function poll() {
  if (pollTimer != null) return
  pollTimer = window.setTimeout(async () => {
    pollTimer = null
    await load()
    if (data?.status === 'running') poll()
  }, POLL_MS)
}

/** 원고 전체 글을 받아 아직 없는 단어·문장의 준비를 맡긴다 */
export async function syncPrep(doc: string) {
  // 해석 파일(reading.md) 자체는 준비하지 않는다
  if (doc.trimStart().startsWith(READING_MARKER)) return
  if (syncing) {
    pendingDoc = doc
    return
  }
  syncing = true
  try {
    await ensureLoaded()
    const { context, words, sentences, paragraphs } = extract(doc)
    const haveWords = data?.words || {}
    const haveSentences = data?.sentences || {}
    const todoWords = words.filter(w => !(w in haveWords))
    const todoSentences = sentences.filter(s => !(s in haveSentences))
    if (todoWords.length || todoSentences.length) {
      const provider = await usableProvider()
      await aiApi.startPrep({
        provider,
        context,
        words: todoWords,
        sentences: todoSentences,
        // 물을 문장이 든 문단과 그 앞 문단만 (번역 문맥)
        paragraphs: contextParagraphs(paragraphs, new Set(todoSentences)),
      })
      await load()
    }
    if (data?.status === 'running') poll()
  } catch {
    // AI 가 설정되지 않았거나 서버 오류: Ctrl+마우스는 실시간으로 묻는다
  } finally {
    syncing = false
    if (pendingDoc != null) {
      const next = pendingDoc
      pendingDoc = null
      syncPrep(next)
    }
  }
}

/** 원고 문장의 미리 준비한 번역과 어려운 단어 (없거나 번역을 못 받았으면 null) */
export function sentencePrep(key: string) {
  const p = data?.sentences[key]
  return p && p.tr ? p : null
}

export function prepStatus() {
  return data
    ? { status: data.status, done: data.done, total: data.total, error: data.error }
    : null
}

/**
 * 단어의 뜻: 그 문장의 어려운 단어 목록(구 포함)을 먼저, 없으면 논문 단어 목록.
 * (PaperReviewer web/js/gloss.js wordMeaning 과 같은 순서)
 */
export function wordMeaning(
  sentence: string | null,
  word: string
): { word: string; meaning: string } | null {
  if (!data) return null
  if (sentence) {
    const gl = data.sentences[normalizeSentence(sentence)]?.gl
    const re = new RegExp(`(^|[^A-Za-z])${word}([^A-Za-z]|$)`, 'i')
    const g = gl?.find(([phrase]) => re.test(phrase))
    if (g) return { word: g[0], meaning: g[1] }
  }
  const m = data.words[word.toLowerCase()]
  return m ? { word, meaning: m } : null
}

const liveTr = new Map<string, Promise<string>>()

/** 물을 문장이 든 문단과 그 바로 앞 문단 (원고 순서) */
function contextParagraphs(paragraphs: string[][], todo: Set<string>) {
  if (!todo.size) return []
  const keep = new Set<number>()
  paragraphs.forEach((p, i) => {
    if (p.some(s => todo.has(s))) {
      if (i > 0) keep.add(i - 1)
      keep.add(i)
    }
  })
  return [...keep].sort((a, b) => a - b).map(i => paragraphs[i])
}

const liveMeaning = new Map<string, Promise<string>>()

/** 이미 받아 둔 문단 의미 해석 (없으면 undefined) */
const doneMeaning = new Map<string, string>()
export const paragraphMeaningReady = (paragraph: string) => doneMeaning.get(paragraph)

/**
 * 문단 의미 해석: 문단 전체가 무슨 말인지 풀어 쓴 한국어 (한 번 물은 것은 기억).
 * context: 앞 문단 — 흐름을 잇는 데만 쓴다
 */
export function paragraphMeaning(paragraph: string, context = ''): Promise<string> {
  const ready = doneMeaning.get(paragraph)
  if (ready) return Promise.resolve(ready)
  let p = liveMeaning.get(paragraph)
  if (!p) {
    p = (async () => {
      const provider = await usableProvider()
      const r = await aiApi.define({
        provider,
        kind: 'explain',
        word: '-',
        sentence: paragraph,
        ...(context ? { context } : {}),
      })
      const text = r.text.trim()
      doneMeaning.set(paragraph, text)
      return text
    })()
    p.catch(() => liveMeaning.delete(paragraph))
    liveMeaning.set(paragraph, p)
  }
  return p
}

/**
 * 문장 번역: 미리 준비한 것, 없으면 바로 물어 본다 (한 번 물은 것은 기억).
 * context: 그 문장이 든 문단(과 앞 문단) — 대명사·생략을 풀게 함께 보낸다
 */
export function translationOf(key: string, context = ''): Promise<string> {
  const ready = sentencePrep(key)?.tr
  if (ready) return Promise.resolve(ready)
  let p = liveTr.get(key)
  if (!p) {
    p = (async () => {
      const provider = await usableProvider()
      const r = await aiApi.define({
        provider,
        kind: 'translate',
        word: '-',
        sentence: key,
        ...(context ? { context } : {}),
      })
      return r.text.trim()
    })()
    p.catch(() => liveTr.delete(key))
    liveTr.set(key, p)
  }
  return p.catch(err => `⚠ ${errorMessage(err)}`)
}
