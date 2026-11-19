import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { startServer, mockFetch, anthropicReply, post, get } from './helpers.js'
import { MAX_BODY_BYTES } from '../app.js'

describe('validation', () => {
  let s
  const fetch = mockFetch(() => ({ json: anthropicReply('ok') }))
  before(async () => {
    s = await startServer({ fetch })
  })
  after(() => s.close())

  const cases = [
    ['/v1/chat', 'not json', 'invalid JSON'],
    ['/v1/chat', [], 'JSON object'],
    ['/v1/chat', {}, 'messages'],
    ['/v1/chat', { messages: [] }, 'messages'],
    ['/v1/chat', { messages: [{ role: 'system', content: 'x' }] }, 'role'],
    ['/v1/chat', { messages: [{ role: 'user', content: '' }] }, 'content'],
    ['/v1/chat', { messages: [{ role: 'user', content: 5 }] }, 'content'],
    ['/v1/chat', { messages: [{ role: 'assistant', content: 'a' }, { role: 'user', content: 'b' }] }, 'first'],
    ['/v1/chat', { messages: [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }] }, 'last'],
    ['/v1/chat', { provider: 'gemini', messages: [{ role: 'user', content: 'a' }] }, 'provider'],
    ['/v1/chat', { messages: [{ role: 'user', content: 'a' }], context: 12 }, 'context'],
    ['/v1/chat', { messages: [{ role: 'user', content: 'a' }], userId: {} }, 'userId'],
    ['/v1/rewrite', { text: 'abc' }, 'instruction'],
    ['/v1/rewrite', { instruction: 'shorter' }, 'text'],
    ['/v1/rewrite', { instruction: 'shorter', text: 'abc', format: 'html' }, 'format'],
    ['/v1/define', {}, 'word'],
    ['/v1/define', { word: '   ' }, 'word'],
    ['/v1/define', { word: 'x'.repeat(201) }, 'word'],
  ]

  for (const [p, body, needle] of cases) {
    test(`${p} ${JSON.stringify(body).slice(0, 60)} -> 400`, async () => {
      const r = await post(s.base, p, body)
      assert.equal(r.status, 400)
      assert.match(r.json.error, new RegExp(needle))
    })
  }

  test('no upstream call on validation errors', () => {
    assert.equal(fetch.calls.length, 0)
  })

  test('body over limit -> 413', async () => {
    const big = JSON.stringify({ messages: [{ role: 'user', content: 'x'.repeat(MAX_BODY_BYTES) }] })
    const r = await post(s.base, '/v1/chat', big)
    assert.equal(r.status, 413)
  })

  test('wrong method -> 405, unknown path -> 404', async () => {
    assert.equal((await get(s.base, '/v1/chat')).status, 405)
    assert.equal((await get(s.base, '/nope')).status, 404)
  })

  test('/v1/usage rejects bad since', async () => {
    const r = await get(s.base, '/v1/usage?since=yesterday-ish')
    assert.equal(r.status, 400)
  })
})
