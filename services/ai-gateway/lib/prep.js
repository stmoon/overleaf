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
export const TR_VERSION = 3

// 번역 문체: 직역이 아니라 한국 연구자가 한 번 읽고 알아듣는 글 (미리 번역·즉석 번역이 함께 쓴다)
export const KO_STYLE =
  'Write Korean that a Korean graduate student understands on the first read, as a skilled Korean ' +
  'researcher would explain it in a Korean paper. Translate the meaning, not the words:\n' +
  '  * First understand what the sentence claims and why, using the surrounding text. Then write that ' +
  'idea in natural Korean order: topic and conditions first, the main point at the end. Never keep English ' +
  'word order or clause order when Korean reads better otherwise.\n' +
  '  * A long or heavily nested sentence may become two or three short Korean sentences. Untangle ' +
  'relative clauses ("which ...", "where ...") and stacked prepositional phrases instead of piling up ' +
  'modifiers in front of one noun.\n' +
  '  * Turn English nominalizations and passives into plain active verbs ' +
  '(e.g. "the evaluation of X is performed" -> "X 를 평가한다"). Avoid translationese: "~에 의해", ' +
  '"~를 통해 다룬다", "~하는 것이 가능하다", "~에 있어서", "~로 하여금", "그것", "이는 ~이기 때문이다" chains, ' +
  'long chains of "~의", needless passive voice.\n' +
  '  * Resolve references with the surrounding text. A Korean sentence that starts with a bare "이는", ' +
  '"이 점은", "그것은", "이들은" or drops the subject is hard to follow, so when the English uses "this", ' +
  '"it", "they", "these approaches", "the latter" and the text makes the referent clear, name it ' +
  '(e.g. after "The encoder maps each image to a feature vector.", "It is then normalized" -> ' +
  '"인코더가 만든 특징 벡터는 이어서 정규화한다"; after a sentence on accurate camera calibration, ' +
  '"This is critical outdoors" -> "이처럼 카메라를 정확히 보정하는 일은 야외에서 특히 중요하다").\n' +
  '  * Technical terms: use the Korean term Korean papers actually use. The first time a term appears in ' +
  'the given text, write it as "한국어(English)", e.g. "경로 계획(path planning)", "수치표고모델(DEM)"; ' +
  'after that use the Korean term alone. When there is no settled Korean term, keep the English word ' +
  '(e.g. MINCO, Fast Marching). Never invent odd literal Korean coinages. Pair only real technical terms, ' +
  'not everyday words. Names of methods, baselines, software and datasets (e.g. Full 3D ESDF, Mesh + BVH, ' +
  'A*) stay exactly as written, without a Korean version.\n' +
  '  * Use the plain written style (~한다, ~이다) consistently.\n' +
  '  * Keep every claim, number, condition and hedge ("may", "approximately"); add no facts, opinions ' +
  'or explanations that are not in the text.\n' +
  '  Example. English: "Terrain-relative altitude is addressed through clearance requirements and a ' +
  'path-dependent soft altitude band." Bad (literal): "지형 상대 고도는 이격 요건과 경로 의존적인 소프트 고도 ' +
  '대역을 통해 다룬다." Good: "지형 위 고도는 두 가지로 관리한다. 하나는 최소 이격 거리(clearance) 조건이고, ' +
  '다른 하나는 경로에 따라 달라지는 소프트 고도 범위(soft altitude band)이다."'

// 수식·인용·참조: 번역문은 편집기 해석 패널(수식 렌더링)과 한글 PDF(clsi KoreanPdfManager restoreRefs)가
// 함께 쓴다. 한글 PDF 는 [1] 같은 인용 표시를 원고의 \cite 로, [라벨]·(라벨) 을 \ref·\eqref 로 되돌리고,
// 나머지 글의 \ { } 는 글자로 바꾼다 → 수식 밖에 LaTeX 명령을 그대로 두면 PDF 에 글자로 찍힌다.
export const KO_MARKUP =
  'Math, citations and LaTeX:\n' +
  '  * Copy every math expression exactly as written, with its delimiters ($...$, \\(...\\), \\[...\\]); ' +
  'do not translate, simplify or re-typeset it. Symbols and variable names stay as math.\n' +
  '  * Each citation command (\\cite{...}, \\citep{...}, \\citet{...}, [@key]) becomes exactly one ' +
  'bracket mark, numbered from 1 within the sentence in source order: "\\cite{a}" -> "[1]", ' +
  '"\\cite{a,b}" -> "[1, 2]". Put it right after the Korean words it supports. Never drop or merge them.\n' +
  '  * A cross-reference keeps its label key: \\ref{key}, \\autoref{key}, \\cref{key} -> "[key]"; ' +
  '\\eqref{key} -> "(key)". E.g. "Fig.~\\ref{fig:scenario}" -> "그림 [fig:scenario]", ' +
  '"Eq.~\\eqref{eq:cost}" -> "식 (eq:cost)". Never guess the printed number.\n' +
  '  * Other LaTeX outside math (\\textbf{}, \\emph{}, ~, \\,, \\%): write the resulting plain text ' +
  '(e.g. "\\emph{risk region}" -> "위험 지역(risk region)", "5\\%" -> "5%"). Keep code, file names, ' +
  'URLs and proper names of software as they are.'

export const SENT_SYSTEM =
  'You help a Korean graduate student read an English academic paper (its Markdown or LaTeX source). ' +
  'Sentences are given with their IDs in brackets like [s3], in reading order and grouped by paragraph ' +
  '(<paragraph> ... </paragraph>). Lines marked [ctx] are neighbouring sentences given only so you can ' +
  'follow the argument: do not translate them. For every sentence ID return:\n' +
  '- translation: the Korean translation of that sentence. Read the whole paragraph first and use it ' +
  'to resolve pronouns, omitted subjects and the logical links between sentences, but keep each ' +
  'sentence\'s content in its own translation (do not move meaning to a neighbouring ID). It may be ' +
  'several short Korean sentences.\n' +
  KO_STYLE +
  '\n' +
  KO_MARKUP +
  '\n- glosses: the words or short phrases in that sentence a Korean graduate student may not know ' +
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

const MAX_PARAGRAPHS = 5000
const MAX_PARAGRAPH_SENTENCES = 300
const CONTEXT_BEFORE = 2 // 묶음 첫 문단 앞에 붙이는 앞 문단의 끝 문장 수

/** 받은 문단 목록을 다듬는다: [[문장, ...], ...] (문장은 normalizeSentence, 너무 긴 것은 뺀다) */
export function cleanParagraphs(paragraphs) {
  if (!Array.isArray(paragraphs)) return []
  const out = []
  for (const p of paragraphs.slice(0, MAX_PARAGRAPHS)) {
    if (!Array.isArray(p)) continue
    const sents = p
      .filter(s => typeof s === 'string')
      .slice(0, MAX_PARAGRAPH_SENTENCES)
      .map(normalizeSentence)
      .filter(s => s && s.length <= MAX_SENTENCE_CHARS)
    if (sents.length) out.push(sents)
  }
  return out
}

/**
 * 물을 문장(todo)을 문단째로 묶는다. 번역은 문장마다 따로 저장하지만(편집기·한글 PDF 가 문장 단위로 찾는다)
 * 모델에는 문단 전체를 함께 보여 대명사·생략·문장 사이 논리를 풀게 한다.
 *  - 같은 문단의 문장은 되도록 한 묶음에 넣는다 (묶음 하나에 물을 문장은 size 개까지)
 *  - 문단 안의 이미 번역된 문장은 [ctx] 로 함께 보낸다 (번역하지 않는다)
 *  - 바로 앞 문단이 같은 묶음에 없으면 그 끝 두 문장을 [ctx] 로 앞에 붙인다
 *  - paragraphs 에 없는 문장(예전 편집기)은 받은 순서대로 이어 보고, 앞 두 문장을 문맥으로 붙인다
 * @param {string[]} todo 물을 문장 (normalizeSentence 된 것)
 * @param {string[][]} paragraphs 원고 순서의 문단들 (cleanParagraphs 된 것)
 * @returns {{ids: Record<string, string>, text: string}[]}
 */
export function buildSentenceBatches(todo, paragraphs = [], size = SENT_BATCH) {
  const want = new Set(todo)
  const taken = new Set() // 이미 어느 문단에 [sN] 으로 넣은 문장
  // 덩어리: {sents, ask: Set(물을 문장), at: 원고 문단 번호(-1: 모름), before: [문맥 문장]}
  const chunks = []
  const pushGroup = (sents, at, before) => {
    // 물을 문장이 size 개를 넘는 문단은 나눈다 (뒤 덩어리는 앞 덩어리의 끝 문장을 문맥으로)
    let start = 0
    let ask = new Set()
    for (let i = 0; i < sents.length; i++) {
      const s = sents[i]
      if (want.has(s) && !taken.has(s)) {
        if (ask.size === size) {
          chunks.push({ sents: sents.slice(start, i), ask, at, before })
          before = sents.slice(Math.max(start, i - CONTEXT_BEFORE), i)
          start = i
          ask = new Set()
        }
        taken.add(s)
        ask.add(s)
      }
    }
    if (ask.size) chunks.push({ sents: sents.slice(start), ask, at, before })
  }
  paragraphs.forEach((sents, i) => {
    if (sents.some(s => want.has(s) && !taken.has(s))) {
      pushGroup(sents, i, i > 0 ? paragraphs[i - 1].slice(-CONTEXT_BEFORE) : [])
    }
  })
  const rest = todo.filter(s => !taken.has(s))
  for (let i = 0; i < rest.length; i += size) {
    pushGroup(rest.slice(i, i + size), -1, rest.slice(Math.max(0, i - CONTEXT_BEFORE), i))
  }

  const batches = []
  let cur = null
  for (const c of chunks) {
    if (!cur || cur.count + c.ask.size > size) {
      cur = { ids: {}, lines: [], count: 0, lastAt: null }
      batches.push(cur)
    }
    // 앞 문단(또는 앞 덩어리)이 바로 위에 없으면 그 끝 문장을 문맥으로
    const follows = c.at >= 0 && cur.lastAt === c.at - 1
    if (c.before.length && !follows && !(c.at >= 0 && cur.lastAt === c.at)) {
      cur.lines.push('<paragraph>', ...c.before.map(s => `[ctx] ${s}`), '</paragraph>')
    }
    cur.lines.push(c.at >= 0 ? '<paragraph>' : '<text>')
    for (const s of c.sents) {
      if (c.ask.has(s)) {
        const id = `s${++cur.count}`
        cur.ids[id] = s
        cur.lines.push(`[${id}] ${s}`)
      } else {
        cur.lines.push(`[ctx] ${s}`)
      }
    }
    cur.lines.push(c.at >= 0 ? '</paragraph>' : '</text>')
    cur.lastAt = c.at
  }
  return batches.map(b => ({ ids: b.ids, text: b.lines.join('\n') }))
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
        const saved = JSON.parse(await fs.readFile(file(id), 'utf8'))
        const data = { ...emptyData(), ...saved }
        // 예전 번역 방식의 결과는 버린다 (다음에 열 때 새 방식으로 다시 준비한다).
        // trVersion 이 없는 파일은 버전을 매기기 전(v1)의 것이다 — emptyData() 의 현재 버전으로 덮여 살아남지 않게
        if ((saved.trVersion ?? 1) !== TR_VERSION) {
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
  const jobs = new Map() // projectId -> {words:Set, sentences:Set, paragraphs:string[][], provider}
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
      // 문단 정보: 문맥으로만 쓴다 (원고 순서의 문단들, 물을 문장이 든 것과 그 앞 문단)
      const paragraphs = job.paragraphs
      job.words.clear()
      job.sentences.clear()
      job.paragraphs = []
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
        // 문단째로 묶어 앞뒤 문장을 문맥으로 함께 보낸다 (번역은 문장마다 따로 받는다)
        for (const { ids, text } of buildSentenceBatches(todoS, paragraphs, SENT_BATCH)) {
          tasks.push(async () => {
            const raw = await askJson(
              SENT_SYSTEM,
              `${head}\n\nSentences:\n${text}`,
              SENT_SCHEMA
            )
            if (!raw) return
            Object.assign(data.sentences, validateSentences(raw, ids))
            for (const s of Object.values(ids)) answered.set(s, (answered.get(s) || 0) + 1)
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

    /**
     * 없는 것만 준비를 맡긴다. 이미 돌고 있으면 그 작업이 이어서 한다.
     * paragraphs(선택): 원고 순서의 문단 [[문장, ...], ...]. 번역할 때 문맥으로만 쓴다.
     */
    async start(projectId, { provider = 'anthropic', context, words, sentences, paragraphs }) {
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
        if (todo.sentences.length) job.paragraphs.push(...cleanParagraphs(paragraphs))
        job.provider = provider
        return { status: 'running', queued }
      }
      if (!queued) {
        return { status: data.status === 'running' ? 'done' : data.status, queued: 0 }
      }
      job = {
        words: new Set(todo.words),
        sentences: new Set(todo.sentences),
        paragraphs: todo.sentences.length ? cleanParagraphs(paragraphs) : [],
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
