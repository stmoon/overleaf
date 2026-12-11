// 단어 뜻 미리 준비 (PaperReviewer app/paperreviewer/prep.py 를 그대로 옮김)
//  - 원고(LaTeX/Markdown) 문장마다: 한국어 번역 + 모를 만한 단어·구(최대 8개)와 그 문장에서의 뜻(10자 이내)
//  - 논문 전체 단어: 제목·초록을 함께 보내 이 논문 분야에서의 뜻(12자 이내)
// 편집기는 이 결과를 받아 두었다가 Ctrl+마우스 때 서버에 묻지 않고 바로 보여준다.
//
// 저장: <prepDir>/<projectId>.json = {context, words: {소문자 단어: 뜻}, sentences: {문장: {tr: 번역, gl: [[단어, 뜻], ...]}},
//        status, done, total, error}
// 글이 바뀌면 편집기가 아직 없는 단어·문장만 다시 보낸다(이미 있는 것은 묻지 않는다).
import fs from 'node:fs/promises'
import Path from 'node:path'

export const SENT_BATCH = 25
export const WORD_BATCH = 150
export const PARALLEL = 3
export const MAX_GLOSSES = 8
export const MAX_WORDS = 20000
export const MAX_SENTENCES = 5000
const MAX_SENTENCE_CHARS = 1000

const JSON_ONLY =
  '\nReply with the JSON object only: no code fences, no text before or after it.'

// 번역 방식이 바뀌면 올린다: 예전 방식의 번역은 버리고 다시 만든다 (web ReadingNotes.mjs TR_VERSION 과 같게)
export const TR_VERSION = 2

// 번역 문체: 직역이 아니라 한국 연구자가 한 번 읽고 알아듣는 글
export const KO_STYLE =
  'Write Korean that a Korean graduate student understands on the first read, the way a skilled Korean ' +
  'researcher would say it in a Korean paper. Do not translate word for word:\n' +
  '  * Reorder freely to follow natural Korean word order; split long English noun chains; turn English ' +
  'nominalizations and passives into plain active verbs (e.g. "the evaluation of X is performed" -> "X 를 평가한다").\n' +
  '  * Avoid translationese: "~에 의해", "~를 통해 다룬다", "~하는 것이 가능하다", "~에 있어서", "그것", ' +
  'long chains of "~의", needless passive voice.\n' +
  '  * Use the plain written style (~한다, ~이다) consistently.\n' +
  '  * For technical terms use the Korean term Korean papers actually use; when there is no settled Korean ' +
  'term, keep the English word (e.g. MINCO, fast marching). Never invent odd literal Korean coinages.\n' +
  '  * Keep every piece of meaning; add nothing that is not in the sentence.\n' +
  '  Example. English: "Terrain-relative altitude is addressed through clearance requirements and a ' +
  'path-dependent soft altitude band." Bad (literal): "지형 상대 고도는 이격 요건과 경로 의존적인 소프트 고도 ' +
  '대역을 통해 다룬다." Good: "지형으로부터의 고도는 최소 이격 거리 조건과, 경로에 따라 달라지는 소프트 고도 ' +
  '범위로 관리한다."'

export const SENT_SYSTEM =
  'You help a Korean graduate student read an English academic paper (its Markdown or LaTeX source). ' +
  'Sentences are given with their IDs in brackets like [s3], in reading order. For every sentence ID return:\n' +
  '- translation: a Korean translation of that one sentence, using the others only for context. ' +
  KO_STYLE +
  '\n  Keep math as LaTeX between $ signs; ' +
  'turn citation keys and cross-references into short readable forms (e.g. [1], 그림 1).\n' +
  '- glosses: the words or short phrases in that sentence a Korean graduate student may not know ' +
  '(technical terms, uncommon words, idioms), at most 8. word is copied exactly as written in the ' +
  'sentence; meaning is the Korean meaning in this context, at most 10 characters, no parentheses. ' +
  'Never put math, LaTeX commands, citation keys or cross-references in glosses.\n' +
  'Format: {"sentences": [{"id": "s1", "translation": "...", "glosses": [{"word": "...", "meaning": "..."}]}]}' +
  JSON_ONLY

export const WORD_SYSTEM =
  'You help a Korean graduate student read an English academic paper. For every given English word ' +
  '(all appear in the paper), give its Korean meaning as used in this paper, at most 12 characters, no ' +
  'parentheses. For acronyms give what they stand for or a short Korean description. Return every word ' +
  'exactly as given.\n' +
  'Format: {"words": [{"word": "...", "meaning": "..."}]}' +
  JSON_ONLY

export const SENT_SCHEMA = {
  type: 'object',
  required: ['sentences'],
  properties: {
    sentences: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'translation', 'glosses'],
        properties: {
          id: { type: 'string' },
          translation: { type: 'string' },
          glosses: {
            type: 'array',
            items: {
              type: 'object',
              required: ['word', 'meaning'],
              properties: { word: { type: 'string' }, meaning: { type: 'string' } },
            },
          },
        },
      },
    },
  },
}

export const WORD_SCHEMA = {
  type: 'object',
  required: ['words'],
  properties: {
    words: {
      type: 'array',
      items: {
        type: 'object',
        required: ['word', 'meaning'],
        properties: { word: { type: 'string' }, meaning: { type: 'string' } },
      },
    },
  },
}

const PROJECT_RE = /^[A-Za-z0-9_-]{1,64}$/
const WORD_RE = /^[a-z]{2,40}$/

export function validProjectId(id) {
  return typeof id === 'string' && PROJECT_RE.test(id)
}

export function normalizeSentence(s) {
  return String(s).replace(/\s+/g, ' ').trim()
}

/** 모델 답에서 JSON 객체를 꺼낸다 (코드 펜스나 앞뒤 글이 붙어도) */
export function parseJsonLoose(text) {
  const t = String(text).trim()
  try {
    return JSON.parse(t)
  } catch {}
  const a = t.indexOf('{')
  const b = t.lastIndexOf('}')
  if (a >= 0 && b > a) {
    try {
      return JSON.parse(t.slice(a, b + 1))
    } catch {}
  }
  throw new Error('형식에 맞는 JSON 이 아닙니다')
}

export function validateWords(raw, wanted) {
  const out = {}
  for (const item of raw?.words || []) {
    const word = String(item?.word || '').trim().toLowerCase()
    const meaning = String(item?.meaning || '').trim()
    if (wanted.has(word) && meaning) out[word] = meaning.slice(0, 40)
  }
  return out
}

/** ids: {s1: 문장} → {문장: {tr: 번역, gl: [[단어, 뜻]]}}. 번역이 없는 답은 버리고, 문장에 없는 단어는 뺀다 */
export function validateSentences(raw, ids) {
  const out = {}
  for (const item of raw?.sentences || []) {
    const text = ids[item?.id]
    const tr = String(item?.translation || '').trim()
    if (text === undefined || !tr) continue
    const gl = []
    const seen = new Set()
    for (const g of item.glosses || []) {
      const word = String(g?.word || '').trim()
      const meaning = String(g?.meaning || '').trim()
      if (word && meaning && text.includes(word) && !seen.has(word)) {
        seen.add(word)
        gl.push([word, meaning.slice(0, 40)])
      }
    }
    out[text] = { tr: tr.slice(0, 2000), gl: gl.slice(0, MAX_GLOSSES) }
  }
  return out
}

function emptyData() {
  return {
    context: '',
    words: {},
    sentences: {},
    status: 'idle',
    done: 0,
    total: 0,
    error: null,
    trVersion: TR_VERSION,
  }
}

export function createPrepStore(dir) {
  const file = id => Path.join(dir, `${id}.json`)
  // 같은 프로젝트의 저장은 한 줄로 세운다: 동시에 묻는 묶음(PARALLEL)이 진행 상황을 함께 저장해도
  // 임시 파일을 서로 옮겨 가 ENOENT 가 나지 않게. 임시 파일 이름도 저장마다 다르게 둔다.
  const queues = new Map()
  let seq = 0
  return {
    async read(id) {
      try {
        const data = { ...emptyData(), ...JSON.parse(await fs.readFile(file(id), 'utf8')) }
        // 예전 번역 방식의 결과는 버린다 (다음에 열 때 새 방식으로 다시 준비한다)
        if (data.trVersion !== TR_VERSION) {
          data.sentences = {}
          data.trVersion = TR_VERSION
        }
        // 예전 모양(번역 없이 [[단어, 뜻]])은 버린다: 다음에 열 때 번역과 함께 다시 준비한다
        for (const [k, v] of Object.entries(data.sentences)) if (Array.isArray(v)) delete data.sentences[k]
        delete data.pdf
        return data
      } catch {
        return emptyData()
      }
    },
    write(id, data) {
      // 부른 순간의 내용을 저장한다 (기다리는 동안 data 가 바뀌어도 순서대로 쌓인다)
      const json = JSON.stringify(data)
      const tmp = `${file(id)}.${process.pid}.${++seq}.tmp`
      const prev = queues.get(id) || Promise.resolve()
      const next = prev
        .catch(() => {})
        .then(async () => {
          await fs.mkdir(dir, { recursive: true })
          try {
            await fs.writeFile(tmp, json)
            await fs.rename(tmp, file(id))
          } catch (err) {
            await fs.unlink(tmp).catch(() => {})
            throw err
          }
        })
      queues.set(id, next)
      next.finally(() => {
        if (queues.get(id) === next) queues.delete(id)
      }).catch(() => {})
      return next
    },
  }
}

async function pool(jobs, n) {
  let i = 0
  await Promise.all(
    Array.from({ length: Math.min(n, jobs.length) }, async () => {
      while (i < jobs.length) await jobs[i++]()
    })
  )
}

/**
 * ask({system, prompt, schema}) → 모델 답 텍스트 (JSON)
 * 프로젝트 하나씩 처리한다(한 작업이 이미 PARALLEL 개를 동시에 묻는다).
 */
export function createPrep({ store, ask, logger = console }) {
  const jobs = new Map() // projectId -> {words:Set, sentences:Set, provider}
  let chain = Promise.resolve()

  function clean(data, { words = [], sentences = [] }) {
    const w = new Set()
    for (const x of words) {
      const word = String(x).toLowerCase()
      if (WORD_RE.test(word) && !(word in data.words)) w.add(word)
    }
    const s = new Set()
    for (const x of sentences) {
      const text = normalizeSentence(x)
      if (text.length >= 10 && text.length <= MAX_SENTENCE_CHARS && !(text in data.sentences)) {
        s.add(text)
      }
    }
    return {
      words: [...w].slice(0, Math.max(0, MAX_WORDS - Object.keys(data.words).length)),
      sentences: [...s].slice(0, Math.max(0, MAX_SENTENCES - Object.keys(data.sentences).length)),
    }
  }

  async function run(projectId) {
    const job = jobs.get(projectId)
    const data = await store.read(projectId)
    const save = () => store.write(projectId, data)
    // 일하는 동안 들어온 것까지 다 할 때까지 돈다
    while (job.words.size || job.sentences.size) {
      const words = [...job.words].filter(w => !(w in data.words))
      const sents = [...job.sentences].filter(s => !(s in data.sentences))
      job.words.clear()
      job.sentences.clear()
      data.status = 'running'
      data.error = null
      data.total = words.length + sents.length
      data.done = 0
      await save()
      const answered = new Map() // 답이 돌아온 묶음에 들어 있던 횟수
      let fatal = null
      let last = null
      const head = data.context ? `Paper context:\n${data.context}` : ''

      const askJson = async (system, prompt, schema) => {
        if (fatal) return null
        try {
          return parseJsonLoose(await ask({ provider: job.provider, system, prompt, schema }))
        } catch (err) {
          if (err?.fatal) fatal = err.message
          else last = err?.message || String(err)
          return null
        }
      }
      const progress = async () => {
        data.done =
          words.filter(w => w in data.words).length +
          sents.filter(s => s in data.sentences).length
        await save()
      }

      for (let round = 0; round < 2 && !fatal; round++) {
        const todoW = words.filter(w => !(w in data.words))
        const todoS = sents.filter(s => !(s in data.sentences))
        const tasks = []
        for (let i = 0; i < todoW.length; i += WORD_BATCH) {
          const batch = todoW.slice(i, i + WORD_BATCH)
          tasks.push(async () => {
            const raw = await askJson(
              WORD_SYSTEM,
              `${head}\n\nWords: ${batch.join(', ')}`,
              WORD_SCHEMA
            )
            if (!raw) return
            Object.assign(data.words, validateWords(raw, new Set(batch)))
            for (const w of batch) answered.set(w, (answered.get(w) || 0) + 1)
            await progress()
          })
        }
        for (let i = 0; i < todoS.length; i += SENT_BATCH) {
          const batch = todoS.slice(i, i + SENT_BATCH)
          tasks.push(async () => {
            const ids = {}
            const lines = batch.map((s, k) => {
              ids[`s${k + 1}`] = s
              return `[s${k + 1}] ${s}`
            })
            const raw = await askJson(
              SENT_SYSTEM,
              `${head}\n\nSentences:\n${lines.join('\n')}`,
              SENT_SCHEMA
            )
            if (!raw) return
            Object.assign(data.sentences, validateSentences(raw, ids))
            for (const s of batch) answered.set(s, (answered.get(s) || 0) + 1)
            await progress()
          })
        }
        await pool(tasks, PARALLEL)
      }
      // 두 번 물어도 답이 없는 것은 비워 두고 다시 묻지 않는다 (화면은 실시간으로 묻는다)
      for (const w of words) if (!(w in data.words) && answered.get(w) >= 2) data.words[w] = ''
      for (const s of sents) {
        if (!(s in data.sentences) && answered.get(s) >= 2) data.sentences[s] = { tr: '', gl: [] }
      }
      const missing =
        words.filter(w => !(w in data.words)).length +
        sents.filter(s => !(s in data.sentences)).length
      data.error =
        fatal ||
        (missing
          ? `${missing}개 항목의 뜻을 준비하지 못했습니다${last ? ` (${last})` : ''}. 다시 열면 빠진 것만 준비합니다`
          : null)
      data.status = data.error ? 'error' : 'done'
      await progress()
    }
  }

  return {
    async get(projectId) {
      const data = await store.read(projectId)
      // 서버가 재시작되어 멈춘 작업: 다음에 편집기가 열 때 빠진 것만 다시 준비한다
      if (data.status === 'running' && !jobs.has(projectId)) data.status = 'idle'
      return data
    },

    /**
     * 프로젝트 해석 파일(reading.md)에 옮겨 쓴 뒤 부른다: 파일에 남은 문장·단어만 남긴다.
     * 원고에서 지운 문장이 쌓이지 않게 한다. 작업 중이면 건드리지 않는다.
     */
    async keep(projectId, { words = [], sentences = [] }) {
      if (jobs.has(projectId)) return { kept: false }
      const data = await store.read(projectId)
      const w = new Set(words.map(x => String(x).toLowerCase()))
      const s = new Set(sentences.map(normalizeSentence))
      let removed = 0
      for (const k of Object.keys(data.words)) if (!w.has(k)) (delete data.words[k], removed++)
      for (const k of Object.keys(data.sentences)) if (!s.has(k)) (delete data.sentences[k], removed++)
      if (removed) await store.write(projectId, data)
      return { kept: true, removed }
    },

    /** 없는 것만 준비를 맡긴다. 이미 돌고 있으면 그 작업이 이어서 한다. */
    async start(projectId, { provider = 'anthropic', context, words, sentences }) {
      const data = await store.read(projectId)
      if (typeof context === 'string' && context.trim()) {
        const ctx = context.trim().slice(0, 4000)
        if (ctx !== data.context) {
          data.context = ctx
          await store.write(projectId, data)
        }
      }
      const todo = clean(data, { words, sentences })
      const queued = todo.words.length + todo.sentences.length
      let job = jobs.get(projectId)
      if (job) {
        todo.words.forEach(w => job.words.add(w))
        todo.sentences.forEach(s => job.sentences.add(s))
        job.provider = provider
        return { status: 'running', queued }
      }
      if (!queued) {
        return { status: data.status === 'running' ? 'done' : data.status, queued: 0 }
      }
      job = {
        words: new Set(todo.words),
        sentences: new Set(todo.sentences),
        provider,
      }
      jobs.set(projectId, job)
      data.status = 'running'
      await store.write(projectId, data)
      chain = chain
        .then(() => run(projectId))
        .catch(async err => {
          logger.error('[ai-gateway] prep failed', err)
          const d = await store.read(projectId)
          d.status = 'error'
          d.error = `뜻 준비 중 오류가 발생했습니다: ${err?.message || err}`
          await store.write(projectId, d).catch(() => {})
        })
        .finally(() => jobs.delete(projectId))
      return { status: 'running', queued }
    },
  }
}
