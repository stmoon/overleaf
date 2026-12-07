import logger from '@overleaf/logger'
import AuthenticationController from '../../../../app/src/Features/Authentication/AuthenticationController.mjs'
import AuthorizationMiddleware from '../../../../app/src/Features/Authorization/AuthorizationMiddleware.mjs'
import RateLimiterMiddleware from '../../../../app/src/Features/Security/RateLimiterMiddleware.mjs'
import { RateLimiter } from '../../../../app/src/infrastructure/RateLimiter.mjs'
import PaperAiController from './PaperAiController.mjs'
import PaperGitController from './PaperGitController.mjs'
import PaperProjectController from './PaperProjectController.mjs'
import PaperReaderController from './PaperReaderController.mjs'
import express from 'express'

const rateLimiters = {
  ai: new RateLimiter('paper-ai', { points: 60, duration: 60 }),
  define: new RateLimiter('paper-ai-define', { points: 120, duration: 60 }),
  gitWrite: new RateLimiter('paper-git-write', { points: 30, duration: 60 }),
  latexdiff: new RateLimiter('paper-git-latexdiff', {
    points: 10,
    duration: 60,
  }),
  newPaper: new RateLimiter('paper-new', { points: 20, duration: 60 }),
  reader: new RateLimiter('paper-reader', { points: 20, duration: 60 }),
}

export default {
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

    // PDF 읽기: 컴파일된 PDF 를 PaperReviewer 에 올린다 (본문은 PDF 그대로)
    webRouter.post(
      '/project/:Project_id/paper/reader',
      login,
      read,
      limit('reader'),
      express.raw({ type: 'application/pdf', limit: '50mb' }),
      PaperReaderController.open
    )

    // Git
    const git = '/project/:Project_id/paper/git'
    webRouter.get(`${git}/branches`, login, read, PaperGitController.branches)
    webRouter.get(`${git}/log`, login, read, PaperGitController.log)
    webRouter.get(`${git}/diff`, login, read, PaperGitController.diff)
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
