import getMeta from '@/utils/meta'
import {
  deleteJSON,
  FetchError,
  getJSON,
  postJSON,
  putJSON,
} from '@/infrastructure/fetch-json'

export type Provider = 'anthropic' | 'openai'

export type AiResult = {
  text: string
  provider: Provider
  model: string
  usage?: { inputTokens: number; outputTokens: number }
}

export type DiffLine = {
  type: 'add' | 'del' | 'ctx'
  text: string
  oldNo?: number | null
  newNo?: number | null
}
export type DiffFile = {
  path: string
  status: string
  binary: boolean
  hunks: { header: string; lines: DiffLine[] }[]
}
export type DiffResult = {
  changed: { path: string; status: string }[]
  files: DiffFile[]
  skipped?: { path: string; reason: string }[]
  from?: string | null
  to?: string
}
export type Commit = {
  hash: string
  shortHash: string
  message: string
  author: { name: string; email: string }
  date: string
  parents: string[]
}

/** 미리 준비한 단어 뜻 (PaperReviewer prep.json 과 같은 모양) */
export type PrepData = {
  words: Record<string, string>
  /** 원고 문장: 번역(tr)과 어려운 단어(gl) */
  sentences: Record<string, { tr: string; gl: [string, string][] }>
  status: 'idle' | 'running' | 'done' | 'error'
  done: number
  total: number
  error: string | null
}

const PROVIDER_KEY = 'paper-ai-provider'

export function getProvider(): Provider {
  try {
    const value = window.localStorage.getItem(PROVIDER_KEY)
    if (value === 'openai' || value === 'anthropic') return value
  } catch {}
  return 'anthropic'
}

export function setProvider(provider: Provider) {
  try {
    window.localStorage.setItem(PROVIDER_KEY, provider)
  } catch {}
}

export function projectId() {
  return getMeta('ol-project_id')
}

function base(kind: 'ai' | 'git') {
  return `/project/${projectId()}/paper/${kind}`
}

export function errorMessage(err: unknown): string {
  if (err instanceof FetchError) {
    if (err.response?.status === 429) {
      return '요청이 너무 많습니다. 잠시 후 다시 시도하세요.'
    }
    const data = err.data as { error?: string } | undefined
    if (data?.error) {
      if (/not configured/.test(data.error)) return NO_PROVIDER_MESSAGE
      if (/OAuth token (revoked|expired)|Failed to authenticate|Invalid API key|authentication_error/i.test(data.error)) {
        return 'AI 서비스의 Claude 로그인이 만료되었습니다. 관리자가 토큰을 다시 넣어야 합니다 (deploy/.env 의 CLAUDE_CODE_OAUTH_TOKEN).'
      }
      return data.error
    }
    const status = err.response?.status
    if (status && status >= 500) return `AI 서비스 오류 (HTTP ${status}). 잠시 뒤 다시 시도하세요.`
    return err.message
  }
  return err instanceof Error ? err.message : String(err)
}

export const NO_PROVIDER_MESSAGE =
  'AI 가 설정되지 않아 사용할 수 없습니다. 서버 관리자에게 deploy/.env 의 CLAUDE_CODE_OAUTH_TOKEN(Claude 구독 토큰) 또는 ANTHROPIC_API_KEY·OPENAI_API_KEY 설정을 요청하세요.'

export class NoProviderError extends Error {
  constructor() {
    super(NO_PROVIDER_MESSAGE)
  }
}

let statusPromise: Promise<Record<Provider, boolean>> | null = null

/** 서버에 키가 있는 AI 목록 (한 번만 묻고, 실패하면 다음에 다시 묻는다) */
function availableProviders() {
  if (!statusPromise) {
    statusPromise = aiApi
      .status()
      .then(s => s.providers)
      .catch(err => {
        statusPromise = null
        throw err
      })
  }
  return statusPromise
}

/**
 * 고른 AI 에 키가 없고 다른 AI 에는 키가 있으면 그쪽을 쓴다.
 * 둘 다 없으면 NoProviderError.
 */
export async function usableProvider(): Promise<Provider> {
  const preferred = getProvider()
  let providers: Record<Provider, boolean>
  try {
    providers = await availableProviders()
  } catch {
    return preferred // 상태를 못 읽으면 일단 요청해 보고 서버 오류를 보여준다
  }
  if (providers[preferred]) return preferred
  const other: Provider = preferred === 'anthropic' ? 'openai' : 'anthropic'
  if (providers[other]) return other
  throw new NoProviderError()
}

export const aiApi = {
  status: () =>
    getJSON<{ available: boolean; providers: Record<Provider, boolean> }>(
      `${base('ai')}/status`
    ),
  chat: (body: {
    provider: Provider
    messages: { role: 'user' | 'assistant'; content: string }[]
    context?: string
  }) => postJSON<AiResult>(`${base('ai')}/chat`, { body }),
  rewrite: (body: {
    provider: Provider
    instruction: string
    text: string
    context?: string
    format: 'markdown' | 'latex'
  }) => postJSON<AiResult>(`${base('ai')}/rewrite`, { body }),
  define: (body: {
    provider: Provider
    word: string
    sentence?: string
    brief?: boolean
    kind?: 'translate' | 'explain'
    context?: string
  }) => postJSON<AiResult>(`${base('ai')}/define`, { body }),
  prep: () => getJSON<PrepData>(`${base('ai')}/prep`),
  startPrep: (body: {
    provider: Provider
    context: string
    words: string[]
    sentences: string[]
    paragraphs?: string[][]
  }) =>
    postJSON<{ status: string; queued: number }>(`${base('ai')}/prep`, {
      body,
    }),
}

export const gitApi = {
  branches: () =>
    getJSON<{
      current: string | null
      branches: { name: string; commit: string; date: string }[]
    }>(`${base('git')}/branches`),
  log: (branch?: string) =>
    getJSON<{ commits: Commit[] }>(
      `${base('git')}/log?limit=100${branch ? `&branch=${encodeURIComponent(branch)}` : ''}`
    ),
  diff: (to: string, from?: string) =>
    getJSON<DiffResult>(
      `${base('git')}/diff?to=${encodeURIComponent(to)}${from ? `&from=${encodeURIComponent(from)}` : ''}`
    ),
  file: (ref: string, path: string) =>
    getJSON<{ ref: string; commit: string; path: string; content: string | null }>(
      `${base('git')}/file?ref=${encodeURIComponent(ref)}&path=${encodeURIComponent(path)}`
    ),
  preview: (branch?: string) =>
    postJSON<DiffResult>(`${base('git')}/preview`, { body: { branch } }),
  commit: (message: string, branch?: string) =>
    postJSON<{
      noChanges?: boolean
      commit: string
      branch: string
      changed?: { path: string; status: string }[]
      skipped?: { path: string; reason: string }[]
    }>(`${base('git')}/commit`, { body: { message, branch } }),
  createBranch: (name: string, from?: string) =>
    postJSON(`${base('git')}/branches`, { body: { name, from } }),
  deleteBranch: (name: string) =>
    deleteJSON(`${base('git')}/branches/${encodeURIComponent(name)}`),
  checkout: (branch: string, force = false) =>
    postJSON<{
      branch: string
      commit: string
      applied: { updated: string[]; added: string[]; deleted: string[] }
    }>(`${base('git')}/checkout`, { body: { branch, force } }),
  /** 기준 커밋 이후 바뀐 문장 칠하기 + 코멘트를 옆 여백에 적은 PDF (ReviewPdfController.mjs) */
  reviewPdfUrl: (ref: string) => `${base('git')}/review-pdf?ref=${encodeURIComponent(ref)}`,
  latexdiffUrl: (from: string, to: string, format?: 'tex') =>
    `${base('git')}/latexdiff?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}${format ? `&format=${format}` : ''}`,
  getRemote: () => getJSON<{ url: string | null }>(`${base('git')}/remote`),
  setRemote: (url: string) =>
    putJSON<{ url: string }>(`${base('git')}/remote`, { body: { url } }),
  push: (branch?: string) =>
    postJSON<{ ok: boolean; output: string }>(`${base('git')}/push`, {
      body: { branch },
    }),
}
