// 번역 문맥: 미리 번역은 문단째로 묶어 앞뒤 문장을 [ctx] 로, 즉석 번역은 문단을 <surrounding_text> 로 보낸다
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import Path from 'node:path'
import {
  buildSentenceBatches,
  cleanParagraphs,
  createPrep,
  createPrepStore,
  SENT_SYSTEM,
} from '../lib/prep.js'
import { buildTranslatePrompt } from '../lib/prompts.js'

describe('번역 문맥', () => {
  it('문단째로 묶고, 이미 번역된 문장과 앞 문단 끝은 [ctx] 로 보낸다', () => {
    const paras = [
      ['Alpha one is here.', 'Alpha two is here.', 'Alpha three is here.'],
      ['Beta one is here.', 'It builds on alpha.'],
    ]
    const batches = buildSentenceBatches(['It builds on alpha.'], paras, 25)
    assert.equal(batches.length, 1)
    assert.deepEqual(batches[0].ids, { s1: 'It builds on alpha.' })
    assert.equal(
      batches[0].text,
      [
        '<paragraph>',
        '[ctx] Alpha two is here.',
        '[ctx] Alpha three is here.',
        '</paragraph>',
        '<paragraph>',
        '[ctx] Beta one is here.',
        '[s1] It builds on alpha.',
        '</paragraph>',
      ].join('\n')
    )
  })

  it('이어진 문단은 앞 문단 문맥을 다시 붙이지 않고, 묶음 크기를 지킨다', () => {
    const paras = [
      ['A one is here.', 'A two is here.'],
      ['B one is here.', 'B two is here.', 'B three is here.'],
    ]
    const todo = paras.flat()
    const one = buildSentenceBatches(todo, paras, 25)
    assert.equal(one.length, 1)
    assert.equal(Object.keys(one[0].ids).length, 5)
    assert.ok(!one[0].text.includes('[ctx]'))
    // 묶음 크기 2: 긴 문단은 나뉘고, 뒤 덩어리는 앞 문장을 문맥으로
    const small = buildSentenceBatches(todo, paras, 2)
    assert.deepEqual(
      small.map(b => Object.values(b.ids)),
      [['A one is here.', 'A two is here.'], ['B one is here.', 'B two is here.'], ['B three is here.']]
    )
    assert.ok(small[2].text.includes('[ctx] B one is here.\n[ctx] B two is here.'))
    // 모든 문장을 꼭 한 번씩 묻는다
    assert.deepEqual(small.flatMap(b => Object.values(b.ids)).sort(), [...todo].sort())
  })

  it('문단을 모르는 문장은 받은 순서대로, 앞 두 문장을 문맥으로', () => {
    const todo = ['S1 is a sentence.', 'S2 is a sentence.', 'S3 is a sentence.']
    const b = buildSentenceBatches(todo, [], 2)
    assert.equal(b.length, 2)
    assert.ok(b[0].text.startsWith('<text>\n[s1] S1'))
    assert.ok(b[1].text.includes('[ctx] S1 is a sentence.\n[ctx] S2 is a sentence.'))
    assert.deepEqual(b[1].ids, { s1: 'S3 is a sentence.' })
  })

  it('cleanParagraphs 는 문자열 배열만 남긴다', () => {
    assert.deepEqual(cleanParagraphs([['a  b'], 'x', [1, ''], []]), [['a b']])
    assert.deepEqual(cleanParagraphs(null), [])
  })

  it('prep.start 의 문단을 문맥으로 모델에 보낸다', async () => {
    const prompts = []
    const ask = async ({ system, prompt }) => {
      if (!system.includes('Sentences are given')) return JSON.stringify({ words: [] })
      prompts.push(prompt)
      const sentences = [...prompt.matchAll(/^\[(s\d+)\] /gm)].map(m => ({
        id: m[1],
        translation: '번역',
        glosses: [],
      }))
      return JSON.stringify({ sentences })
    }
    const store = createPrepStore(await fs.mkdtemp(Path.join(os.tmpdir(), 'prep-ctx-')))
    const prep = createPrep({ store, ask, logger: { error() {} } })
    const a = 'The planner selects a path first.'
    const b = 'This reduces the computation cost.'
    await prep.start('pc', { sentences: [b], paragraphs: [[a, b]] })
    for (let i = 0; i < 200 && (await prep.get('pc')).status !== 'done'; i++) {
      await new Promise(r => setTimeout(r, 5))
    }
    assert.equal(prompts.length, 1)
    assert.ok(prompts[0].includes(`[ctx] ${a}\n[s1] ${b}`))
    assert.equal((await prep.get('pc')).sentences[b].tr, '번역')
  })

  it('프롬프트: 의역·용어 병기·수식/인용/참조 규칙이 들어 있다', () => {
    assert.match(SENT_SYSTEM, /한국어\(English\)/)
    assert.match(SENT_SYSTEM, /\[ctx\]/)
    assert.match(SENT_SYSTEM, /"\\cite\{a\}" -> "\[1\]"/)
    assert.match(SENT_SYSTEM, /그림 \[fig:scenario\]/)
    const withCtx = buildTranslatePrompt({ sentence: 'It works.', context: 'The method is simple.' })
    assert.match(withCtx.messages[0].content, /<surrounding_text>\nThe method is simple\.\n<\/surrounding_text>/)
    assert.match(withCtx.system, /translate only the given sentence/)
    const bare = buildTranslatePrompt({ sentence: 'It works.' })
    assert.equal(bare.messages[0].content, '<sentence>\nIt works.\n</sentence>')
  })
})
