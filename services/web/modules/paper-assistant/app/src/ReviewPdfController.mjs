// 변경 표시 PDF 내려받기: GET /project/:id/paper/git/review-pdf?ref=<기준 커밋>
//  - 지금 원고(.tex)를 기준 커밋과 비교해 바뀐 문장을 칠하고, 풀리지 않은 코멘트를 옆 여백에 적은 사본을 만든다 (ReviewPdf.mjs)
//  - 사본은 CLSI 에 "<프로젝트>ffffffff" 라는 별도 컴파일로 보낸다: 편집기의 평소 PDF·캐시는 건드리지 않는다
//  - soul 이 어떤 문장을 못 다뤄 PDF 가 안 나오면, 칠하기 대신 글자색으로 한 번 더 만든다
import logger from '@overleaf/logger'
import ClsiManager from '../../../../app/src/Features/Compile/ClsiManager.mjs'
import CompileManager from '../../../../app/src/Features/Compile/CompileManager.mjs'
import ProjectGetter from '../../../../app/src/Features/Project/ProjectGetter.mjs'
import ProjectEntityHandler from '../../../../app/src/Features/Project/ProjectEntityHandler.mjs'
import DocumentUpdaterHandler from '../../../../app/src/Features/DocumentUpdater/DocumentUpdaterHandler.mjs'
import DocstoreManager from '../../../../app/src/Features/Docstore/DocstoreManager.mjs'
import ChatApiHandler from '../../../../app/src/Features/Chat/ChatApiHandler.mjs'
import UserGetter from '../../../../app/src/Features/User/UserGetter.mjs'
import PaperServiceClient, { PaperServiceError } from './PaperServiceClient.mjs'
import { sendServiceError } from './PaperAiController.mjs'
import { injectReviewPreamble, markupDoc } from './ReviewPdf.mjs'

const TEX_RE = /\.tex$/i

function userName(u) {
  if (!u) return '알 수 없음'
  const name = [u.first_name, u.last_name].filter(Boolean).join(' ').trim()
  return name || (u.email ? u.email.split('@')[0] : '알 수 없음')
}

async function baseFile(projectId, ref, path) {
  return await PaperServiceClient.git('GET', `/projects/${projectId}/file`, { query: { ref, path } })
}

/** 코멘트: 문서별 [{from,to,quote,threadId}] + 스레드 글 (풀린 것은 뺀다) */
async function loadComments(projectId) {
  const [ranges, threads] = await Promise.all([
    DocstoreManager.promises.getAllRanges(projectId),
    ChatApiHandler.promises.getThreads(projectId).catch(err => {
      logger.warn({ err, projectId }, 'review pdf: threads unavailable')
      return {}
    }),
  ])
  const userIds = new Set()
  for (const t of Object.values(threads || {})) for (const m of t.messages || []) if (m.user_id) userIds.add(String(m.user_id))
  const users = userIds.size
    ? await UserGetter.promises.getUsers([...userIds], { first_name: 1, last_name: 1, email: 1 })
    : []
  const nameOf = new Map(users.map(u => [String(u._id), userName(u)]))
  const byDoc = new Map()
  for (const d of ranges || []) {
    const list = []
    for (const c of d.ranges?.comments || []) {
      const thread = threads?.[c.op?.t]
      if (!thread || thread.resolved || !thread.messages?.length) continue
      const from = c.op.p
      const quote = c.op.c || ''
      list.push({
        from,
        to: from + quote.length,
        quote,
        messages: thread.messages.map(m => ({ author: nameOf.get(String(m.user_id)) || '알 수 없음', content: m.content || '' })),
      })
    }
    if (list.length) byDoc.set(String(d._id), list)
  }
  return byDoc
}

async function compileReview(projectId, project, docs, files) {
  const limits = await CompileManager.promises.getProjectCompileLimits(projectId)
  // 평소 컴파일과 겹치지 않는 별도 이름. nginx 가 출력 파일을 16진수 이름(/project/[0-9a-f]+/...)으로만 내주므로 16진수로 붙인다
  const submissionId = `${projectId}ffffffff`
  const options = {
    timeout: limits.timeout,
    compileGroup: limits.compileGroup,
    compileBackendClass: limits.compileBackendClass,
    syncType: 'full',
    draft: false,
    stopOnFirstError: false,
  }
  const req = ClsiManager._finaliseRequest(submissionId, options, { ...project, paperKoreanPdf: false }, docs, files)
  const result = await ClsiManager.promises.sendExternalRequest(submissionId, req, options)
  const pdf = result.outputFiles?.find(f => f.path === 'output.pdf')
  if (!pdf) return { status: result.status, stream: null }
  const stream = await ClsiManager.promises.getOutputFileStream(
    submissionId,
    null,
    result.clsiServerId,
    pdf.build || result.buildId,
    'output.pdf'
  )
  return { status: result.status, stream }
}

async function reviewPdf(req, res, next) {
  const projectId = req.params.Project_id
  const ref = typeof req.query.ref === 'string' && /^[\w./-]{1,100}$/.test(req.query.ref) ? req.query.ref : 'HEAD'
  try {
    const project = await ProjectGetter.promises.getProject(projectId, {
      name: 1,
      compiler: 1,
      imageName: 1,
      rootDoc_id: 1,
      'overleaf.history.id': 1,
    })
    if (!project) return res.status(404).json({ error: '프로젝트가 없습니다.' })

    await DocumentUpdaterHandler.promises.flushProjectToMongo(projectId)
    const [docs, files, comments] = await Promise.all([
      ProjectEntityHandler.promises.getAllDocs(projectId),
      ProjectEntityHandler.promises.getAllFiles(projectId),
      loadComments(projectId),
    ])

    // 루트 문서
    let rootPath = null
    for (const [path, doc] of Object.entries(docs)) {
      if (project.rootDoc_id && String(doc._id) === String(project.rootDoc_id)) rootPath = path
    }
    if (!rootPath && docs['/main.tex']) rootPath = '/main.tex'
    if (!rootPath || !TEX_RE.test(rootPath)) {
      return res.status(422).json({ error: '변경 표시 PDF 는 LaTeX(.tex) 원고에서만 만들 수 있습니다.' })
    }

    // 원고 파일마다 기준 글과 비교해 표시
    let commit = null
    const stats = { changed: 0, outside: 0, comments: 0, tooBig: [] }
    const cmtLabel = { n: 0 }
    const marked = {}
    const texPaths = Object.keys(docs)
      .filter(p => TEX_RE.test(p))
      .sort((a, b) => (a === rootPath ? -1 : b === rootPath ? 1 : a.localeCompare(b)))
    for (const path of Object.keys(docs)) marked[path] = docs[path]
    for (const path of texPaths) {
      const doc = docs[path]
      const text = (doc.lines || []).join('\n')
      let base
      try {
        const r = await baseFile(projectId, ref, path.replace(/^\//, ''))
        commit = commit || r.commit
        base = r.content ?? ''
      } catch (err) {
        if (err instanceof PaperServiceError && err.status === 404) {
          return res.status(409).json({ error: '비교할 기준 커밋이 없습니다. Git 패널에서 먼저 커밋하세요.' })
        }
        throw err
      }
      const list = (comments.get(String(doc._id)) || [])
        .sort((a, b) => a.from - b.from)
        .map(c => ({ ...c, label: `C${++cmtLabel.n}` }))
      const r = markupDoc(text, base, list, { path: path.replace(/^\//, '') })
      stats.changed += r.changed
      stats.outside += r.outside
      stats.comments += r.comments
      if (r.tooBig) stats.tooBig.push(path)
      marked[path] = { ...doc, lines: r.text.split('\n') }
    }

    // 기준 커밋 이름·날짜 (머리글)
    let baseLabel = commit ? commit.slice(0, 7) : ref
    try {
      const log = await PaperServiceClient.git('GET', `/projects/${projectId}/log`, { query: { limit: 300 } })
      const c = (log.commits || []).find(x => commit && x.hash === commit)
      if (c) baseLabel = `${c.hash.slice(0, 7)} “${c.message.split('\n')[0].slice(0, 40)}” (${String(c.date).slice(0, 10)})`
    } catch {}
    const now = new Date()
    const p2 = n => String(n).padStart(2, '0')
    const made = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}`
    const header = `변경 표시 — 기준 커밋 ${baseLabel} 이후 바뀐 문장(노란색), 코멘트 ${stats.comments}개(파란색) · ${made} 생성`

    const rootText = marked[rootPath].lines.join('\n')
    const build = simple => {
      const withPre = injectReviewPreamble(rootText, { header, simple })
      return withPre === null ? null : { ...marked, [rootPath]: { ...marked[rootPath], lines: withPre.split('\n') } }
    }
    const first = build(false)
    if (!first) return res.status(422).json({ error: '루트 문서에서 \\begin{document} 를 찾지 못했습니다.' })

    let out = await compileReview(projectId, project, first, files)
    if (!out.stream) {
      logger.warn({ projectId, status: out.status }, 'review pdf: soul compile gave no pdf, retrying with text colour')
      out = await compileReview(projectId, project, build(true), files)
    }
    if (!out.stream) {
      return res.status(422).json({ error: `PDF 를 만들지 못했습니다 (컴파일 결과: ${out.status}). 원고가 평소에 컴파일되는지 먼저 확인하세요.` })
    }
    const name = `${(project.name || 'paper').replace(/[\\/:*?"<>|]+/g, '_')}-변경표시.pdf`
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="review.pdf"; filename*=UTF-8''${encodeURIComponent(name)}`)
    res.setHeader('X-Paper-Review', encodeURIComponent(JSON.stringify(stats)))
    out.stream.pipe(res)
  } catch (err) {
    sendServiceError(res, err, next)
  }
}

export default { reviewPdf }
