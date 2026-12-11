// claude.ai·ChatGPT 커넥터용 OAuth 2.1 (MCP 인증 규격: 보호 자원 메타데이터 + 인증 서버 메타데이터 + 동적 클라이언트 등록 + PKCE).
//
// 흐름
//  1. 커넥터가 /mcp 를 부르면 401 + WWW-Authenticate: resource_metadata="<공개 주소>/.well-known/oauth-protected-resource"
//  2. /.well-known/oauth-protected-resource → 인증 서버 = 공개 주소
//     /.well-known/oauth-authorization-server → authorize·token·register 주소
//  3. POST /oauth/register (동적 클라이언트 등록) → client_id (공개 클라이언트, PKCE 필수)
//  4. GET /oauth/authorize → 이 Overleaf(tailnet 주소)의 동의 화면으로 넘긴다. 로그인·동의는 tailnet 에서만 열린다
//  5. 동의하면 redirect_uri?code=…&state=… (코드는 10분, 한 번만)
//  6. POST /oauth/token (code + code_verifier) → 접근 토큰(olmcp_at_, 1시간) + 갱신 토큰(olmcp_rt_, 60일, 쓸 때마다 바뀜)
//
// 공개 주소: 바깥 관문(deploy/mcp-edge, Cloudflare 터널 앞의 nginx)이 X-Paper-Mcp-Public 헤더로 알려 준다.
// 관문을 거치지 않은 요청은 siteUrl(tailnet 주소)을 쓴다.
import Crypto from 'node:crypto'
import Path from 'node:path'
import logger from '@overleaf/logger'
import Settings from '@overleaf/settings'
import { getCollectionInternal, ObjectId } from '../../../../app/src/infrastructure/mongodb.mjs'
import SessionManager from '../../../../app/src/Features/Authentication/SessionManager.mjs'
import UserGetter from '../../../../app/src/Features/User/UserGetter.mjs'

const ACCESS_TTL = 60 * 60 // 초
const REFRESH_TTL = 60 * 24 * 60 * 60
const CODE_TTL = 10 * 60
const SCOPE = 'mcp'
const MAX_CLIENTS = 500

const hash = v => Crypto.createHash('sha256').update(v).digest('hex')
const random = (prefix, bytes = 32) => `${prefix}${Crypto.randomBytes(bytes).toString('base64url')}`

// ---- 저장 ----

let indexed = false
async function col(name) {
  const c = await getCollectionInternal(name)
  if (!indexed && name !== 'paperMcpOAuthClients') {
    indexed = true
    for (const n of ['paperMcpOAuthCodes', 'paperMcpOAuthTokens']) {
      const cc = await getCollectionInternal(n)
      await cc.createIndex({ hash: 1 }, { unique: true }).catch(() => {})
      await cc.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }).catch(() => {})
    }
  }
  return c
}

// ---- 공개 주소 ----

const ORIGIN_RE = /^https:\/\/[a-z0-9.-]+(:\d{1,5})?$/i

export function publicBase(req) {
  const h = req?.headers?.['x-paper-mcp-public']
  if (typeof h === 'string' && ORIGIN_RE.test(h.trim())) return h.trim().replace(/\/$/, '')
  return String(Settings.siteUrl || '').replace(/\/$/, '')
}

const siteBase = () => String(Settings.siteUrl || '').replace(/\/$/, '')

// ---- 순수 함수 (테스트) ----

/** PKCE S256: base64url(sha256(verifier)) === challenge */
export function pkceOk(verifier, challenge) {
  if (typeof verifier !== 'string' || typeof challenge !== 'string') return false
  if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)) return false
  const digest = Crypto.createHash('sha256').update(verifier).digest('base64url')
  const a = Buffer.from(digest)
  const b = Buffer.from(challenge)
  return a.length === b.length && Crypto.timingSafeEqual(a, b)
}

/** 등록할 수 있는 redirect_uri: https, 또는 이 컴퓨터(localhost) http */
export function redirectOk(uri) {
  try {
    const u = new URL(uri)
    if (u.hash) return false
    if (u.protocol === 'https:') return true
    return u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)
  } catch {
    return false
  }
}

export function metadata(base) {
  return {
    resource: {
      resource: `${base}/mcp`,
      authorization_servers: [base],
      scopes_supported: [SCOPE],
      bearer_methods_supported: ['header'],
      resource_name: 'Overleaf (논문)',
    },
    server: {
      issuer: base,
      authorization_endpoint: `${base}/oauth/authorize`,
      token_endpoint: `${base}/oauth/token`,
      registration_endpoint: `${base}/oauth/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: [SCOPE],
    },
  }
}

// ---- 토큰 확인 (McpController 가 부른다) ----

export async function oauthUserForToken(token) {
  const tokens = await col('paperMcpOAuthTokens')
  const row = await tokens.findOne({ hash: hash(token), kind: 'access' })
  if (!row || row.expiresAt < new Date()) return null
  return row.userId
}

async function issueTokens(userId, clientId) {
  const tokens = await col('paperMcpOAuthTokens')
  const access = random('olmcp_at_')
  const refresh = random('olmcp_rt_')
  const now = Date.now()
  await tokens.insertMany([
    { hash: hash(access), kind: 'access', userId, clientId, createdAt: new Date(now), expiresAt: new Date(now + ACCESS_TTL * 1000) },
    { hash: hash(refresh), kind: 'refresh', userId, clientId, createdAt: new Date(now), expiresAt: new Date(now + REFRESH_TTL * 1000) },
  ])
  return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL, refresh_token: refresh, scope: SCOPE }
}

/** 내 계정의 OAuth 연결(접근·갱신 토큰)을 모두 끊는다 */
export async function revokeUserGrants(userId) {
  const tokens = await col('paperMcpOAuthTokens')
  await tokens.deleteMany({ userId: String(userId) })
}

export async function connectedApps(userId) {
  const tokens = await col('paperMcpOAuthTokens')
  const clients = await col('paperMcpOAuthClients')
  const ids = await tokens.distinct('clientId', { userId: String(userId), kind: 'refresh', expiresAt: { $gt: new Date() } })
  const rows = await clients.find({ clientId: { $in: ids } }, { projection: { clientName: 1, redirectUris: 1 } }).toArray()
  return rows.map(r => r.clientName || new URL(r.redirectUris[0]).host)
}

// ---- 끝점 ----

const oauthError = (res, status, error, description) =>
  res.status(status).set('Cache-Control', 'no-store').json({ error, error_description: description })

function protectedResource(req, res) {
  res.set('Access-Control-Allow-Origin', '*').json(metadata(publicBase(req)).resource)
}

function authorizationServer(req, res) {
  res.set('Access-Control-Allow-Origin', '*').json(metadata(publicBase(req)).server)
}

async function register(req, res) {
  const body = req.body || {}
  const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris.map(String) : []
  if (!uris.length || uris.length > 10 || !uris.every(redirectOk)) {
    return oauthError(res, 400, 'invalid_redirect_uri', 'redirect_uris 는 https 주소여야 합니다')
  }
  const clients = await col('paperMcpOAuthClients')
  if ((await clients.estimatedDocumentCount()) >= MAX_CLIENTS) {
    return oauthError(res, 400, 'invalid_client_metadata', '등록된 클라이언트가 너무 많습니다')
  }
  const clientId = random('olmcp_client_', 16)
  const clientName = String(body.client_name || '').slice(0, 80)
  await clients.insertOne({ clientId, clientName, redirectUris: uris, createdAt: new Date() })
  logger.info({ clientName, hosts: uris.map(u => new URL(u).host) }, 'paper-mcp oauth: client registered')
  res.status(201).set('Cache-Control', 'no-store').json({
    client_id: clientId,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: clientName || undefined,
    redirect_uris: uris,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  })
}

/** authorize 요청 값 검사: 잘못되면 { error } (redirect_uri 를 믿을 수 없으면 redirect 하지 않는다) */
async function checkAuthorize(q) {
  const clients = await col('paperMcpOAuthClients')
  const client = q.client_id ? await clients.findOne({ clientId: String(q.client_id) }) : null
  if (!client) return { error: '등록되지 않은 클라이언트입니다 (커넥터를 다시 추가해 주세요)' }
  const redirectUri = String(q.redirect_uri || (client.redirectUris.length === 1 ? client.redirectUris[0] : ''))
  if (!client.redirectUris.includes(redirectUri)) return { error: 'redirect_uri 가 등록된 주소와 다릅니다' }
  const back = (error, description) => {
    const u = new URL(redirectUri)
    u.searchParams.set('error', error)
    if (description) u.searchParams.set('error_description', description)
    if (q.state) u.searchParams.set('state', String(q.state))
    return { redirect: u.toString() }
  }
  if (q.response_type !== 'code') return back('unsupported_response_type')
  if (!q.code_challenge || q.code_challenge_method !== 'S256') return back('invalid_request', 'PKCE(S256) 가 필요합니다')
  return { client, redirectUri }
}

const AUTH_KEYS = ['response_type', 'client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'state', 'scope', 'resource']

/** GET /oauth/authorize (공개): 검사한 뒤 tailnet 의 동의 화면으로 */
async function authorize(req, res) {
  const check = await checkAuthorize(req.query)
  if (check.error) return res.status(400).type('text/plain; charset=utf-8').send(check.error)
  if (check.redirect) return res.redirect(check.redirect)
  const u = new URL(`${siteBase()}/oauth/consent`)
  for (const k of AUTH_KEYS) if (req.query[k] != null) u.searchParams.set(k, String(req.query[k]))
  u.searchParams.set('iss', publicBase(req))
  res.redirect(u.toString())
}

/** GET /oauth/consent (로그인 필요) */
async function consentPage(req, res) {
  const check = await checkAuthorize(req.query)
  if (check.error) return res.status(400).type('text/plain; charset=utf-8').send(check.error)
  if (check.redirect) return res.redirect(check.redirect)
  const userId = SessionManager.getLoggedInUserId(req.session)
  const user = await UserGetter.promises.getUser(userId, { email: 1 })
  res.render(Path.join(import.meta.dirname, '../views/mcp-consent'), {
    title: 'Overleaf 연결 허용',
    clientName: check.client.clientName || '이름 없는 앱',
    redirectHost: new URL(check.redirectUri).host,
    email: user?.email,
    fields: Object.fromEntries([...AUTH_KEYS, 'iss'].filter(k => req.query[k] != null).map(k => [k, String(req.query[k])])),
  })
}

/** POST /oauth/consent (로그인·CSRF): 허용하면 코드를 만들어 돌려보낸다 */
async function consentDecide(req, res) {
  const q = req.body || {}
  const check = await checkAuthorize(q)
  if (check.error) return res.status(400).type('text/plain; charset=utf-8').send(check.error)
  if (check.redirect) return res.redirect(check.redirect)
  const u = new URL(check.redirectUri)
  if (q.state) u.searchParams.set('state', String(q.state))
  if (q.iss && ORIGIN_RE.test(String(q.iss))) u.searchParams.set('iss', String(q.iss))
  if (q.decision !== 'allow') {
    u.searchParams.set('error', 'access_denied')
    return res.redirect(u.toString())
  }
  const userId = String(SessionManager.getLoggedInUserId(req.session))
  const code = random('olmcp_code_')
  const codes = await col('paperMcpOAuthCodes')
  await codes.insertOne({
    hash: hash(code),
    clientId: check.client.clientId,
    redirectUri: check.redirectUri,
    challenge: String(q.code_challenge),
    userId,
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + CODE_TTL * 1000),
  })
  logger.info({ userId, client: check.client.clientName }, 'paper-mcp oauth: consent granted')
  u.searchParams.set('code', code)
  res.redirect(u.toString())
}

async function token(req, res) {
  const b = req.body || {}
  res.set('Cache-Control', 'no-store')
  if (b.grant_type === 'authorization_code') {
    const codes = await col('paperMcpOAuthCodes')
    const row = b.code ? await codes.findOneAndDelete({ hash: hash(String(b.code)) }) : null
    const found = row && row.value !== undefined && row.ok !== undefined ? row.value : row
    if (!found || found.expiresAt < new Date()) return oauthError(res, 400, 'invalid_grant', '코드가 없거나 만료되었습니다')
    if (b.client_id && String(b.client_id) !== found.clientId) return oauthError(res, 400, 'invalid_grant', 'client_id 가 다릅니다')
    if (b.redirect_uri && String(b.redirect_uri) !== found.redirectUri) {
      return oauthError(res, 400, 'invalid_grant', 'redirect_uri 가 다릅니다')
    }
    if (!pkceOk(String(b.code_verifier || ''), found.challenge)) {
      return oauthError(res, 400, 'invalid_grant', 'code_verifier 가 맞지 않습니다')
    }
    return res.json(await issueTokens(found.userId, found.clientId))
  }
  if (b.grant_type === 'refresh_token') {
    const tokens = await col('paperMcpOAuthTokens')
    const row = b.refresh_token
      ? await tokens.findOneAndDelete({ hash: hash(String(b.refresh_token)), kind: 'refresh' })
      : null
    const found = row && row.value !== undefined && row.ok !== undefined ? row.value : row
    if (!found || found.expiresAt < new Date()) return oauthError(res, 400, 'invalid_grant', '갱신 토큰이 없거나 만료되었습니다')
    if (b.client_id && String(b.client_id) !== found.clientId) return oauthError(res, 400, 'invalid_grant', 'client_id 가 다릅니다')
    // 사용자가 지워졌으면 끊는다
    if (!ObjectId.isValid(found.userId) || !(await UserGetter.promises.getUser(found.userId, { _id: 1 }))) {
      return oauthError(res, 400, 'invalid_grant', '사용자가 없습니다')
    }
    return res.json(await issueTokens(found.userId, found.clientId))
  }
  return oauthError(res, 400, 'unsupported_grant_type', 'authorization_code 또는 refresh_token')
}

const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next)

export default {
  protectedResource,
  authorizationServer,
  register: wrap(register),
  authorize: wrap(authorize),
  consentPage: wrap(consentPage),
  consentDecide: wrap(consentDecide),
  token: wrap(token),
}
