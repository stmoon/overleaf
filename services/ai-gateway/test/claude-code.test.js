import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import Path from 'node:path'
import { callProvider, isConfigured, flattenMessages } from '../lib/providers.js'

// 가짜 claude CLI: 받은 인자·stdin·환경을 결과에 담아 돌려준다
const FAKE = `#!/usr/bin/env node
let input = ''
process.stdin.on('data', d => (input += d))
process.stdin.on('end', () => {
  const args = process.argv.slice(2)
  console.log(JSON.stringify({
    type: 'result', subtype: 'success', is_error: false,
    result: JSON.stringify({ args, input, token: process.env.CLAUDE_CODE_OAUTH_TOKEN, apiKey: process.env.ANTHROPIC_API_KEY || null, cwd: process.cwd() }),
    usage: { input_tokens: 11, output_tokens: 7 },
    modelUsage: { 'claude-sonnet-5-5': {} },
  }))
})
`

describe('Claude Code CLI (구독 토큰)', () => {
  let dir, bin
  before(async () => {
    dir = await fs.mkdtemp(Path.join(os.tmpdir(), 'fake-claude-'))
    bin = Path.join(dir, 'claude')
    await fs.writeFile(bin, FAKE, { mode: 0o755 })
  })
  after(() => fs.rm(dir, { recursive: true, force: true }))

  const config = () => ({
    anthropicKey: '',
    claudeCodeToken: 'tok-123',
    claudeBin: bin,
    anthropicModel: 'claude-sonnet-5-5',
    timeoutMs: 10000,
  })

  test('토큰만 있어도 anthropic 이 설정된 것으로 본다', () => {
    assert.equal(isConfigured(config(), 'anthropic'), true)
    assert.equal(isConfigured({ ...config(), claudeCodeToken: '' }, 'anthropic'), false)
  })

  test('API 키 없이 토큰으로 claude -p 를 도구 없이 실행한다', async () => {
    process.env.ANTHROPIC_API_KEY = 'should-not-leak'
    try {
      const r = await callProvider('anthropic', {
        config: config(),
        system: 'SYS',
        messages: [{ role: 'user', content: '단어 뜻' }],
      })
      const seen = JSON.parse(r.text)
      assert.equal(seen.token, 'tok-123')
      assert.equal(seen.apiKey, null, 'API 키는 CLI 에 넘기지 않는다')
      assert.equal(seen.input, '단어 뜻')
      assert.ok(seen.args.includes('-p'))
      assert.deepEqual(seen.args.slice(seen.args.indexOf('--system-prompt'), seen.args.indexOf('--system-prompt') + 2), ['--system-prompt', 'SYS'])
      assert.deepEqual(seen.args.slice(seen.args.indexOf('--tools'), seen.args.indexOf('--tools') + 2), ['--tools', ''])
      assert.match(seen.cwd, /claude-gw-/)
      assert.equal(r.model, 'claude-sonnet-5-5')
      assert.deepEqual(r.usage, { inputTokens: 11, outputTokens: 7 })
    } finally {
      delete process.env.ANTHROPIC_API_KEY
    }
  })

  test('CLI 가 오류를 돌려주면 ProviderError', async () => {
    const failBin = Path.join(dir, 'claude-fail')
    await fs.writeFile(
      failBin,
      `#!/usr/bin/env node\nprocess.stdin.resume();process.stdin.on('end',()=>console.log(JSON.stringify({type:'result',subtype:'success',is_error:true,result:'Invalid API key'})))\n`,
      { mode: 0o755 }
    )
    await assert.rejects(
      callProvider('anthropic', {
        config: { ...config(), claudeBin: failBin },
        system: 's',
        messages: [{ role: 'user', content: 'x' }],
      }),
      err => err.name === 'ProviderError' && /Invalid API key/.test(err.message)
    )
  })

  test('여러 턴 대화는 한 프롬프트로 합친다', () => {
    const p = flattenMessages([
      { role: 'user', content: 'q1' },
      { role: 'assistant', content: 'a1' },
      { role: 'user', content: 'q2' },
    ])
    assert.match(p, /<user>\nq1\n<\/user>[\s\S]*<assistant>\na1\n<\/assistant>[\s\S]*<user>\nq2\n<\/user>/)
  })
})
