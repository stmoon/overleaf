import { test, describe, after } from 'node:test'
import assert from 'node:assert/strict'
import { stripWrappingFence } from '../lib/prompts.js'
import { startServer, mockFetch, anthropicReply, openaiReply, post } from './helpers.js'

describe('stripWrappingFence', () => {
  test('strips a wrapping fence with a language tag', () => {
    assert.equal(stripWrappingFence('```markdown\nNew text with $x$.\n```'), 'New text with $x$.')
  })
  test('strips a bare fence and surrounding whitespace', () => {
    assert.equal(stripWrappingFence('\n```\nline 1\nline 2\n```\n'), 'line 1\nline 2')
  })
  test('strips tilde fences and longer fences', () => {
    assert.equal(stripWrappingFence('~~~latex\n\\cite{a}\n~~~'), '\\cite{a}')
    assert.equal(stripWrappingFence('````\ninner ``` stays\n````'), 'inner ``` stays')
  })
  test('leaves text without a wrapping fence alone', () => {
    const t = 'Intro.\n\n```python\nprint(1)\n```\n\nOutro.'
    assert.equal(stripWrappingFence(t), t)
    assert.equal(stripWrappingFence('plain `code` text'), 'plain `code` text')
  })
})

describe('/v1/rewrite fence stripping end-to-end', () => {
  const servers = []
  after(() => Promise.all(servers.map(s => s.close())))

  test('anthropic output wrapped in a fence is unwrapped', async () => {
    const s = await startServer({ fetch: mockFetch(() => ({ json: anthropicReply('```markdown\nShort [@key].\n```') })) })
    servers.push(s)
    const r = await post(s.base, '/v1/rewrite', { instruction: 'shorten', text: 'Long text [@key].' })
    assert.equal(r.status, 200)
    assert.equal(r.json.text, 'Short [@key].')
  })

  test('openai output wrapped in a fence is unwrapped', async () => {
    const s = await startServer({ fetch: mockFetch(() => ({ json: openaiReply('```latex\nA \\ref{fig:1}.\n```') })) })
    servers.push(s)
    const r = await post(s.base, '/v1/rewrite', { provider: 'openai', instruction: 'x', text: 'y', format: 'latex' })
    assert.equal(r.json.text, 'A \\ref{fig:1}.')
  })

  test('chat output is NOT fence-stripped', async () => {
    const reply = '```\ncode\n```'
    const s = await startServer({ fetch: mockFetch(() => ({ json: anthropicReply(reply) })) })
    servers.push(s)
    const r = await post(s.base, '/v1/chat', { messages: [{ role: 'user', content: 'x' }] })
    assert.equal(r.json.text, reply)
  })
})
