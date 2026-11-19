import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createServer, loadConfig } from '../app.js'

export function anthropicReply(text, { model = 'claude-sonnet-5-5', input = 11, output = 7, stop = 'end_turn' } = {}) {
  return {
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model,
    content: [
      { type: 'thinking', thinking: '', signature: 'x' },
      { type: 'text', text },
    ],
    stop_reason: stop,
    usage: { input_tokens: input, output_tokens: output },
  }
}

export function openaiReply(text, { model = 'gpt-4.1-2025-04-14', input = 13, output = 5 } = {}) {
  return {
    id: 'chatcmpl-test',
    object: 'chat.completion',
    model,
    choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
    usage: { prompt_tokens: input, completion_tokens: output, total_tokens: input + output },
  }
}

// A fetch mock that records calls and answers with `respond(url, init)`.
export function mockFetch(respond) {
  const calls = []
  const fn = async (url, init) => {
    const call = { url: String(url), init, body: init?.body ? JSON.parse(init.body) : undefined }
    calls.push(call)
    const r = await respond(call)
    const status = r.status ?? 200
    return new Response(JSON.stringify(r.json), {
      status,
      headers: { 'content-type': 'application/json' },
    })
  }
  fn.calls = calls
  return fn
}

export async function startServer({ env = {}, fetch } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ai-gateway-test-'))
  const logPath = path.join(dir, 'nested', 'usage.jsonl')
  const config = loadConfig({
    ANTHROPIC_API_KEY: 'sk-ant-test',
    OPENAI_API_KEY: 'sk-openai-test',
    USAGE_LOG_PATH: logPath,
    ...env,
  })
  const server = createServer(config, { fetch, logger: { error() {} } })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  return {
    base,
    config,
    logPath,
    async readLog() {
      try {
        const raw = await fs.readFile(logPath, 'utf8')
        return raw.trim().split('\n').filter(Boolean).map(l => JSON.parse(l))
      } catch (err) {
        if (err.code === 'ENOENT') return []
        throw err
      }
    },
    async close() {
      await new Promise(resolve => server.close(resolve))
      await fs.rm(dir, { recursive: true, force: true })
    },
  }
}

export async function post(base, p, body, headers = {}) {
  const res = await fetch(base + p, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
  return { status: res.status, json: await res.json() }
}

export async function get(base, p, headers = {}) {
  const res = await fetch(base + p, { headers })
  return { status: res.status, json: await res.json() }
}
