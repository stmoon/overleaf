import { test, describe, after } from 'node:test'
import assert from 'node:assert/strict'
import { startServer, mockFetch, anthropicReply, openaiReply, post, get } from './helpers.js'
import { ANTHROPIC_URL, OPENAI_URL } from '../lib/providers.js'

describe('provider routing', () => {
  const servers = []
  after(() => Promise.all(servers.map(s => s.close())))
  async function start(opts) {
    const s = await startServer(opts)
    servers.push(s)
    return s
  }

  test('anthropic is the default and gets the right request shape', async () => {
    const fetch = mockFetch(() => ({ json: anthropicReply('Hello there') }))
    const s = await start({ fetch })
    const r = await post(s.base, '/v1/chat', {
      messages: [
        { role: 'user', content: 'q1' },
        { role: 'assistant', content: 'a1' },
        { role: 'user', content: 'q2' },
      ],
      context: 'DOC EXCERPT $x^2$',
      userId: 'u1',
      projectId: 'p1',
    })
    assert.equal(r.status, 200)
    assert.deepEqual(r.json, {
      text: 'Hello there',
      provider: 'anthropic',
      model: 'claude-sonnet-5-5',
      usage: { inputTokens: 11, outputTokens: 7 },
    })
    assert.equal(fetch.calls.length, 1)
    const { url, init, body } = fetch.calls[0]
    assert.equal(url, ANTHROPIC_URL)
    assert.equal(init.method, 'POST')
    assert.equal(init.headers['x-api-key'], 'sk-ant-test')
    assert.equal(init.headers['anthropic-version'], '2023-06-01')
    assert.equal(init.headers['content-type'], 'application/json')
    assert.equal(body.model, 'claude-sonnet-5-5')
    assert.equal(body.max_tokens, 4096)
    assert.match(body.system, /DOC EXCERPT \$x\^2\$/)
    assert.deepEqual(body.messages, [
      { role: 'user', content: 'q1' },
      { role: 'assistant', content: 'a1' },
      { role: 'user', content: 'q2' },
    ])
    // Refusal fallback is on by default for claude-sonnet-5-5
    assert.equal(body.fallbacks, 'default')
    assert.equal(init.headers['anthropic-beta'], 'server-side-fallback-2026-07-01')
  })

  test('ANTHROPIC_FALLBACKS=off and custom model / max tokens', async () => {
    const fetch = mockFetch(() => ({ json: anthropicReply('x', { model: 'claude-haiku-5-5' }) }))
    const s = await start({
      fetch,
      env: { ANTHROPIC_FALLBACKS: 'off', ANTHROPIC_MODEL: 'claude-haiku-5-5', AI_MAX_TOKENS: '1000' },
    })
    const r = await post(s.base, '/v1/define', { word: 'salient' })
    assert.equal(r.status, 200)
    const { init, body } = fetch.calls[0]
    assert.equal(body.model, 'claude-haiku-5-5')
    assert.equal(body.max_tokens, 1000)
    assert.equal(body.fallbacks, undefined)
    assert.equal(init.headers['anthropic-beta'], undefined)
  })

  test('openai routing: bearer key, system prompt as first message', async () => {
    const fetch = mockFetch(() => ({ json: openaiReply('GPT says hi') }))
    const s = await start({ fetch })
    const r = await post(s.base, '/v1/chat', {
      provider: 'openai',
      messages: [{ role: 'user', content: 'hello' }],
      context: 'CTX',
    })
    assert.equal(r.status, 200)
    assert.deepEqual(r.json, {
      text: 'GPT says hi',
      provider: 'openai',
      model: 'gpt-4.1-2025-04-14',
      usage: { inputTokens: 13, outputTokens: 5 },
    })
    const { url, init, body } = fetch.calls[0]
    assert.equal(url, OPENAI_URL)
    assert.equal(init.headers.authorization, 'Bearer sk-openai-test')
    assert.equal(body.model, 'gpt-4.1')
    assert.equal(body.max_completion_tokens, 4096)
    assert.equal(body.messages[0].role, 'system')
    assert.match(body.messages[0].content, /CTX/)
    assert.deepEqual(body.messages[1], { role: 'user', content: 'hello' })
  })

  test('rewrite and define prompts reach the provider', async () => {
    const fetch = mockFetch(({ url }) =>
      url === OPENAI_URL ? { json: openaiReply('정의') } : { json: anthropicReply('rewritten') }
    )
    const s = await start({ fetch })
    const rw = await post(s.base, '/v1/rewrite', {
      instruction: 'make it concise',
      text: 'We show that $f(x)$ holds [@smith2020].',
      context: 'previous paragraph',
      format: 'latex',
    })
    assert.equal(rw.status, 200)
    assert.equal(rw.json.text, 'rewritten')
    const rb = fetch.calls[0].body
    assert.match(rb.system, /ONLY the replacement text/)
    assert.match(rb.system, /no code fences/)
    assert.match(rb.system, /LaTeX/)
    assert.match(rb.messages[0].content, /<selected_text>\nWe show that \$f\(x\)\$ holds \[@smith2020\]\.\n<\/selected_text>/)
    assert.match(rb.messages[0].content, /<surrounding_text>\nprevious paragraph/)

    const df = await post(s.base, '/v1/define', { provider: 'openai', word: 'salient', sentence: 'The salient feature is X.' })
    assert.equal(df.status, 200)
    assert.equal(df.json.text, '정의')
    const db = fetch.calls[1].body
    assert.match(db.messages[0].content, /Korean/)
    assert.match(db.messages[1].content, /<word>salient<\/word>/)
    assert.match(db.messages[1].content, /The salient feature is X\./)
  })

  test('503 when the chosen provider key is missing', async () => {
    const fetch = mockFetch(() => ({ json: anthropicReply('x') }))
    const s = await start({ fetch, env: { OPENAI_API_KEY: '' } })
    const h = await get(s.base, '/health')
    assert.deepEqual(h.json.providers, { anthropic: true, openai: false })
    const r = await post(s.base, '/v1/chat', { provider: 'openai', messages: [{ role: 'user', content: 'x' }] })
    assert.equal(r.status, 503)
    assert.match(r.json.error, /openai/)
    assert.equal(fetch.calls.length, 0)
    // the other provider still works
    const ok = await post(s.base, '/v1/chat', { messages: [{ role: 'user', content: 'x' }] })
    assert.equal(ok.status, 200)
  })

  test('502 on upstream HTTP error, with provider', async () => {
    const fetch = mockFetch(() => ({ status: 529, json: { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } } }))
    const s = await start({ fetch })
    const r = await post(s.base, '/v1/chat', { messages: [{ role: 'user', content: 'x' }] })
    assert.equal(r.status, 502)
    assert.equal(r.json.provider, 'anthropic')
    assert.match(r.json.error, /Overloaded/)
  })

  test('502 on network failure, timeout and refusal', async () => {
    const netFail = async () => {
      throw new TypeError('fetch failed')
    }
    const s1 = await start({ fetch: netFail })
    const r1 = await post(s1.base, '/v1/chat', { provider: 'openai', messages: [{ role: 'user', content: 'x' }] })
    assert.equal(r1.status, 502)
    assert.equal(r1.json.provider, 'openai')

    const slow = (url, init) =>
      new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)))
    const s2 = await start({ fetch: slow, env: { AI_TIMEOUT_MS: '50' } })
    const r2 = await post(s2.base, '/v1/chat', { messages: [{ role: 'user', content: 'x' }] })
    assert.equal(r2.status, 502)
    assert.match(r2.json.error, /timeout/)

    const refuse = mockFetch(() => ({
      json: { ...anthropicReply(''), content: [], stop_reason: 'refusal', stop_details: { type: 'refusal', category: 'cyber' } },
    }))
    const s3 = await start({ fetch: refuse })
    const r3 = await post(s3.base, '/v1/chat', { messages: [{ role: 'user', content: 'x' }] })
    assert.equal(r3.status, 502)
    assert.match(r3.json.error, /declined/)
  })
})
