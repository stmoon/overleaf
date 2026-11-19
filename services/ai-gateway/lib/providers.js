// Raw-HTTP clients for Anthropic and OpenAI (no SDK: this service has zero
// npm dependencies by design).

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
  return provider === 'anthropic' ? Boolean(config.anthropicKey) : Boolean(config.openaiKey)
}

export function callProvider(provider, args) {
  return provider === 'openai' ? callOpenAI(args) : callAnthropic(args)
}
