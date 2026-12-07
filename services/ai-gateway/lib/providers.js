// Raw-HTTP clients for Anthropic and OpenAI (no SDK: this service has zero
// npm dependencies by design).
//
// Claude 는 두 가지 방식으로 부를 수 있다.
//  - ANTHROPIC_API_KEY: Messages API 직접 호출 (사용량 과금)
//  - CLAUDE_CODE_OAUTH_TOKEN: Claude Code CLI(`claude -p`)를 비대화로 실행
//    (`claude setup-token` 으로 받은 구독 토큰, API 과금 없음). API 키가 없을 때 쓴다.
import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import Path from 'node:path'

export const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages'
export const OPENAI_URL = 'https://api.openai.com/v1/chat/completions'
export const ANTHROPIC_VERSION = '2023-06-01'
export const ANTHROPIC_FALLBACK_BETA = 'server-side-fallback-2026-07-01'

// Models that accept the server-side refusal fallback (`fallbacks: "default"`).
const FALLBACK_MODELS = /^claude-(sonnet-5-5|opus-5|fable-5|mythos-5)/

export class ProviderError extends Error {
  constructor(message, { provider, status } = {}) {
    super(message)
    this.name = 'ProviderError'
    this.provider = provider
    this.status = status // upstream HTTP status, if any
  }
}

export const PROVIDERS = ['anthropic', 'openai']

export function useAnthropicFallbacks(config) {
  if (config.anthropicFallbacks === 'on') return true
  if (config.anthropicFallbacks === 'off') return false
  return FALLBACK_MODELS.test(config.anthropicModel)
}

async function postJson({ fetchImpl, url, headers, body, timeoutMs, provider }) {
  let res
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (err) {
    const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError'
    throw new ProviderError(
      timedOut ? `upstream timeout after ${timeoutMs}ms` : `upstream request failed: ${err?.message}`,
      { provider }
    )
  }
  let data
  try {
    data = await res.json()
  } catch {
    throw new ProviderError(`upstream returned non-JSON response (HTTP ${res.status})`, {
      provider,
      status: res.status,
    })
  }
  if (!res.ok) {
    const msg = data?.error?.message || `HTTP ${res.status}`
    throw new ProviderError(`upstream error: ${msg}`, { provider, status: res.status })
  }
  return data
}

export async function callAnthropic({ fetchImpl, config, system, messages }) {
  const provider = 'anthropic'
  const headers = {
    'x-api-key': config.anthropicKey,
    'anthropic-version': ANTHROPIC_VERSION,
    'content-type': 'application/json',
  }
  const body = {
    model: config.anthropicModel,
    max_tokens: config.maxTokens,
    system,
    messages,
  }
  if (useAnthropicFallbacks(config)) {
    // On a safety-classifier refusal, the API re-runs the request on a
    // fallback model inside the same call.
    headers['anthropic-beta'] = ANTHROPIC_FALLBACK_BETA
    body.fallbacks = 'default'
  }
  const data = await postJson({
    fetchImpl,
    url: ANTHROPIC_URL,
    headers,
    body,
    timeoutMs: config.timeoutMs,
    provider,
  })
  const text = (Array.isArray(data.content) ? data.content : [])
    .filter(b => b?.type === 'text' && typeof b.text === 'string')
    .map(b => b.text)
    .join('')
  if (data.stop_reason === 'refusal') {
    const category = data.stop_details?.category
    throw new ProviderError(`model declined the request${category ? ` (${category})` : ''}`, {
      provider,
    })
  }
  if (!text) {
    throw new ProviderError(`empty response (stop_reason: ${data.stop_reason})`, { provider })
  }
  return {
    text,
    model: data.model || config.anthropicModel,
    usage: {
      inputTokens: data.usage?.input_tokens ?? 0,
      outputTokens: data.usage?.output_tokens ?? 0,
    },
  }
}

/** 대화 기록을 claude -p 에 넘길 한 덩어리 프롬프트로 */
export function flattenMessages(messages) {
  if (messages.length === 1) return messages[0].content
  const turns = messages.map(m =>
    `<${m.role === 'assistant' ? 'assistant' : 'user'}>\n${m.content}\n</${m.role === 'assistant' ? 'assistant' : 'user'}>`
  )
  return (
    '아래는 지금까지의 대화다. 마지막 user 메시지에 답하라. 답만 쓰고 태그는 붙이지 마라.\n\n' +
    turns.join('\n\n')
  )
}

export async function callClaudeCode({ config, system, messages, schema, effort, spawnImpl = spawn }) {
  const provider = 'anthropic'
  // 빈 작업 폴더에서 실행: 프로젝트 CLAUDE.md·설정을 읽지 않게 한다
  const cwd = await fs.mkdtemp(Path.join(os.tmpdir(), 'claude-gw-'))
  const args = [
    '-p',
    '--output-format', 'json',
    '--model', config.anthropicModel,
    '--system-prompt', system,
    '--tools', '',
    // 구조화된 답(--json-schema)은 형식을 맞추느라 한 번 더 도는 일이 있다
    '--max-turns', schema ? '4' : '1',
    '--setting-sources', '',
    '--strict-mcp-config',
    '--disable-slash-commands',
  ]
  // 구조화된 답(JSON Schema)과 생각 수준: 단어 뜻 미리 준비(prep)에서 쓴다
  if (schema) args.push('--json-schema', JSON.stringify(schema))
  if (effort) args.push('--effort', effort)
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME || os.tmpdir(),
    CLAUDE_CODE_OAUTH_TOKEN: config.claudeCodeToken,
    DISABLE_AUTOUPDATER: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    DISABLE_TELEMETRY: '1',
  }
  try {
    const { code, stdout, stderr } = await new Promise((resolve, reject) => {
      const child = spawnImpl(config.claudeBin, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] })
      let stdout = ''
      let stderr = ''
      const timer = setTimeout(() => {
        child.kill('SIGKILL')
        reject(new ProviderError(`upstream timeout after ${config.timeoutMs}ms`, { provider }))
      }, config.timeoutMs)
      child.stdout.on('data', d => (stdout += d))
      child.stderr.on('data', d => (stderr += d))
      child.on('error', err => {
        clearTimeout(timer)
        reject(new ProviderError(`claude CLI failed to start: ${err.message}`, { provider }))
      })
      child.on('close', code => {
        clearTimeout(timer)
        resolve({ code, stdout, stderr })
      })
      child.stdin.end(flattenMessages(messages))
    })
    let data
    try {
      data = JSON.parse(stdout.trim().split('\n').pop())
    } catch {
      const detail = (stderr || stdout).trim().slice(0, 300)
      throw new ProviderError(`claude CLI error (exit ${code}): ${detail}`, { provider })
    }
    if (data.is_error || data.subtype !== 'success') {
      const detail = String(data.result || data.subtype || 'unknown error').slice(0, 300)
      throw new ProviderError(`claude CLI error: ${detail}`, { provider })
    }
    const text =
      schema && data.structured_output != null
        ? JSON.stringify(data.structured_output)
        : typeof data.result === 'string'
          ? data.result
          : ''
    if (!text) throw new ProviderError('empty response from claude CLI', { provider })
    const models = Object.keys(data.modelUsage || {})
    return {
      text,
      model: models[0] || config.anthropicModel,
      usage: {
        inputTokens: data.usage?.input_tokens ?? 0,
        outputTokens: data.usage?.output_tokens ?? 0,
      },
    }
  } finally {
    await fs.rm(cwd, { recursive: true, force: true })
  }
}

export async function callOpenAI({ fetchImpl, config, system, messages }) {
  const provider = 'openai'
  const data = await postJson({
    fetchImpl,
    url: OPENAI_URL,
    headers: {
      authorization: `Bearer ${config.openaiKey}`,
      'content-type': 'application/json',
    },
    body: {
      model: config.openaiModel,
      max_completion_tokens: config.maxTokens,
      messages: [{ role: 'system', content: system }, ...messages],
    },
    timeoutMs: config.timeoutMs,
    provider,
  })
  const choice = data.choices?.[0]
  const text = typeof choice?.message?.content === 'string' ? choice.message.content : ''
  if (!text) {
    const reason = choice?.message?.refusal ? 'model declined the request' : `empty response (finish_reason: ${choice?.finish_reason})`
    throw new ProviderError(reason, { provider })
  }
  return {
    text,
    model: data.model || config.openaiModel,
    usage: {
      inputTokens: data.usage?.prompt_tokens ?? 0,
      outputTokens: data.usage?.completion_tokens ?? 0,
    },
  }
}

export function isConfigured(config, provider) {
  return provider === 'anthropic'
    ? Boolean(config.anthropicKey || config.claudeCodeToken)
    : Boolean(config.openaiKey)
}

export function callProvider(provider, args) {
  if (provider === 'openai') return callOpenAI(args)
  // API 키가 있으면 API, 없고 구독 토큰만 있으면 Claude Code CLI
  if (!args.config.anthropicKey && args.config.claudeCodeToken) return callClaudeCode(args)
  return callAnthropic(args)
}
