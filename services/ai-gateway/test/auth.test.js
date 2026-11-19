import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { startServer, mockFetch, anthropicReply, post, get } from './helpers.js'

describe('auth', () => {
  let s
  const fetch = mockFetch(() => ({ json: anthropicReply('hi') }))
  before(async () => {
    s = await startServer({ env: { AI_GATEWAY_TOKEN: 'secret-token' }, fetch })
  })
  after(() => s.close())

  test('/health needs no token', async () => {
    const r = await get(s.base, '/health')
    assert.equal(r.status, 200)
    assert.deepEqual(r.json, { ok: true, providers: { anthropic: true, openai: true } })
  })

  test('missing token -> 401', async () => {
    const r = await post(s.base, '/v1/chat', { messages: [{ role: 'user', content: 'x' }] })
    assert.equal(r.status, 401)
    assert.ok(r.json.error)
    assert.equal(fetch.calls.length, 0)
  })

  test('wrong token -> 401', async () => {
    const r = await post(s.base, '/v1/chat', { messages: [{ role: 'user', content: 'x' }] }, { 'x-service-token': 'nope' })
    assert.equal(r.status, 401)
    const u = await get(s.base, '/v1/usage', { 'x-service-token': 'nope' })
    assert.equal(u.status, 401)
  })

  test('correct token -> 200', async () => {
    const r = await post(s.base, '/v1/chat', { messages: [{ role: 'user', content: 'x' }] }, { 'x-service-token': 'secret-token' })
    assert.equal(r.status, 200)
    assert.equal(r.json.text, 'hi')
  })
})

describe('auth disabled when AI_GATEWAY_TOKEN unset', () => {
  let s
  before(async () => {
    s = await startServer({ fetch: mockFetch(() => ({ json: anthropicReply('ok') })) })
  })
  after(() => s.close())

  test('no token required', async () => {
    const r = await post(s.base, '/v1/chat', { messages: [{ role: 'user', content: 'x' }] })
    assert.equal(r.status, 200)
  })
})
