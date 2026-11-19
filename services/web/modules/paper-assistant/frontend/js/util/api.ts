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
    if (data?.error) return data.error
    return err.message
  }
  return err instanceof Error ? err.message : String(err)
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
  define: (body: { provider: Provider; word: string; sentence?: string }) =>
    postJSON<AiResult>(`${base('ai')}/define`, { body }),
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
