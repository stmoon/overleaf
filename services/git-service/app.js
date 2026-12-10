import http from 'node:http'
import crypto from 'node:crypto'
import { Repos } from './lib/repo.js'
import { buildLatexdiff } from './lib/latexdiff.js'
import { HttpError, maskCredentials, validateProjectId } from './lib/paths.js'

export const BODY_LIMIT = 100 * 1024 * 1024

export function loadConfig(env = process.env) {
  return {
    port: parseInt(env.PORT || '3090', 10),
    reposDir: env.REPOS_DIR || '/var/lib/git-service/repos',
    token: env.GIT_SERVICE_TOKEN || '',
    md2tex: env.MD2TEX || '/paper/bin/md2tex.sh',
    latexmk: env.LATEXMK || 'latexmk',
    latexdiff: env.LATEXDIFF || 'latexdiff',
    diffTimeoutMs: parseInt(env.DIFF_TIMEOUT_MS || '120000', 10),
    pushTimeoutMs: parseInt(env.PUSH_TIMEOUT_MS || '60000', 10),
    allowFileRemotes: env.ALLOW_FILE_REMOTES === 'true',
    logRequests: env.LOG_REQUESTS !== 'false',
  }
}

function readBody(req, limit = BODY_LIMIT) {
  return new Promise((resolve, reject) => {
    const declared = parseInt(req.headers['content-length'] || '0', 10)
    if (declared > limit) {
      reject(new HttpError(413, 'request body too large'))
      req.resume()
      return
    }
    const chunks = []
    let size = 0
    let failed = false
    req.on('data', chunk => {
      if (failed) return
      size += chunk.length
      if (size > limit) {
        failed = true
        reject(new HttpError(413, 'request body too large'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (failed) return
      if (!size) return resolve({})
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return reject(new HttpError(400, 'body must be a JSON object'))
        }
        resolve(parsed)
      } catch {
        reject(new HttpError(400, 'invalid JSON body'))
      }
    })
    req.on('error', reject)
  })
}

function send(res, status, body, contentType = 'application/json; charset=utf-8') {
  const data = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))
  res.writeHead(status, { 'Content-Type': contentType, 'Content-Length': data.length })
  res.end(data)
}

function tokenOk(expected, given) {
  if (typeof given !== 'string') return false
  const a = crypto.createHash('sha256').update(expected).digest()
  const b = crypto.createHash('sha256').update(given).digest()
  return crypto.timingSafeEqual(a, b)
}

/**
 * Route table: [method, regex, handler(ctx)]. Regex groups are passed as ctx.params.
 */
function routes(repos, config) {
  const P = '/projects/([^/]+)'
  return [
    ['GET', /^\/health$/, () => ({ ok: true })],
    ['POST', new RegExp(`^${P}/commit$`), ({ id, body }) => repos.commit(id, body)],
    ['POST', new RegExp(`^${P}/preview$`), ({ id, body }) => repos.preview(id, body)],
    ['GET', new RegExp(`^${P}/log$`), ({ id, query }) =>
      repos.log(id, { branch: query.get('branch') || undefined, limit: query.get('limit') || undefined, path: query.get('path') || undefined })],
    ['GET', new RegExp(`^${P}/branches$`), ({ id }) => repos.branches(id)],
    ['POST', new RegExp(`^${P}/branches$`), async ({ id, body, res }) => {
      const r = await repos.createBranch(id, body)
      res.statusCode = 201
      return r
    }],
    ['DELETE', new RegExp(`^${P}/branches/(.+)$`), ({ id, params }) => repos.deleteBranch(id, params[1])],
    ['POST', new RegExp(`^${P}/checkout$`), ({ id, body }) => repos.checkout(id, body)],
    ['GET', new RegExp(`^${P}/file$`), ({ id, query }) =>
      repos.fileAt(id, query.get('ref') || undefined, query.get('path') || '')],
    ['GET', new RegExp(`^${P}/snapshot$`), ({ id, query }) => repos.snapshot(id, query.get('ref') || undefined)],
    ['GET', new RegExp(`^${P}/diff$`), ({ id, query }) =>
      repos.diff(id, {
        from: query.get('from') || undefined,
        to: query.get('to') || undefined,
        path: query.get('path') || undefined,
        branch: query.get('branch') || undefined,
      })],
    ['POST', new RegExp(`^${P}/latexdiff$`), async ({ id, body, query }) => {
      const format = query.get('format') === 'tex' ? 'tex' : 'pdf'
      const out = await buildLatexdiff(repos, config, id, { ...body, format })
      return { __raw: true, ...out }
    }],
    ['GET', new RegExp(`^${P}/remote$`), ({ id }) => repos.getRemote(id)],
    ['PUT', new RegExp(`^${P}/remote$`), ({ id, body }) => repos.setRemote(id, body)],
    ['POST', new RegExp(`^${P}/push$`), ({ id, body }) => repos.push(id, body)],
  ]
}

export function createServer(overrides = {}) {
  const config = { ...loadConfig({}), ...overrides }
  const repos = new Repos(config)
  const table = routes(repos, config)
  const log = config.logRequests ? (...a) => console.log(...a) : () => {}

  const server = http.createServer(async (req, res) => {
    const started = Date.now()
    const url = new URL(req.url, 'http://localhost')
    const pathname = url.pathname
    let status = 500
    try {
      if (pathname !== '/health' && config.token) {
        if (!tokenOk(config.token, req.headers['x-service-token'])) {
          throw new HttpError(401, 'unauthorized')
        }
      }
      let matched = null
      let methodMismatch = false
      for (const [method, re, handler] of table) {
        const m = re.exec(pathname)
        if (!m) continue
        if (method !== req.method) {
          methodMismatch = true
          continue
        }
        matched = { handler, params: m.slice(1) }
        break
      }
      if (!matched) throw new HttpError(methodMismatch ? 405 : 404, methodMismatch ? 'method not allowed' : 'not found')

      let params
      try {
        params = matched.params.map(decodeURIComponent)
      } catch {
        throw new HttpError(400, 'bad url encoding')
      }
      const id = params[0]
      if (pathname.startsWith('/projects/')) validateProjectId(id)
      const body = ['POST', 'PUT'].includes(req.method) ? await readBody(req) : {}
      res.statusCode = 200
      const result = await matched.handler({ id, params, body, query: url.searchParams, req, res })
      status = res.statusCode
      if (result && result.__raw) send(res, status, result.data, result.contentType)
      else send(res, status, result)
    } catch (err) {
      if (err instanceof HttpError) {
        status = err.status
        send(res, status, { ...(err.extra || {}), error: maskCredentials(err.message) })
      } else {
        status = 500
        console.error('git-service error:', maskCredentials(err?.stack || String(err)))
        send(res, status, { error: maskCredentials(err?.message || 'internal error') })
      }
      if (!req.complete) req.resume()
    } finally {
      log(`${req.method} ${pathname} ${status} ${Date.now() - started}ms`)
    }
  })
  server.config = config
  server.requestTimeout = 0
  return server
}
