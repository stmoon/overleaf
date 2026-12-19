import http from 'node:http'
import crypto from 'node:crypto'
import {
  PROVIDERS,
  ProviderError,
  callProvider,
  isConfigured,
} from './lib/providers.js'
import {
  buildChatPrompt,
  buildDefinePrompt,
  buildMeaningPrompt,
  buildTranslatePrompt,
  buildParagraphMeaningPrompt,
  buildRewritePrompt,
  stripWrappingFence,
} from './lib/prompts.js'
import { createUsageLog } from './lib/usage.js'
import { createPrep, createPrepStore, validProjectId } from './lib/prep.js'

export const MAX_BODY_BYTES = 2 * 1024 * 1024

export function loadConfig(env = process.env) {
  const int = (v, d) => {
    const n = Number.parseInt(v, 10)
    return Number.isFinite(n) && n > 0 ? n : d
  }
  return {
    port: int(env.PORT, 3080),
    host: env.HOST || '0.0.0.0',
    serviceToken: env.AI_GATEWAY_TOKEN || '',
    anthropicKey: env.ANTHROPIC_API_KEY || '',
    claudeCodeToken: env.CLAUDE_CODE_OAUTH_TOKEN || '',
    claudeBin: env.CLAUDE_BIN || 'claude',
    openaiKey: env.OPENAI_API_KEY || '',
    anthropicModel: env.ANTHROPIC_MODEL || 'claude-sonnet-5-5',
    openaiModel: env.OPENAI_MODEL || 'gpt-4.1',
    anthropicFallbacks: (env.ANTHROPIC_FALLBACKS || 'auto').toLowerCase(),
    usageLogPath: env.USAGE_LOG_PATH || '/var/lib/ai-gateway/usage.jsonl',
    prepDir: env.PREP_DIR || '/var/lib/ai-gateway/prep',
    maxTokens: int(env.AI_MAX_TOKENS, 4096),
    timeoutMs: int(env.AI_TIMEOUT_MS, 120000),
  }
}

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length'])
    if (declared > MAX_BODY_BYTES) {
      reject(new HttpError(413, 'request body too large'))
      req.resume()
      return
    }
    const chunks = []
    let size = 0
    let aborted = false
    req.on('data', chunk => {
      if (aborted) return
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        aborted = true
        reject(new HttpError(413, 'request body too large'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (aborted) return
      const raw = Buffer.concat(chunks).toString('utf8')
      if (!raw.trim()) return reject(new HttpError(400, 'request body must be JSON'))
      try {
        const parsed = JSON.parse(raw)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return reject(new HttpError(400, 'request body must be a JSON object'))
        }
        resolve(parsed)
      } catch {
        reject(new HttpError(400, 'invalid JSON'))
      }
    })
    req.on('error', reject)
  })
}

function tokenMatches(given, expected) {
  if (typeof given !== 'string') return false
  const a = crypto.createHash('sha256').update(given).digest()
  const b = crypto.createHash('sha256').update(expected).digest()
  return crypto.timingSafeEqual(a, b)
}

// ---- validation ----------------------------------------------------------

function bad(msg) {
  throw new HttpError(400, msg)
}

function optString(body, field, { allowNumber = false } = {}) {
  const v = body[field]
  if (v === undefined || v === null || v === '') return undefined
  if (allowNumber && typeof v === 'number') return String(v)
  if (typeof v !== 'string') bad(`${field} must be a string`)
  return v
}

function reqString(body, field) {
  const v = body[field]
  if (typeof v !== 'string' || !v.trim()) bad(`${field} is required and must be a non-empty string`)
  return v
}

function common(body) {
  const provider = body.provider ?? 'anthropic'
  if (!PROVIDERS.includes(provider)) bad(`provider must be one of: ${PROVIDERS.join(', ')}`)
  return {
    provider,
    userId: optString(body, 'userId', { allowNumber: true }),
    projectId: optString(body, 'projectId', { allowNumber: true }),
  }
}

function validateChat(body) {
  const c = common(body)
  const { messages } = body
  if (!Array.isArray(messages) || messages.length === 0) {
    bad('messages must be a non-empty array')
  }
  messages.forEach((m, i) => {
    if (!m || typeof m !== 'object') bad(`messages[${i}] must be an object`)
    if (m.role !== 'user' && m.role !== 'assistant') {
      bad(`messages[${i}].role must be 'user' or 'assistant'`)
    }
    if (typeof m.content !== 'string' || !m.content.trim()) {
      bad(`messages[${i}].content must be a non-empty string`)
    }
  })
  if (messages[0].role !== 'user') bad('the first message must have role user')
  if (messages[messages.length - 1].role !== 'user') bad('the last message must have role user')
  return {
    ...c,
    prompt: buildChatPrompt({
      messages: messages.map(m => ({ role: m.role, content: m.content })),
      context: optString(body, 'context'),
    }),
  }
}

function validateRewrite(body) {
  const c = common(body)
  const format = body.format ?? 'markdown'
  if (format !== 'markdown' && format !== 'latex') bad("format must be 'markdown' or 'latex'")
  return {
    ...c,
    prompt: buildRewritePrompt({
      instruction: reqString(body, 'instruction'),
      text: reqString(body, 'text'),
      context: optString(body, 'context'),
      format,
    }),
    postprocess: stripWrappingFence,
  }
}

function validateDefine(body) {
  const c = common(body)
  if (body.kind === 'explain') {
    const paragraph = reqString(body, 'sentence')
    if (paragraph.length > 8000) bad('sentence must be at most 8000 characters')
    const context = optString(body, 'context')
    if (context && context.length > 8000) bad('context must be at most 8000 characters')
    return {
      ...c,
      prompt: buildParagraphMeaningPrompt({ paragraph: paragraph.trim(), context: context?.trim() || undefined }),
      postprocess: t => t.trim(),
    }
  }
  if (body.kind === 'translate') {
    const sentence = reqString(body, 'sentence')
    if (sentence.length > 2000) bad('sentence must be at most 2000 characters')
    const context = optString(body, 'context')
    if (context && context.length > 8000) bad('context must be at most 8000 characters')
    return {
      ...c,
      prompt: buildTranslatePrompt({ sentence: sentence.trim(), context: context?.trim() || undefined }),
      postprocess: t => t.trim(),
    }
  }
  const word = reqString(body, 'word')
  if (word.length > 200) bad('word must be at most 200 characters')
  return {
    ...c,
    prompt: (body.brief === true ? buildMeaningPrompt : buildDefinePrompt)({
      word: word.trim(),
      sentence: optString(body, 'sentence'),
    }),
    postprocess: t => t.trim(),
  }
}

const AI_ROUTES = {
  '/v1/chat': validateChat,
  '/v1/rewrite': validateRewrite,
  '/v1/define': validateDefine,
}

// ---- server --------------------------------------------------------------

export function createServer(
  config,
  { fetch: fetchImpl = globalThis.fetch, usageLog, logger = console, prep: prepImpl } = {}
) {
  const usage = usageLog || createUsageLog(config.usageLogPath)

  // 단어 뜻 미리 준비: 묶음 하나 = 모델 호출 하나, 사용량도 기록한다
  const prep =
    prepImpl ||
    createPrep({
      store: createPrepStore(config.prepDir),
      logger,
      async ask({ provider, system, prompt, schema }) {
        const started = Date.now()
        const entry = {
          ts: new Date(started).toISOString(),
          endpoint: '/v1/prep',
          provider,
          model: provider === 'openai' ? config.openaiModel : config.anthropicModel,
          userId: null,
          projectId: null,
          inputTokens: 0,
          outputTokens: 0,
          ms: 0,
          ok: false,
        }
        try {
          const result = await callProvider(provider, {
            fetchImpl,
            config: { ...config, maxTokens: Math.max(config.maxTokens, 16000) },
            system,
            messages: [{ role: 'user', content: prompt }],
            schema,
            effort: 'low',
          })
          Object.assign(entry, {
            ok: true,
            model: result.model,
            inputTokens: result.usage.inputTokens,
            outputTokens: result.usage.outputTokens,
          })
          return result.text
        } catch (err) {
          entry.error = err?.message || String(err)
          // 키가 틀렸거나 사용 한도: 이번 작업은 그만 묻는다
          if (err instanceof ProviderError && [401, 403, 429].includes(err.status)) err.fatal = true
          if (/usage limit|rate limit|not logged in|authenticat|invalid api key|oauth/i.test(entry.error)) err.fatal = true
          throw err
        } finally {
          entry.ms = Date.now() - started
          await usage.record(entry)
        }
      },
    })

  async function handlePrep(req, res, projectId) {
    if (!validProjectId(projectId)) return sendJson(res, 400, { error: 'invalid project id' })
    if (req.method === 'GET') return sendJson(res, 200, await prep.get(projectId))
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'method not allowed' })
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      return sendJson(res, err.status || 400, { error: err.message })
    }
    const provider = body.provider ?? 'anthropic'
    if (!PROVIDERS.includes(provider)) return sendJson(res, 400, { error: 'invalid provider' })
    if (!isConfigured(config, provider)) {
      return sendJson(res, 503, { error: `provider '${provider}' is not configured` })
    }
    const list = v => (Array.isArray(v) ? v.filter(x => typeof x === 'string') : [])
    const result = await prep.start(projectId, {
      provider,
      context: typeof body.context === 'string' ? body.context : '',
      words: list(body.words),
      sentences: list(body.sentences),
      // 문단(선택): [[문장, ...], ...] — 번역 문맥으로만 쓴다
      paragraphs: Array.isArray(body.paragraphs) ? body.paragraphs : [],
    })
    return sendJson(res, 202, result)
  }

  async function handleKeep(req, res, projectId) {
    if (!validProjectId(projectId)) return sendJson(res, 400, { error: 'invalid project id' })
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'method not allowed' })
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      return sendJson(res, err.status || 400, { error: err.message })
    }
    const list = v => (Array.isArray(v) ? v.filter(x => typeof x === 'string') : [])
    return sendJson(
      res,
      200,
      await prep.keep(projectId, { words: list(body.words), sentences: list(body.sentences) })
    )
  }

  async function handleAi(req, res, endpoint, validate) {
    const started = Date.now()
    const entry = {
      ts: new Date(started).toISOString(),
      endpoint,
      provider: null,
      model: null,
      userId: null,
      projectId: null,
      inputTokens: 0,
      outputTokens: 0,
      ms: 0,
      ok: false,
    }
    let status = 200
    let payload
    try {
      const body = await readJsonBody(req)
      // Best-effort attribution even if validation fails below.
      if (typeof body.userId === 'string' || typeof body.userId === 'number') entry.userId = String(body.userId)
      if (typeof body.projectId === 'string' || typeof body.projectId === 'number') entry.projectId = String(body.projectId)
      if (PROVIDERS.includes(body.provider ?? 'anthropic')) entry.provider = body.provider ?? 'anthropic'

      const v = validate(body)
      entry.provider = v.provider
      entry.model = v.provider === 'openai' ? config.openaiModel : config.anthropicModel

      if (!isConfigured(config, v.provider)) {
        throw new HttpError(503, `provider '${v.provider}' is not configured`)
      }

      const result = await callProvider(v.provider, {
        fetchImpl,
        config,
        system: v.prompt.system,
        messages: v.prompt.messages,
      })
      const text = v.postprocess ? v.postprocess(result.text) : result.text
      entry.model = result.model
      entry.inputTokens = result.usage.inputTokens
      entry.outputTokens = result.usage.outputTokens
      entry.ok = true
      payload = { text, provider: v.provider, model: result.model, usage: result.usage }
    } catch (err) {
      if (err instanceof ProviderError) {
        status = 502
        payload = { error: err.message, provider: err.provider }
      } else if (err instanceof HttpError) {
        status = err.status
        payload = { error: err.message }
      } else {
        logger.error('[ai-gateway] unexpected error', err)
        status = 500
        payload = { error: 'internal error' }
      }
      entry.error = payload.error
    }
    entry.ms = Date.now() - started
    await usage.record(entry)
    sendJson(res, status, payload)
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost')
    const { pathname } = url

    if (pathname === '/health') {
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'method not allowed' })
      return sendJson(res, 200, {
        ok: true,
        providers: { anthropic: isConfigured(config, 'anthropic'), openai: isConfigured(config, 'openai') },
      })
    }

    if (config.serviceToken && !tokenMatches(req.headers['x-service-token'], config.serviceToken)) {
      req.resume()
      return sendJson(res, 401, { error: 'unauthorized' })
    }

    const validate = AI_ROUTES[pathname]
    if (validate) {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'method not allowed' })
      return handleAi(req, res, pathname, validate)
    }

    const prepMatch = pathname.match(/^\/v1\/prep\/([^/]+)$/)
    if (prepMatch) return handlePrep(req, res, decodeURIComponent(prepMatch[1]))
    const keepMatch = pathname.match(/^\/v1\/prep\/([^/]+)\/keep$/)
    if (keepMatch) return handleKeep(req, res, decodeURIComponent(keepMatch[1]))

    if (pathname === '/v1/usage') {
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'method not allowed' })
      const sinceParam = url.searchParams.get('since')
      let since = null
      if (sinceParam) {
        since = new Date(sinceParam)
        if (Number.isNaN(since.getTime())) return sendJson(res, 400, { error: 'since must be an ISO date' })
      }
      return sendJson(res, 200, await usage.aggregate(since))
    }

    return sendJson(res, 404, { error: 'not found' })
  }

  return http.createServer((req, res) => {
    handle(req, res).catch(err => {
      logger.error('[ai-gateway] request failed', err)
      if (!res.headersSent) sendJson(res, 500, { error: 'internal error' })
      else res.end()
    })
  })
}
