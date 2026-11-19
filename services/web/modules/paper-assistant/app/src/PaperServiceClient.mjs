// ai-gateway / git-service 로 요청을 보내는 얇은 클라이언트.
// 두 서비스 모두 내부 네트워크에만 노출되고, X-Service-Token 으로 인증한다.
import Settings from '@overleaf/settings'
import OError from '@overleaf/o-error'

export class PaperServiceError extends OError {
  constructor(message, info) {
    super(message, info)
    this.status = info?.status
    this.body = info?.body
  }
}

export function getConfig() {
  const cfg = Settings.paperAssistant || {}
  return {
    aiGatewayUrl:
      cfg.aiGatewayUrl ||
      process.env.AI_GATEWAY_URL ||
      'http://ai-gateway:3080',
    aiGatewayToken: cfg.aiGatewayToken || process.env.AI_GATEWAY_TOKEN || '',
    gitServiceUrl:
      cfg.gitServiceUrl ||
      process.env.GIT_SERVICE_URL ||
      'http://git-service:3090',
    gitServiceToken: cfg.gitServiceToken || process.env.GIT_SERVICE_TOKEN || '',
    maxFileBytes:
      cfg.maxFileBytes ||
      parseInt(process.env.PAPER_GIT_MAX_FILE_MB || '20', 10) * 1024 * 1024,
  }
}

function buildUrl(base, path, query) {
  const url = new URL(
    path.replace(/^\//, ''),
    base.endsWith('/') ? base : base + '/'
  )
  for (const [key, value] of Object.entries(query || {})) {
    if (value != null && value !== '') {
      url.searchParams.set(key, String(value))
    }
  }
  return url
}

async function request(
  service,
  method,
  path,
  { body, query, raw, timeout } = {}
) {
  const cfg = getConfig()
  const base = service === 'ai' ? cfg.aiGatewayUrl : cfg.gitServiceUrl
  const token = service === 'ai' ? cfg.aiGatewayToken : cfg.gitServiceToken
  const headers = {}
  if (token) {
    headers['X-Service-Token'] = token
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
  }
  let response
  try {
    response = await fetch(buildUrl(base, path, query), {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeout || 180_000),
    })
  } catch (err) {
    throw new PaperServiceError(`${service} service unavailable`, {
      status: 503,
      body: {
        error: `${service === 'ai' ? 'AI' : 'Git'} 서비스에 연결할 수 없습니다.`,
      },
    }).withCause(err)
  }
  if (raw && response.ok) {
    return response
  }
  const text = await response.text()
  let parsed
  try {
    parsed = text ? JSON.parse(text) : {}
  } catch {
    parsed = { error: text }
  }
  if (!response.ok) {
    throw new PaperServiceError(`${service} service request failed`, {
      status: response.status,
      body: parsed,
    })
  }
  return parsed
}

export default {
  ai: (method, path, opts) => request('ai', method, path, opts),
  git: (method, path, opts) => request('git', method, path, opts),
}
