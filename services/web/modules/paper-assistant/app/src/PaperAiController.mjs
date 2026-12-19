// 편집기 → ai-gateway 중계. 사용자·프로젝트 ID 를 붙여 사용량을 기록하게 한다.
import SessionManager from '../../../../app/src/Features/Authentication/SessionManager.mjs'
import logger from '@overleaf/logger'
import AuthorizationManager from '../../../../app/src/Features/Authorization/AuthorizationManager.mjs'
import TokenAccessHandler from '../../../../app/src/Features/TokenAccess/TokenAccessHandler.mjs'
import PaperServiceClient, { PaperServiceError } from './PaperServiceClient.mjs'
import { persistReading, readReading } from './ReadingFile.mjs'

const PROVIDERS = ['anthropic', 'openai']
const MAX_CONTEXT = 60_000

export function sendServiceError(res, err, next) {
  if (err instanceof PaperServiceError) {
    // 서비스 쪽 5xx 는 500 으로: 502·503·504 는 앞단 프록시(Cloudflare 등)가 자기 오류 화면으로 바꿔
    // 이유(예: Claude 로그인 만료)가 화면에 "Bad Gateway" 로만 보였다
    const status = err.status && err.status >= 400 ? (err.status >= 500 ? 500 : err.status) : 500
    if (err.status) res.set('X-Paper-Upstream-Status', String(err.status))
    return res.status(status).json(err.body || { error: err.message })
  }
  return next(err)
}

function provider(value) {
  return PROVIDERS.includes(value) ? value : 'anthropic'
}

function clip(value, max = MAX_CONTEXT) {
  if (typeof value !== 'string') return undefined
  return value.length > max ? value.slice(0, max) : value
}

function identity(req) {
  return {
    userId: SessionManager.getLoggedInUserId(req.session)?.toString(),
    projectId: req.params.Project_id,
  }
}

async function status(req, res, next) {
  try {
    const health = await PaperServiceClient.ai('GET', '/health', {
      timeout: 5000,
    })
    res.json({ available: true, providers: health.providers || {} })
  } catch (err) {
    res.json({ available: false, providers: {} })
  }
}

async function chat(req, res, next) {
  const { messages, context } = req.body || {}
  if (!Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({ error: 'messages 가 필요합니다.' })
  }
  try {
    const result = await PaperServiceClient.ai('POST', '/v1/chat', {
      body: {
        provider: provider(req.body.provider),
        messages: messages
          .filter(m => m && typeof m.content === 'string')
          .slice(-30)
          .map(m => ({
            role: m.role === 'assistant' ? 'assistant' : 'user',
            content: clip(m.content, 20_000),
          })),
        context: clip(context),
        ...identity(req),
      },
    })
    res.json(result)
  } catch (err) {
    sendServiceError(res, err, next)
  }
}

async function rewrite(req, res, next) {
  const { instruction, text, context, format } = req.body || {}
  if (!instruction || !text) {
    return res.status(400).json({ error: '지시문과 선택한 문단이 필요합니다.' })
  }
  try {
    const result = await PaperServiceClient.ai('POST', '/v1/rewrite', {
      body: {
        provider: provider(req.body.provider),
        instruction: clip(instruction, 4000),
        text: clip(text, 30_000),
        context: clip(context, 20_000),
        format: format === 'latex' ? 'latex' : 'markdown',
        ...identity(req),
      },
    })
    res.json(result)
  } catch (err) {
    sendServiceError(res, err, next)
  }
}

async function define(req, res, next) {
  const { word, sentence, brief, kind, context } = req.body || {}
  // explain: 문단 의미 해석 (sentence 자리에 문단 전체)
  const explain = kind === 'explain'
  const translate = kind === 'translate' || explain
  if (translate && (typeof sentence !== 'string' || !sentence.trim())) {
    return res.status(400).json({ error: '문장이 필요합니다.' })
  }
  if (!translate && (!word || typeof word !== 'string' || word.length > 200)) {
    return res.status(400).json({ error: '단어가 필요합니다.' })
  }
  try {
    const result = await PaperServiceClient.ai('POST', '/v1/define', {
      body: {
        provider: provider(req.body.provider),
        word: translate ? '-' : word,
        sentence: clip(sentence, explain ? 8000 : 2000),
        brief: brief === true,
        // 번역: 문장이 든 문단(과 앞 문단)을 문맥으로 함께 넘긴다
        ...(translate ? { kind: explain ? 'explain' : 'translate', context: clip(context, 8000) } : {}),
        ...identity(req),
      },
      timeout: 60_000,
    })
    res.json(result)
  } catch (err) {
    sendServiceError(res, err, next)
  }
}

// 단어 뜻·문장 해석 미리 준비 (PaperReviewer 방식).
// 해석의 본체는 프로젝트 안 reading.md 다: 열 때는 이 파일을 바로 읽고(AI 를 부르지 않는다),
// 편집기는 파일에 없는 단어·문장만 준비를 맡긴다. 준비가 끝나면 결과를 reading.md 에 합쳐 쓰고
// 원고에서 사라진 문장은 지운다. ai-gateway 의 저장소는 그 사이의 작업 공간일 뿐이다.
async function canWrite(req) {
  const userId = SessionManager.getLoggedInUserId(req.session)
  if (!userId) return false
  const token = TokenAccessHandler.promises.getRequestToken(req, req.params.Project_id)
  return AuthorizationManager.promises.canUserWriteProjectContent(
    userId,
    req.params.Project_id,
    token
  )
}

async function gatewayPrep(projectId) {
  return PaperServiceClient.ai('GET', `/v1/prep/${encodeURIComponent(projectId)}`, {
    timeout: 10_000,
  })
}

/** 파일에 쓴 뒤, 작업 공간에서도 파일에 남은 것만 남긴다 */
async function persist(req, prepared) {
  const projectId = req.params.Project_id
  const userId = SessionManager.getLoggedInUserId(req.session)
  const merged = await persistReading(projectId, userId, prepared)
  await PaperServiceClient.ai('POST', `/v1/prep/${encodeURIComponent(projectId)}/keep`, {
    body: {
      sentences: Object.keys(merged.sentences),
      words: Object.keys(merged.words),
    },
    timeout: 10_000,
  }).catch(err => logger.warn({ err, projectId }, 'paper-reading: keep failed'))
  return merged
}

/** 파일 내용 + 작업 공간 결과 (파일 쪽이 우선) */
function overlay(prepared, file) {
  return {
    ...prepared,
    words: { ...(prepared?.words || {}), ...file.words },
    sentences: { ...(prepared?.sentences || {}), ...file.sentences },
  }
}

async function prepGet(req, res, next) {
  const projectId = req.params.Project_id
  try {
    let prepared
    try {
      prepared = await gatewayPrep(projectId)
    } catch (err) {
      // AI 서비스가 없어도 파일의 해석은 보여 준다
      logger.warn({ err, projectId }, 'paper-reading: gateway prep unavailable')
      prepared = { status: 'idle', done: 0, total: 0, error: null, words: {}, sentences: {} }
    }
    const fresh =
      prepared.status !== 'running' &&
      (Object.keys(prepared.sentences || {}).length ||
        Object.keys(prepared.words || {}).length)
    if (fresh && (await canWrite(req))) {
      // 준비가 끝났다: 새 결과를 reading.md 에 합친다 (바뀐 게 없으면 쓰지 않는다)
      const merged = await persist(req, prepared)
      return res.json({ ...prepared, words: merged.words, sentences: merged.sentences })
    }
    res.json(overlay(prepared, await readReading(projectId)))
  } catch (err) {
    sendServiceError(res, err, next)
  }
}

async function prepStart(req, res, next) {
  const { words, sentences, context, paragraphs } = req.body || {}
  const strings = (v, max, each) =>
    Array.isArray(v)
      ? v.filter(x => typeof x === 'string' && x.length <= each).slice(0, max)
      : []
  const projectId = req.params.Project_id
  try {
    const result = await PaperServiceClient.ai(
      'POST',
      `/v1/prep/${encodeURIComponent(projectId)}`,
      {
        body: {
          provider: provider(req.body?.provider),
          context: clip(context, 4000),
          words: strings(words, 20_000, 40),
          sentences: strings(sentences, 5000, 1000),
          // 문단(번역 문맥): [[문장, ...], ...]
          paragraphs: Array.isArray(paragraphs)
            ? paragraphs.slice(0, 5000).map(p => strings(p, 300, 1000)).filter(p => p.length)
            : [],
        },
        timeout: 10_000,
      }
    )
    // 새로 물을 것이 없으면(문장을 지웠거나 작업 공간에 이미 있음) 바로 파일에 반영한다
    if (result.status !== 'running' && (await canWrite(req))) {
      await persist(req, await gatewayPrep(projectId)).catch(err =>
        logger.warn({ err, projectId }, 'paper-reading: persist failed')
      )
    }
    res.json(result)
  } catch (err) {
    sendServiceError(res, err, next)
  }
}

export default { status, chat, rewrite, define, prepGet, prepStart }
