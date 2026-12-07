// 편집기 → ai-gateway 중계. 사용자·프로젝트 ID 를 붙여 사용량을 기록하게 한다.
import SessionManager from '../../../../app/src/Features/Authentication/SessionManager.mjs'
import PaperServiceClient, { PaperServiceError } from './PaperServiceClient.mjs'

const PROVIDERS = ['anthropic', 'openai']
const MAX_CONTEXT = 60_000

export function sendServiceError(res, err, next) {
  if (err instanceof PaperServiceError) {
    return res
      .status(err.status && err.status >= 400 ? err.status : 502)
      .json(err.body || { error: err.message })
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
  const { word, sentence, brief, kind } = req.body || {}
  const translate = kind === 'translate'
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
        sentence: clip(sentence, 2000),
        brief: brief === true,
        ...(translate ? { kind: 'translate' } : {}),
        ...identity(req),
      },
      timeout: 60_000,
    })
    res.json(result)
  } catch (err) {
    sendServiceError(res, err, next)
  }
}

// 단어 뜻 미리 준비 (PaperReviewer 방식): 편집기가 아직 없는 단어·문장만 보낸다
async function prepGet(req, res, next) {
  try {
    res.json(
      await PaperServiceClient.ai(
        'GET',
        `/v1/prep/${encodeURIComponent(req.params.Project_id)}`,
        { timeout: 10_000 }
      )
    )
  } catch (err) {
    sendServiceError(res, err, next)
  }
}

async function prepStart(req, res, next) {
  const { words, sentences, context } = req.body || {}
  const strings = (v, max, each) =>
    Array.isArray(v)
      ? v.filter(x => typeof x === 'string' && x.length <= each).slice(0, max)
      : []
  try {
    res.json(
      await PaperServiceClient.ai(
        'POST',
        `/v1/prep/${encodeURIComponent(req.params.Project_id)}`,
        {
          body: {
            provider: provider(req.body?.provider),
            context: clip(context, 4000),
            words: strings(words, 20_000, 40),
            sentences: strings(sentences, 5000, 1000),
          },
          timeout: 10_000,
        }
      )
    )
  } catch (err) {
    sendServiceError(res, err, next)
  }
}

export default { status, chat, rewrite, define, prepGet, prepStart }
