import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import Path from 'node:path'
import {
  createPrep,
  createPrepStore,
  parseJsonLoose,
  validateSentences,
  validateWords,
} from '../lib/prep.js'

async function tmpStore() {
  return createPrepStore(await fs.mkdtemp(Path.join(os.tmpdir(), 'prep-test-')))
}

async function waitDone(prep, id) {
  for (let i = 0; i < 200; i++) {
    const d = await prep.get(id)
    if (d.status === 'done' || d.status === 'error') return d
    await new Promise(r => setTimeout(r, 5))
  }
  throw new Error('timeout')
}

// 가짜 모델: 단어는 "뜻:<단어>", 문장은 첫 단어를 어려운 단어로
function fakeAsk(calls) {
  return async ({ system, prompt }) => {
    calls.push(system.includes('Sentences are given') ? 'sent' : 'word')
    if (system.includes('Sentences are given')) {
      const sentences = [...prompt.matchAll(/^\[(s\d+)\] (\S+)/gm)].map(m => ({
        id: m[1],
        translation: `번역:${m[2]}`,
        glosses: [{ word: m[2], meaning: `뜻:${m[2]}` }, { word: 'notinsentence', meaning: 'x' }],
      }))
      return '```json\n' + JSON.stringify({ sentences }) + '\n```'
    }
    const words = prompt.split('Words: ')[1].split(', ').map(w => ({ word: w, meaning: `뜻:${w}` }))
    return JSON.stringify({ words })
  }
}

describe('prep', () => {
  it('parses JSON wrapped in fences or text', () => {
    assert.deepEqual(parseJsonLoose('답: {"a":1} 끝'), { a: 1 })
    assert.throws(() => parseJsonLoose('없음'))
  })

  it('keeps only glosses that appear in the sentence, and only asked words', () => {
    const out = validateSentences(
      { sentences: [{ id: 's1', translation: '강건하다', glosses: [{ word: 'robust', meaning: '강건한' }, { word: 'zzz', meaning: 'x' }] }] },
      { s1: 'The method is robust to noise.' }
    )
    assert.deepEqual(out, { 'The method is robust to noise.': { tr: '강건하다', gl: [['robust', '강건한']] } })
    assert.deepEqual(validateWords({ words: [{ word: 'Robust', meaning: '강건한' }, { word: 'x', meaning: 'y' }] }, new Set(['robust'])), { robust: '강건한' })
  })

  it('prepares missing words and sentences once, then asks only for new ones', async () => {
    const calls = []
    const prep = createPrep({ store: await tmpStore(), ask: fakeAsk(calls), logger: { error() {} } })
    const s1 = 'Lidar odometry is robust to noise.'
    await prep.start('p1', { context: 'Title: test', words: ['lidar', 'Robust', 'a', 'x1'], sentences: [s1] })
    let d = await waitDone(prep, 'p1')
    assert.equal(d.words.lidar, '뜻:lidar')
    assert.equal(d.words.robust, '뜻:robust')
    assert.equal(d.words.a, undefined) // 1글자는 묻지 않는다
    assert.deepEqual(d.sentences[s1], { tr: '번역:Lidar', gl: [['Lidar', '뜻:Lidar']] })
    assert.equal(d.context, 'Title: test')
    assert.equal(calls.length, 2)

    const again = await prep.start('p1', { words: ['lidar', 'robust'], sentences: [s1] })
    assert.equal(again.queued, 0)
    assert.equal(calls.length, 2)

    await prep.start('p1', { words: ['lidar', 'planner'], sentences: [] })
    d = await waitDone(prep, 'p1')
    assert.equal(d.words.planner, '뜻:planner')
    assert.equal(calls.length, 3)
  })

  it('marks words left out twice as empty so they are not asked again', async () => {
    const prep = createPrep({
      store: await tmpStore(),
      ask: async () => JSON.stringify({ words: [] }),
      logger: { error() {} },
    })
    await prep.start('p2', { words: ['obscure'] })
    const d = await waitDone(prep, 'p2')
    assert.equal(d.words.obscure, '')
    assert.equal(d.status, 'done')
  })

  it('stops on a fatal error and reports it', async () => {
    let n = 0
    const prep = createPrep({
      store: await tmpStore(),
      ask: async () => {
        n++
        const err = new Error('usage limit reached')
        err.fatal = true
        throw err
      },
      logger: { error() {} },
    })
    await prep.start('p3', { words: Array.from({ length: 400 }, (_, i) => `w${'a'.repeat(i % 20)}b${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`) })
    const d = await waitDone(prep, 'p3')
    assert.equal(d.status, 'error')
    assert.match(d.error, /usage limit/)
    assert.ok(n <= 3, `asked ${n} times`)
  })
})

describe('문장 번역 + 어려운 단어', () => {
  it('validateSentences: 번역이 없는 답은 버리고, 문장에 없는 단어는 뺀다', () => {
    const ids = { s1: 'Odometry drifts over time.', s2: 'Second sentence here.' }
    const out = validateSentences(
      {
        sentences: [
          { id: 's1', translation: ' 오도메트리는 시간이 지나며 표류한다. ', glosses: [{ word: 'drifts', meaning: '표류하다' }, { word: 'nope', meaning: 'x' }] },
          { id: 's2', translation: '', glosses: [] },
          { id: 's9', translation: '없는 문장', glosses: [] },
        ],
      },
      ids
    )
    assert.deepEqual(out, {
      'Odometry drifts over time.': { tr: '오도메트리는 시간이 지나며 표류한다.', gl: [['drifts', '표류하다']] },
    })
  })

  it('예전 모양(번역 없는 [[단어, 뜻]])은 읽을 때 버려 다시 준비한다', async () => {
    const dir = await fs.mkdtemp(Path.join(os.tmpdir(), 'prep-old-'))
    await fs.writeFile(
      Path.join(dir, 'p1.json'),
      JSON.stringify({ words: { a: 'b' }, sentences: { 'Old sentence here.': [['Old', '옛']] }, pdf: { x: {} } })
    )
    const d = await createPrepStore(dir).read('p1')
    assert.deepEqual(d.sentences, {})
    assert.equal(d.pdf, undefined)
    assert.deepEqual(d.words, { a: 'b' })
  })

  it('trVersion 이 없는 파일(버전 매기기 전 번역)은 예전 방식으로 보고 번역을 버린다', async () => {
    const dir = await fs.mkdtemp(Path.join(os.tmpdir(), 'prep-nover-'))
    await fs.writeFile(
      Path.join(dir, 'p1.json'),
      JSON.stringify({ words: { a: 'b' }, sentences: { 'Old sentence here.': { tr: '옛 번역', gl: [] } } })
    )
    const d = await createPrepStore(dir).read('p1')
    assert.deepEqual(d.sentences, {})
    assert.deepEqual(d.words, { a: 'b' })
  })
})

describe('저장 동시성', () => {
  it('같은 프로젝트를 동시에 여러 번 저장해도 ENOENT 없이 마지막 내용이 남는다', async () => {
    const dir = await fs.mkdtemp(Path.join(os.tmpdir(), 'prep-race-'))
    const store = createPrepStore(dir)
    const data = { status: 'running', done: 0, words: {}, sentences: {} }
    const writes = []
    for (let i = 1; i <= 30; i++) {
      data.done = i
      writes.push(store.write('p1', data))
    }
    data.status = 'done'
    writes.push(store.write('p1', data))
    await Promise.all(writes)
    const d = await store.read('p1')
    assert.equal(d.done, 30)
    assert.equal(d.status, 'done')
    const left = (await fs.readdir(dir)).filter(f => f.endsWith('.tmp'))
    assert.deepEqual(left, [])
  })
})

describe('해석 파일에 옮긴 뒤 정리(keep)', () => {
  it('keeps only listed words and sentences', async () => {
    const prep = createPrep({ store: await tmpStore(), ask: fakeAsk([]), logger: { error() {} } })
    const a = 'Lidar odometry is robust to noise.'
    const b = 'Cameras fail in the dark easily.'
    await prep.start('p9', { words: ['lidar', 'camera'], sentences: [a, b] })
    await waitDone(prep, 'p9')
    const r = await prep.keep('p9', { words: ['lidar'], sentences: [a] })
    assert.deepEqual(r, { kept: true, removed: 2 })
    const d = await prep.get('p9')
    assert.deepEqual(Object.keys(d.words), ['lidar'])
    assert.deepEqual(Object.keys(d.sentences), [a])
  })
})
