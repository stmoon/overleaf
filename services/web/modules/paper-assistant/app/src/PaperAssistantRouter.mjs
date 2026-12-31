import logger from '@overleaf/logger'
import express from 'express'
import AuthenticationController from '../../../../app/src/Features/Authentication/AuthenticationController.mjs'
import AuthorizationMiddleware from '../../../../app/src/Features/Authorization/AuthorizationMiddleware.mjs'
import RateLimiterMiddleware from '../../../../app/src/Features/Security/RateLimiterMiddleware.mjs'
import { RateLimiter } from '../../../../app/src/infrastructure/RateLimiter.mjs'
import PaperAiController from './PaperAiController.mjs'
import PaperGitController from './PaperGitController.mjs'
import PaperProjectController from './PaperProjectController.mjs'
import ReviewController from './ReviewController.mjs'
import KoreanPdfController from './KoreanPdfController.mjs'
import ReviewPdfController from './ReviewPdfController.mjs'
import McpController from './McpController.mjs'
import McpOAuth from './McpOAuth.mjs'
import SignupController from './SignupController.mjs'
import IncludeEditController from './IncludeEditController.mjs'
import TemplateController from './TemplateController.mjs'
import CommentChange from './CommentChange.mjs'
import PaperPeople from './PaperPeople.mjs'
import ProjectEditorHandler from '../../../../app/src/Features/Project/ProjectEditorHandler.mjs'

const rateLimiters = {
  ai: new RateLimiter('paper-ai', { points: 60, duration: 60 }),
  comment: new RateLimiter('paper-comment', { points: 120, duration: 60 }),
  define: new RateLimiter('paper-ai-define', { points: 120, duration: 60 }),
  gitWrite: new RateLimiter('paper-git-write', { points: 30, duration: 60 }),
  latexdiff: new RateLimiter('paper-git-latexdiff', {
    points: 10,
    duration: 60,
  }),
  newPaper: new RateLimiter('paper-new', { points: 20, duration: 60 }),
  reviewPdf: new RateLimiter('paper-review-pdf', { points: 6, duration: 60 }),
  mcp: new RateLimiter('paper-mcp', { points: 240, duration: 60 }),
  oauth: new RateLimiter('paper-mcp-oauth', { points: 60, duration: 60 }),
  template: new RateLimiter('paper-template', { points: 30, duration: 3600 }),
  includeEdit: new RateLimiter('paper-include-edit', { points: 120, duration: 60 }),
  signup: new RateLimiter('paper-signup', { points: 20, duration: 60 * 60 }),
}

export default {
  // Claude 가 붙는 MCP 주소: 세션·CSRF 없이 Bearer 토큰으로 (McpController.mjs)
  applyNonCsrfRouter(webRouter, privateApiRouter, publicApiRouter) {
    const limit = RateLimiterMiddleware.rateLimit(rateLimiters.mcp)
    publicApiRouter.post('/mcp', limit, McpController.mcp)
    publicApiRouter.get('/mcp', McpController.mcpGet)
    // add_file 이 준 한 번 쓰는 주소로 파일 올리기 (curl -T 파일 주소). 주소 자체가 권한이다
    const raw = express.raw({ type: () => true, limit: '20mb' })
    publicApiRouter.put('/paper/mcp/upload/:token', limit, raw, McpController.upload)
    publicApiRouter.post('/paper/mcp/upload/:token', limit, raw, McpController.upload)
    // claude.ai·ChatGPT 커넥터용 OAuth 2.1 (McpOAuth.mjs). 동의 화면(/oauth/consent)은 webRouter(로그인·CSRF)
    const oauthLimit = RateLimiterMiddleware.rateLimit(rateLimiters.oauth)
    publicApiRouter.get('/.well-known/oauth-protected-resource', McpOAuth.protectedResource)
    publicApiRouter.get('/.well-known/oauth-protected-resource/mcp', McpOAuth.protectedResource)
    publicApiRouter.get('/.well-known/oauth-authorization-server', McpOAuth.authorizationServer)
    publicApiRouter.get('/.well-known/oauth-authorization-server/mcp', McpOAuth.authorizationServer)
    publicApiRouter.post('/oauth/register', oauthLimit, McpOAuth.register)
    publicApiRouter.get('/oauth/authorize', oauthLimit, McpOAuth.authorize)
    publicApiRouter.post('/oauth/token', oauthLimit, McpOAuth.token)
  },

  apply(webRouter) {
    logger.debug({}, 'Init paper-assistant router')

    const login = AuthenticationController.requireLogin()
    const read = AuthorizationMiddleware.ensureUserCanReadProject
    const write = AuthorizationMiddleware.ensureUserCanWriteProjectContent
    const limit = name => RateLimiterMiddleware.rateLimit(rateLimiters[name])

    // 새 마크다운 논문 프로젝트
    webRouter.get('/paper/new', login, PaperProjectController.newPaperPage)
    webRouter.post(
      '/paper/new',
      login,
      limit('newPaper'),
      PaperProjectController.createPaper
    )

    // 가입 요청 (로그인 없이) → 사이트 관리자 승인 (SignupController.mjs)
    webRouter.get('/paper/signup', SignupController.signupPage)
    webRouter.post('/paper/signup', limit('signup'), SignupController.submitSignup)
    AuthenticationController.addEndpointToLoginWhitelist('/paper/signup')
    const admin = AuthorizationMiddleware.ensureUserIsSiteAdmin
    webRouter.get('/paper/admin/signups', login, admin, SignupController.adminPage)
    webRouter.post('/paper/admin/signups/:id', login, admin, SignupController.decide)

    // Claude 연결(MCP) 토큰
    webRouter.get('/paper/mcp', login, McpController.tokenPage)
    webRouter.get('/paper/mcp/info', login, McpController.info)
    webRouter.post('/paper/mcp/token', login, limit('newPaper'), McpController.newToken)
    webRouter.post('/paper/mcp/revoke', login, McpController.revokeTokens)
    webRouter.get('/oauth/consent', login, McpOAuth.consentPage)
    webRouter.post('/oauth/consent', login, McpOAuth.consentDecide)

    // 프로젝트 목록 왼쪽 "템플릿" (TemplateController.mjs)
    webRouter.get('/paper/templates', login, TemplateController.list)
    webRouter.post('/paper/templates/:id/new', login, limit('template'), TemplateController.create)

    // Visual 에서 \input 으로 펼친 다른 파일의 글을 그 자리에서 고치기 (IncludeEditController.mjs)
    webRouter.post(
      '/project/:Project_id/paper/include-edit',
      login,
      write,
      limit('includeEdit'),
      IncludeEditController.includeEdit
    )

    // AI
    const ai = '/project/:Project_id/paper/ai'
    webRouter.get(`${ai}/status`, login, read, PaperAiController.status)
    webRouter.post(
      `${ai}/chat`,
      login,
      read,
      limit('ai'),
      PaperAiController.chat
    )
    webRouter.post(
      `${ai}/rewrite`,
      login,
      write,
      limit('ai'),
      PaperAiController.rewrite
    )
    webRouter.post(
      `${ai}/define`,
      login,
      read,
      limit('define'),
      PaperAiController.define
    )

    webRouter.get(`${ai}/prep`, login, read, PaperAiController.prepGet)
    webRouter.post(
      `${ai}/prep`,
      login,
      read,
      limit('define'),
      PaperAiController.prepStart
    )

    // Git
    const git = '/project/:Project_id/paper/git'
    webRouter.get(`${git}/branches`, login, read, PaperGitController.branches)
    webRouter.get(`${git}/log`, login, read, PaperGitController.log)
    webRouter.get(`${git}/diff`, login, read, PaperGitController.diff)
    webRouter.get(`${git}/file`, login, read, PaperGitController.file)
    webRouter.post(`${git}/preview`, login, read, PaperGitController.preview)
    webRouter.post(
      `${git}/commit`,
      login,
      write,
      limit('gitWrite'),
      PaperGitController.commit
    )
    webRouter.post(
      `${git}/branches`,
      login,
      write,
      limit('gitWrite'),
      PaperGitController.createBranch
    )
    webRouter.delete(
      `${git}/branches/:name`,
      login,
      write,
      limit('gitWrite'),
      PaperGitController.deleteBranch
    )
    webRouter.post(
      `${git}/checkout`,
      login,
      write,
      limit('gitWrite'),
      PaperGitController.checkout
    )
    webRouter.get(
      `${git}/latexdiff`,
      login,
      read,
      limit('latexdiff'),
      PaperGitController.latexdiff
    )
    // 변경 표시 PDF: 기준 커밋 이후 바뀐 문장 칠하기 + 코멘트 옆 여백 (ReviewPdfController.mjs)
    webRouter.get(`${git}/review-pdf`, login, read, limit('reviewPdf'), ReviewPdfController.reviewPdf)
    // 한글 PDF 자동 생성 선택
    webRouter.get('/project/:Project_id/paper/korean-pdf', login, read, KoreanPdfController.get)
    // 프로젝트 목록의 소유자·참여자 (노션 학생 정보·얼굴 사진, PaperPeople.mjs)
    webRouter.get('/paper/people/projects', login, PaperPeople.projectsPeople)
    webRouter.get('/paper/people/photo/:id', login, PaperPeople.photo)
    // 코멘트를 단 뒤 그 부분이 어떻게 바뀌었나 (CommentChange.mjs)
    webRouter.get('/project/:Project_id/paper/comment-change/:thread_id', login, read, CommentChange.commentChange)
    // 논문 전체 문단 번호(P)를 편집기·PDF 에서 셀 원고 글
    webRouter.get('/project/:Project_id/paper/manuscript', login, read, McpController.manuscript)
    webRouter.post('/project/:Project_id/paper/korean-pdf', login, write, KoreanPdfController.set)

    // 댓글(리뷰 패널): 커뮤니티 판에 빠진 서버 경로 (ReviewController.mjs)
    ProjectEditorHandler.trackChangesAvailable = true
    const p = '/project/:Project_id'
    const review = AuthorizationMiddleware.ensureUserCanWriteOrReviewProjectContent
    const resolver = AuthorizationMiddleware.ensureUserCanDeleteOrResolveThread
    webRouter.get(`${p}/threads`, login, read, ReviewController.getThreads)
    webRouter.get(`${p}/ranges`, login, read, ReviewController.getRanges)
    webRouter.get(`${p}/changes/users`, login, read, ReviewController.getChangesUsers)
    webRouter.post(`${p}/thread/:thread_id/messages`, login, review, limit('comment'), ReviewController.sendComment)
    webRouter.post(`${p}/thread/:thread_id/messages/:message_id/edit`, login, review, limit('comment'), ReviewController.editMessage)
    webRouter.delete(`${p}/thread/:thread_id/messages/:message_id`, login, write, ReviewController.deleteMessage)
    webRouter.delete(`${p}/thread/:thread_id/own-messages/:message_id`, login, review, ReviewController.deleteOwnMessage)
    webRouter.post(`${p}/doc/:doc_id/thread/:thread_id/resolve`, login, resolver, ReviewController.resolveThread)
    webRouter.post(`${p}/doc/:doc_id/thread/:thread_id/reopen`, login, resolver, ReviewController.reopenThread)
    webRouter.delete(`${p}/doc/:doc_id/thread/:thread_id`, login, resolver, ReviewController.deleteThread)
    webRouter.post(`${p}/doc/:doc_id/changes/accept`, login, write, ReviewController.acceptChanges)
    webRouter.post(`${p}/track_changes`, login, write, ReviewController.setTrackChanges)

    webRouter.get(`${git}/remote`, login, write, PaperGitController.getRemote)
    webRouter.put(
      `${git}/remote`,
      login,
      write,
      limit('gitWrite'),
      PaperGitController.setRemote
    )
    webRouter.post(
      `${git}/push`,
      login,
      write,
      limit('gitWrite'),
      PaperGitController.push
    )
  },
}
