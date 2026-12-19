import { beforeEach, describe, expect, it, vi } from 'vitest'
import Crypto from 'node:crypto'
import * as path from 'node:path'
import sinon from 'sinon'

const APP = '../../../../../app/src/Features'
const INFRA = '../../../../../app/src/infrastructure'
const SRC = path.join(import.meta.dirname, '../../../app/src')

const PROJECT = '6b18a1b69edf67a061990554'
const USER = '6b00f89ba4231f324da065c9'

const MAIN = String.raw`\documentclass{article}
\begin{document}
\section{Introduction}
First paragraph of the introduction has words.

Second paragraph of the introduction also has words.
\section{Method}
\subsection{Model}
The model paragraph explains the flight model here.

The second model paragraph adds more detail now.
\end{document}`

/** 아주 작은 메모리 몽고 컬렉션 (같음 비교만) */
function fakeCollection() {
  const rows = []
  const match = (row, q) =>
    Object.entries(q).every(([k, v]) => {
      if (v && typeof v === 'object' && '$in' in v) return v.$in.includes(row[k])
      if (v && typeof v === 'object' && '$gt' in v) return row[k] > v.$gt
      return row[k] === v
    })
  return {
    rows,
    createIndex: async () => {},
    insertOne: async r => rows.push({ ...r }),
    insertMany: async rs => rs.forEach(r => rows.push({ ...r })),
    findOne: async q => rows.find(r => match(r, q)) ?? null,
    findOneAndDelete: async q => {
      const i = rows.findIndex(r => match(r, q))
      return i < 0 ? null : rows.splice(i, 1)[0]
    },
    deleteMany: async q => {
      for (let i = rows.length - 1; i >= 0; i--) if (match(rows[i], q)) rows.splice(i, 1)
    },
    distinct: async (key, q) => [...new Set(rows.filter(r => match(r, q)).map(r => r[key]))],
    find: q => ({ toArray: async () => rows.filter(r => match(r, q)) }),
    estimatedDocumentCount: async () => rows.length,
  }
}

function fakeRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: undefined,
    redirected: null,
    status(c) {
      res.statusCode = c
      return res
    },
    set(k, v) {
      if (typeof k === 'object') Object.assign(res.headers, k)
      else res.headers[k] = v
      return res
    },
    type() {
      return res
    },
    json(b) {
      res.body = b
      return res
    },
    send(b) {
      res.body = b
      return res
    },
    sendStatus(c) {
      res.statusCode = c
      return res
    },
    redirect(u) {
      res.redirected = u
      return res
    },
    render(view, locals) {
      res.view = { view, locals }
      return res
    },
  }
  return res
}

describe('Overleaf MCP (OAuth + 문단 도구)', function () {
  beforeEach(async function (ctx) {
    vi.resetModules()
    ctx.collections = {}
    ctx.text = MAIN
    ctx.version = 7
    ctx.mongo = {
      db: { users: { findOne: sinon.stub().resolves(null), updateOne: sinon.stub().resolves() } },
      ObjectId: { isValid: id => /^[0-9a-f]{24}$/i.test(String(id)) },
      getCollectionInternal: async name => (ctx.collections[name] ||= fakeCollection()),
    }
    ctx.DocumentUpdaterHandler = {
      promises: {
        flushProjectToMongo: sinon.stub().resolves(),
        getDocument: sinon.stub().callsFake(async () => ({ lines: ctx.text.split('\n'), version: ctx.version })),
        setDocument: sinon.stub().callsFake(async (p, d, u, lines) => {
          ctx.text = lines.join('\n')
          ctx.version++
        }),
      },
    }
    ctx.CompileManager = {
      promises: {
        compile: sinon.stub().resolves({ status: 'success', outputFiles: [{ path: 'output.pdf', build: 'b-1' }], clsiServerId: 'c1' }),
        // 왼쪽 단(h=170): v<300 이면 4줄(Intro P1), 300~500 이면 9줄(Model P3) / 오른쪽 단: 11줄(Model P4)
        syncTeX: sinon.stub().callsFake(async (p, u, { validatedOptions: { h, v } }) => {
          const line = h < 300 ? (v < 300 ? 4 : v < 500 ? 9 : null) : 11
          return { code: line ? [{ file: 'main.tex', line, column: 0 }] : [] }
        }),
      },
    }
    vi.doMock('@overleaf/settings', () => ({ default: { siteUrl: 'https://overleaf.tail.test', apis: { clsi: { url: '' } } } }))
    vi.doMock('@overleaf/logger', () => ({ default: { info() {}, warn() {}, error() {}, debug() {} } }))
    vi.doMock(`${INFRA}/mongodb.mjs`, () => ctx.mongo)
    vi.doMock(`${APP}/Authentication/SessionManager.mjs`, () => ({
      default: { getLoggedInUserId: s => s?.user?._id },
    }))
    vi.doMock(`${APP}/User/UserGetter.mjs`, () => ({
      default: { promises: { getUser: sinon.stub().resolves({ _id: USER, email: 'me@example.com' }) } },
    }))
    vi.doMock(`${APP}/Authorization/AuthorizationManager.mjs`, () => ({
      default: {
        promises: {
          isUserSiteAdmin: sinon.stub().callsFake(async () => ctx.isAdmin),
        },
      },
    }))
    // 기본: 이 사용자가 소유한 프로젝트
    ctx.isAdmin = false
    ctx.access = { level: 'owner', token: false }
    vi.doMock(`${APP}/Collaborators/CollaboratorsGetter.mjs`, () => ({
      default: {
        promises: {
          getProjectAccess: async () => ({
            isUserTokenMember: () => ctx.access.token,
            privilegeLevelForUser: () => ctx.access.level,
          }),
        },
      },
    }))
    vi.doMock(`${APP}/Project/ProjectGetter.mjs`, () => ({
      default: { promises: { getProject: sinon.stub().resolves({ name: 'APTO', rootDoc_id: 'doc-main' }) } },
    }))
    vi.doMock(`${APP}/Project/ProjectEntityHandler.mjs`, () => ({
      default: {
        getAllEntitiesFromProject: () => ({ docs: [{ path: '/main.tex', doc: { _id: 'doc-main' } }], files: [] }),
        promises: { getAllDocs: async () => ({ '/main.tex': { lines: ctx.text.split('\n') } }) },
      },
    }))
    vi.doMock(`${APP}/DocumentUpdater/DocumentUpdaterHandler.mjs`, () => ({ default: ctx.DocumentUpdaterHandler }))
    vi.doMock(`${APP}/Editor/EditorController.mjs`, () => ({ default: { promises: {} } }))
    ctx.emitToRoom = sinon.stub()
    vi.doMock(`${APP}/Editor/EditorRealTimeController.mjs`, () => ({ default: { emitToRoom: ctx.emitToRoom } }))
    vi.doMock(`${APP}/Compile/CompileManager.mjs`, () => ({ default: ctx.CompileManager }))
    vi.doMock(`${APP}/History/HistoryManager.mjs`, () => ({ default: {} }))

    ctx.OAuth = await import(path.join(SRC, 'McpOAuth.mjs'))
    ctx.Mcp = await import(path.join(SRC, 'McpController.mjs'))

    // OAuth 로 접근 토큰을 받아 둔다 (아래 도구 시험이 쓴다)
    ctx.getToken = async () => {
      const O = ctx.OAuth.default
      const reg = fakeRes()
      await O.register({ body: { client_name: 'Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] } }, reg)
      const verifier = Crypto.randomBytes(40).toString('base64url')
      const challenge = Crypto.createHash('sha256').update(verifier).digest('base64url')
      const q = {
        response_type: 'code',
        client_id: reg.body.client_id,
        redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state: 'xyz',
      }
      const decide = fakeRes()
      await O.consentDecide({ body: { ...q, decision: 'allow', iss: 'https://edge.example.com' }, session: { user: { _id: USER } } }, decide)
      const code = new URL(decide.redirected).searchParams.get('code')
      const tok = fakeRes()
      await O.token({ body: { grant_type: 'authorization_code', code, code_verifier: verifier, client_id: q.client_id, redirect_uri: q.redirect_uri } }, tok)
      return { tok, q, verifier, code, decide }
    }
    ctx.call = async (token, name, args) => {
      const res = fakeRes()
      await ctx.Mcp.default.mcp(
        { token, headers: {}, body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } } },
        res
      )
      return res
    }
  })

  describe('OAuth 2.1', function () {
    it('메타데이터는 관문이 알려 준 공개 주소를 쓴다', function (ctx) {
      const res = fakeRes()
      ctx.OAuth.default.authorizationServer({ headers: { 'x-paper-mcp-public': 'https://edge.example.com' } }, res)
      expect(res.body.issuer).toBe('https://edge.example.com')
      expect(res.body.code_challenge_methods_supported).toEqual(['S256'])
      const pr = fakeRes()
      ctx.OAuth.default.protectedResource({ headers: {} }, pr)
      expect(pr.body.resource).toBe('https://overleaf.tail.test/mcp')
    })

    it('http 주소(로컬 제외)·이상한 redirect 는 등록하지 않는다', function (ctx) {
      expect(ctx.OAuth.redirectOk('https://claude.ai/api/mcp/auth_callback')).toBe(true)
      expect(ctx.OAuth.redirectOk('http://localhost:6274/cb')).toBe(true)
      expect(ctx.OAuth.redirectOk('http://evil.example.com/cb')).toBe(false)
      expect(ctx.OAuth.redirectOk('javascript:alert(1)')).toBe(false)
    })

    it('authorize 는 tailnet 동의 화면으로 넘기고, 동의하면 코드 → 토큰, 코드는 한 번만', async function (ctx) {
      const O = ctx.OAuth.default
      const reg = fakeRes()
      await O.register({ body: { client_name: 'Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] } }, reg)
      expect(reg.statusCode).toBe(201)
      const auth = fakeRes()
      await O.authorize(
        {
          headers: { 'x-paper-mcp-public': 'https://edge.example.com' },
          query: {
            response_type: 'code',
            client_id: reg.body.client_id,
            redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
            code_challenge: 'abc',
            code_challenge_method: 'S256',
            state: 's1',
          },
        },
        auth
      )
      const to = new URL(auth.redirected)
      expect(to.origin + to.pathname).toBe('https://overleaf.tail.test/oauth/consent')
      expect(to.searchParams.get('iss')).toBe('https://edge.example.com')

      const { tok, code, q, verifier, decide } = await ctx.getToken()
      expect(new URL(decide.redirected).searchParams.get('state')).toBe('xyz')
      expect(tok.body.access_token).toMatch(/^olmcp_at_/)
      expect(await ctx.OAuth.oauthUserForToken(tok.body.access_token)).toBe(USER)
      // 같은 코드를 다시 쓰면 거절
      const again = fakeRes()
      await O.token({ body: { grant_type: 'authorization_code', code, code_verifier: verifier, client_id: q.client_id } }, again)
      expect(again.statusCode).toBe(400)
      expect(again.body.error).toBe('invalid_grant')
    })

    it('PKCE 가 틀리면 거절, 거부하면 access_denied', async function (ctx) {
      const O = ctx.OAuth.default
      const reg = fakeRes()
      await O.register({ body: { redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'] } }, reg)
      const challenge = Crypto.createHash('sha256').update('a'.repeat(50)).digest('base64url')
      const q = {
        response_type: 'code',
        client_id: reg.body.client_id,
        redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect',
        code_challenge: challenge,
        code_challenge_method: 'S256',
      }
      const deny = fakeRes()
      await O.consentDecide({ body: { ...q, decision: 'deny' }, session: { user: { _id: USER } } }, deny)
      expect(new URL(deny.redirected).searchParams.get('error')).toBe('access_denied')
      const allow = fakeRes()
      await O.consentDecide({ body: { ...q, decision: 'allow' }, session: { user: { _id: USER } } }, allow)
      const code = new URL(allow.redirected).searchParams.get('code')
      const bad = fakeRes()
      await O.token({ body: { grant_type: 'authorization_code', code, code_verifier: 'b'.repeat(50) } }, bad)
      expect(bad.body.error).toBe('invalid_grant')
    })

    it('갱신 토큰은 쓸 때마다 바뀌고 옛것은 거절', async function (ctx) {
      const { tok } = await ctx.getToken()
      const r1 = fakeRes()
      await ctx.OAuth.default.token({ body: { grant_type: 'refresh_token', refresh_token: tok.body.refresh_token } }, r1)
      expect(r1.body.access_token).toMatch(/^olmcp_at_/)
      const r2 = fakeRes()
      await ctx.OAuth.default.token({ body: { grant_type: 'refresh_token', refresh_token: tok.body.refresh_token } }, r2)
      expect(r2.body.error).toBe('invalid_grant')
    })

    it('토큰 없이 /mcp 를 부르면 401 과 자원 메타데이터 주소', async function (ctx) {
      const res = fakeRes()
      await ctx.Mcp.default.mcp({ token: null, headers: { 'x-paper-mcp-public': 'https://edge.example.com' }, body: {} }, res)
      expect(res.statusCode).toBe(401)
      expect(res.headers['WWW-Authenticate']).toBe(
        'Bearer resource_metadata="https://edge.example.com/.well-known/oauth-protected-resource"'
      )
    })
  })

  describe('권한: 소유·초대받은 프로젝트만, 관리자는 전부', function () {
    const errorOf = res => (res.body.result.isError ? res.body.result.content[0].text : null)

    it('남의 프로젝트(권한 없음)는 읽기도 거절', async function (ctx) {
      const { tok } = await ctx.getToken()
      ctx.access = { level: 'none', token: false }
      const res = await ctx.call(tok.body.access_token, 'resolve_project_url', { url: PROJECT })
      expect(errorOf(res)).toMatch(/볼 권한이 없습니다/)
    })

    it('링크 공유로만 연 프로젝트는 편집 링크라도 거절', async function (ctx) {
      const { tok } = await ctx.getToken()
      ctx.access = { level: 'readAndWrite', token: true }
      const res = await ctx.call(tok.body.access_token, 'write_file', { project_id: PROJECT, path: 'a.tex', content: 'x' })
      expect(errorOf(res)).toMatch(/볼 권한이 없습니다/)
    })

    it('읽기 전용으로 초대받았으면 읽기만, 쓰기는 거절', async function (ctx) {
      const { tok } = await ctx.getToken()
      ctx.access = { level: 'readOnly', token: false }
      const ok = await ctx.call(tok.body.access_token, 'resolve_project_url', { url: PROJECT })
      expect(JSON.parse(ok.body.result.content[0].text).access).toBe('읽기')
      const res = await ctx.call(tok.body.access_token, 'write_file', { project_id: PROJECT, path: 'a.tex', content: 'x' })
      expect(errorOf(res)).toMatch(/고칠 권한이 없습니다/)
    })

    it('관리자는 남의 프로젝트도 편집', async function (ctx) {
      const { tok } = await ctx.getToken()
      ctx.access = { level: 'none', token: false }
      ctx.isAdmin = true
      const res = await ctx.call(tok.body.access_token, 'resolve_project_url', { url: PROJECT })
      expect(JSON.parse(res.body.result.content[0].text).access).toBe('편집')
    })
  })

  describe('문단 도구', function () {
    it('링크로 프로젝트를 찾는다', async function (ctx) {
      const { tok } = await ctx.getToken()
      const res = await ctx.call(tok.body.access_token, 'resolve_project_url', {
        url: `https://macmini.eland-moth.ts.net/project/${PROJECT}?foo=1`,
      })
      const out = JSON.parse(res.body.result.content[0].text)
      expect(out).toMatchObject({ project_id: PROJECT, name: 'APTO', access: '편집', rootDoc: 'main.tex' })
    })

    it('목차: 절 번호와 P 번호, project_id 자리에 링크', async function (ctx) {
      const { tok } = await ctx.getToken()
      const res = await ctx.call(tok.body.access_token, 'get_outline', { project_id: `https://x.test/project/${PROJECT}` })
      const out = JSON.parse(res.body.result.content[0].text)
      expect(out.sections.map(s => s.section)).toEqual(['1', '2', '2.1'])
      expect(out.paragraphs.map(p => `${p.section}:P${p.p}:${p.local}:${p.lines}`)).toEqual([
        '1:P1:1:4-4',
        '1:P2:2:6-6',
        '2.1:P3:1:9-9',
        '2.1:P4:2:11-11',
      ])
    })

    it('"2.1절 P2" 는 절 안 둘째 문단, "P4" 는 편집기 번호', async function (ctx) {
      const { tok } = await ctx.getToken()
      const a = JSON.parse((await ctx.call(tok.body.access_token, 'read_paragraph', { project_id: PROJECT, section: '2.1절', p: 2 })).body.result.content[0].text)
      expect(a.text).toBe('The second model paragraph adds more detail now.')
      expect(a.p).toBe(4)
      const b = JSON.parse((await ctx.call(tok.body.access_token, 'read_paragraph', { project_id: PROJECT, p: 3 })).body.result.content[0].text)
      expect(b.text).toBe('The model paragraph explains the flight model here.')
    })

    it('P 는 \\input 파일까지 논문 전체 번호, file 과 함께 준 예전 파일 번호도 찾는다', async function (ctx) {
      const { buildOutline } = await import(path.join(SRC, 'PaperOutline.mjs'))
      const o = buildOutline(
        {
          '/main.tex': 'Main abstract paragraph has enough words.\n\\input{sections/intro}\n',
          '/sections/intro.tex': 'Intro first paragraph has enough words.\n\nIntro second paragraph has enough words.\n',
        },
        '/main.tex'
      )
      const { findParagraph } = ctx.Mcp
      expect(findParagraph(o, { p: 3 }).para.text).toBe('Intro second paragraph has enough words.')
      expect(findParagraph(o, { p: 2, file: 'sections/intro.tex' }).para.p).toBe(2)
      expect(findParagraph(o, { p: 1, file: 'sections/intro.tex' }).para.p).toBe(2) // 예전 방식: 파일 안 첫째
      expect(() => findParagraph(o, { p: 9 })).toThrow(/P1~P3/)
    })

    it('replace_paragraph: 원문이 같으면 그 문단만 바꾸고, 다르면 거절', async function (ctx) {
      const { tok } = await ctx.getToken()
      const t = tok.body.access_token
      const ok = await ctx.call(t, 'replace_paragraph', {
        project_id: PROJECT,
        section: '1',
        p: 2,
        original: 'Second paragraph of the introduction also has words.',
        new_text: 'The second introduction paragraph is now clearer.',
      })
      expect(ok.body.result.isError).toBeUndefined()
      expect(ctx.text).toContain('The second introduction paragraph is now clearer.')
      expect(ctx.text).toContain('First paragraph of the introduction has words.')
      expect(ctx.text.split('\n').length).toBe(MAIN.split('\n').length)

      const stale = await ctx.call(t, 'replace_paragraph', {
        project_id: PROJECT,
        p: 1,
        original: 'Something the user already rewrote.',
        new_text: 'X y z words here.',
      })
      expect(stale.body.result.isError).toBe(true)
      expect(stale.body.result.content[0].text).toMatch(/바뀌었거나/)
      expect(ctx.DocumentUpdaterHandler.promises.setDocument.callCount).toBe(1)
      // 편집기에 알려 다시 컴파일하게 한다 (바꾼 한 번만)
      expect(ctx.emitToRoom.callCount).toBe(1)
      expect(ctx.emitToRoom.firstCall.args.slice(0, 2)).toEqual([PROJECT, 'paper-mcp-changed'])
    })

    it('locate_pdf: 쪽의 문단을 읽는 순서대로, y 높이의 문단도', async function (ctx) {
      const { tok } = await ctx.getToken()
      const res = await ctx.call(tok.body.access_token, 'locate_pdf', { project_id: PROJECT, page: 2, y: 400 })
      const out = JSON.parse(res.body.result.content[0].text)
      expect(out.paragraphs.map(p => `P${p.p}`)).toEqual(['P1', 'P3', 'P4'])
      expect(out.atY.p).toBe(3)
    })

    it('바로 앞 컴파일 1초 안이면 기다렸다 다시 컴파일한다', async function (ctx) {
      const { tok } = await ctx.getToken()
      ctx.CompileManager.promises.compile.onFirstCall().resolves({ status: 'too-recently-compiled', outputFiles: [] })
      const res = await ctx.call(tok.body.access_token, 'locate_pdf', { project_id: PROJECT, page: 1 })
      expect(res.body.result.isError).toBeUndefined()
      expect(ctx.CompileManager.promises.compile.callCount).toBe(2)
    })
  })
})
