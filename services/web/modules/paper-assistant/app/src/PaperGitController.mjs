// 편집기 → git-service 중계.
// 커밋·미리보기 때는 웹 서버가 프로젝트 전체 스냅샷을 만들어 보낸다.
// 브랜치 전환(checkout) 때는 git-service 가 돌려준 스냅샷으로 프로젝트를 바꾼다.
import { Readable } from 'node:stream'
import logger from '@overleaf/logger'
import SessionManager from '../../../../app/src/Features/Authentication/SessionManager.mjs'
import ProjectLocator from '../../../../app/src/Features/Project/ProjectLocator.mjs'
import UserGetter from '../../../../app/src/Features/User/UserGetter.mjs'
import PaperServiceClient, { getConfig } from './PaperServiceClient.mjs'
import ProjectSnapshot from './ProjectSnapshot.mjs'
import { sendServiceError } from './PaperAiController.mjs'

function projectPath(req, suffix = '') {
  return `/projects/${req.params.Project_id}${suffix}`
}

async function author(req) {
  const userId = SessionManager.getLoggedInUserId(req.session)
  const user = await UserGetter.promises.getUser(userId, {
    email: 1,
    first_name: 1,
    last_name: 1,
  })
  const name =
    [user?.first_name, user?.last_name].filter(Boolean).join(' ').trim() ||
    user?.email ||
    'Overleaf user'
  return { name, email: user?.email || 'unknown@localhost' }
}

async function branches(req, res, next) {
  try {
    res.json(await PaperServiceClient.git('GET', projectPath(req, '/branches')))
  } catch (err) {
    sendServiceError(res, err, next)
  }
}

async function log(req, res, next) {
  try {
    const { branch, limit, path } = req.query
    res.json(
      await PaperServiceClient.git('GET', projectPath(req, '/log'), {
        query: { branch, limit, path },
      })
    )
  } catch (err) {
    sendServiceError(res, err, next)
  }
}

/** 한 커밋의 파일 하나 (편집기에서 그 커밋과 달라진 곳을 색으로 보일 때) */
async function file(req, res, next) {
  try {
    const { ref, path } = req.query
    if (typeof path !== 'string' || !path) return res.status(400).json({ error: 'path 가 필요합니다.' })
    res.json(
      await PaperServiceClient.git('GET', projectPath(req, '/file'), {
        query: { ref, path: path.replace(/^\//, '') },
      })
    )
  } catch (err) {
    sendServiceError(res, err, next)
  }
}

async function diff(req, res, next) {
  try {
    const { from, to, path } = req.query
    res.json(
      await PaperServiceClient.git('GET', projectPath(req, '/diff'), {
        query: { from, to, path },
      })
    )
  } catch (err) {
    sendServiceError(res, err, next)
  }
}

async function preview(req, res, next) {
  try {
    const { files, skipped } = await ProjectSnapshot.buildSnapshot(
      req.params.Project_id,
      getConfig()
    )
    const result = await PaperServiceClient.git(
      'POST',
      projectPath(req, '/preview'),
      {
        body: { branch: req.body?.branch, files },
      }
    )
    res.json({ ...result, skipped })
  } catch (err) {
    sendServiceError(res, err, next)
  }
}

async function commit(req, res, next) {
  const message = (req.body?.message || '').trim()
  if (!message) {
    return res.status(400).json({ error: '커밋 메시지를 입력하세요.' })
  }
  try {
    const { files, skipped } = await ProjectSnapshot.buildSnapshot(
      req.params.Project_id,
      getConfig()
    )
    const result = await PaperServiceClient.git(
      'POST',
      projectPath(req, '/commit'),
      {
        body: {
          branch: req.body?.branch,
          message,
          author: await author(req),
          files,
        },
      }
    )
    res.json({ ...result, skipped })
  } catch (err) {
    sendServiceError(res, err, next)
  }
}

async function createBranch(req, res, next) {
  try {
    res.json(
      await PaperServiceClient.git('POST', projectPath(req, '/branches'), {
        body: { name: req.body?.name, from: req.body?.from },
      })
    )
  } catch (err) {
    sendServiceError(res, err, next)
  }
}

async function deleteBranch(req, res, next) {
  try {
    res.json(
      await PaperServiceClient.git(
        'DELETE',
        projectPath(req, `/branches/${encodeURIComponent(req.params.name)}`)
      )
    )
  } catch (err) {
    sendServiceError(res, err, next)
  }
}

async function checkout(req, res, next) {
  const projectId = req.params.Project_id
  const branch = req.body?.branch
  if (!branch) {
    return res.status(400).json({ error: '브랜치를 지정하세요.' })
  }
  try {
    // 커밋하지 않은 변경이 있으면 막는다 (force 로 무시 가능)
    if (!req.body?.force) {
      const { files } = await ProjectSnapshot.buildSnapshot(
        projectId,
        getConfig()
      )
      const pending = await PaperServiceClient.git(
        'POST',
        projectPath(req, '/preview'),
        {
          body: { files },
        }
      )
      if (pending.changed?.length) {
        return res.status(409).json({
          error:
            '커밋하지 않은 변경이 있습니다. 먼저 커밋하거나 강제로 전환하세요.',
          changed: pending.changed,
        })
      }
    }
    const snapshot = await PaperServiceClient.git(
      'POST',
      projectPath(req, '/checkout'),
      {
        body: { branch },
      }
    )
    const userId = SessionManager.getLoggedInUserId(req.session)
    const applied = await ProjectSnapshot.applySnapshot(
      projectId,
      userId,
      snapshot.files || []
    )
    logger.debug(
      { projectId, branch, applied },
      'paper-git: checked out branch'
    )
    res.json({ branch, commit: snapshot.commit, applied })
  } catch (err) {
    sendServiceError(res, err, next)
  }
}

async function latexdiff(req, res, next) {
  const { from, to, format } = req.query
  try {
    let mainFile = req.query.mainFile
    if (!mainFile) {
      const { path } = await ProjectLocator.promises.findRootDoc({
        project_id: req.params.Project_id,
      })
      mainFile = path?.fileSystem?.replace(/^\//, '') || 'main.md'
    }
    const response = await PaperServiceClient.git(
      'POST',
      projectPath(req, '/latexdiff'),
      {
        body: { from, to, mainFile },
        query: { format },
        raw: true,
        timeout: 300_000,
      }
    )
    res.setHeader(
      'Content-Type',
      response.headers.get('content-type') || 'application/pdf'
    )
    res.setHeader(
      'Content-Disposition',
      format === 'tex'
        ? 'inline; filename="diff.tex"'
        : 'inline; filename="diff.pdf"'
    )
    Readable.fromWeb(response.body).pipe(res)
  } catch (err) {
    sendServiceError(res, err, next)
  }
}

async function getRemote(req, res, next) {
  try {
    res.json(await PaperServiceClient.git('GET', projectPath(req, '/remote')))
  } catch (err) {
    sendServiceError(res, err, next)
  }
}

async function setRemote(req, res, next) {
  try {
    res.json(
      await PaperServiceClient.git('PUT', projectPath(req, '/remote'), {
        body: { url: req.body?.url },
      })
    )
  } catch (err) {
    sendServiceError(res, err, next)
  }
}

async function push(req, res, next) {
  try {
    res.json(
      await PaperServiceClient.git('POST', projectPath(req, '/push'), {
        body: { branch: req.body?.branch },
        timeout: 300_000,
      })
    )
  } catch (err) {
    sendServiceError(res, err, next)
  }
}

export default {
  file,
  branches,
  log,
  diff,
  preview,
  commit,
  createBranch,
  deleteBranch,
  checkout,
  latexdiff,
  getRemote,
  setRemote,
  push,
}
