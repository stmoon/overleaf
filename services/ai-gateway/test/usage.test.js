import { test, describe, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { startServer, mockFetch, anthropicReply, openaiReply, post, get } from './helpers.js'
import { createUsageLog } from '../lib/usage.js'
import { OPENAI_URL } from '../lib/providers.js'

describe('usage logging', () => {
  const servers = []
  after(() => Promise.all(servers.map(s => s.close())))

  test('one line per request, no keys or text, parent dir created', async () => {
    const fetch = mockFetch(({ url }) =>
      url === OPENAI_URL ? { json: openaiReply('o', { input: 3, output: 4 }) } : { json: anthropicReply('a', { input: 10, output: 20 }) }
    )
    const s = await startServer({ fetch, env: { OPENAI_API_KEY: '' } })
    servers.push(s)

    await post(s.base, '/v1/chat', { messages: [{ role: 'user', content: 'SECRET PROMPT TEXT' }], userId: 'alice', projectId: 'p1' })
    await post(s.base, '/v1/rewrite', { instruction: 'shorter', text: 'SECRET SELECTION', userId: 'alice' })
    await post(s.base, '/v1/define', { provider: 'openai', word: 'salient', userId: 'bob' }) // 503
    await post(s.base, '/v1/define', { userId: 'bob' }) // 400

    const lines = await s.readLog()
    assert.equal(lines.length, 4)

    const [chat, rewrite, unavailable, invalid] = lines
    assert.equal(chat.endpoint, '/v1/chat')
    assert.equal(chat.provider, 'anthropic')
    assert.equal(chat.model, 'claude-sonnet-5-5')
    assert.equal(chat.userId, 'alice')
    assert.equal(chat.projectId, 'p1')
    assert.equal(chat.inputTokens, 10)
    assert.equal(chat.outputTokens, 20)
    assert.equal(chat.ok, true)
    assert.equal(typeof chat.ms, 'number')
    assert.ok(!Number.isNaN(Date.parse(chat.ts)))
    assert.equal('error' in chat, false)
    assert.deepEqual(Object.keys(chat).sort(), [
      'endpoint', 'inputTokens', 'model', 'ms', 'ok', 'outputTokens', 'projectId', 'provider', 'ts', 'userId',
    ])

    assert.equal(rewrite.endpoint, '/v1/rewrite')
    assert.equal(rewrite.projectId, null)

    assert.equal(unavailable.ok, false)
    assert.equal(unavailable.provider, 'openai')
    assert.match(unavailable.error, /not configured/)

    assert.equal(invalid.ok, false)
    assert.match(invalid.error, /word/)

    const raw = await fs.readFile(s.logPath, 'utf8')
    assert.doesNotMatch(raw, /SECRET/)
    assert.doesNotMatch(raw, /sk-ant-test|sk-openai-test/)
  })

  test('log write failure does not fail the request', async () => {
    // Make the log path's parent a regular file so mkdir/append fail.
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ai-gateway-badlog-'))
    const blocker = path.join(dir, 'blocker')
    await fs.writeFile(blocker, 'x')
    const s = await startServer({
      fetch: mockFetch(() => ({ json: anthropicReply('still fine') })),
      env: { USAGE_LOG_PATH: path.join(blocker, 'sub', 'usage.jsonl') },
    })
    servers.push(s)
    const origError = console.error
    console.error = () => {}
    try {
      const r = await post(s.base, '/v1/chat', { messages: [{ role: 'user', content: 'x' }] })
      assert.equal(r.status, 200)
      assert.equal(r.json.text, 'still fine')
    } finally {
      console.error = origError
      await fs.rm(dir, { recursive: true, force: true })
    }
  })

  test('GET /v1/usage aggregates per user/provider and honours since', async () => {
    const fetch = mockFetch(({ url }) =>
      url === OPENAI_URL ? { json: openaiReply('o', { input: 3, output: 4 }) } : { json: anthropicReply('a', { input: 10, output: 20 }) }
    )
    const s = await startServer({ fetch })
    servers.push(s)

    // Pre-existing old entry that `since` should exclude.
    await fs.mkdir(path.dirname(s.logPath), { recursive: true })
    await fs.writeFile(
      s.logPath,
      JSON.stringify({ ts: '2020-01-01T00:00:00.000Z', endpoint: '/v1/chat', provider: 'anthropic', model: 'm', userId: 'alice', projectId: null, inputTokens: 1000, outputTokens: 1000, ms: 1, ok: true }) +
        '\nnot-json-garbage\n'
    )

    await post(s.base, '/v1/chat', { messages: [{ role: 'user', content: 'x' }], userId: 'alice' })
    await post(s.base, '/v1/chat', { messages: [{ role: 'user', content: 'x' }], userId: 'alice' })
    await post(s.base, '/v1/chat', { provider: 'openai', messages: [{ role: 'user', content: 'x' }], userId: 'alice' })
    await post(s.base, '/v1/define', { word: 'w', userId: 'bob' })

    const all = await get(s.base, '/v1/usage')
    assert.equal(all.status, 200)
    assert.equal(all.json.since, null)
    assert.equal(all.json.totals.requests, 5)

    const recent = await get(s.base, '/v1/usage?since=2024-01-01T00:00:00Z')
    assert.equal(recent.json.since, '2024-01-01T00:00:00.000Z')
    assert.deepEqual(recent.json.totals, { requests: 4, ok: 4, errors: 0, inputTokens: 33, outputTokens: 64 })
    assert.deepEqual(recent.json.rows, [
      { userId: 'alice', provider: 'anthropic', requests: 2, ok: 2, errors: 0, inputTokens: 20, outputTokens: 40 },
      { userId: 'alice', provider: 'openai', requests: 1, ok: 1, errors: 0, inputTokens: 3, outputTokens: 4 },
      { userId: 'bob', provider: 'anthropic', requests: 1, ok: 1, errors: 0, inputTokens: 10, outputTokens: 20 },
    ])
  })

  test('aggregate on a missing file is empty', async () => {
    const log = createUsageLog(path.join(os.tmpdir(), `ai-gw-missing-${process.pid}-${Date.now()}`, 'u.jsonl'))
    const agg = await log.aggregate(null)
    assert.deepEqual(agg.rows, [])
    assert.equal(agg.totals.requests, 0)
  })
})
