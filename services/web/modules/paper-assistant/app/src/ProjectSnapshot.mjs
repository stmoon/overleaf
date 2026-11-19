// Overleaf 프로젝트 ↔ git-service 스냅샷 변환.
//
// 스냅샷 형식: [{ path: 'main.md', content: <base64> }]  (앞의 '/' 없음)
//
// - buildSnapshot: 편집 중인 내용을 먼저 Mongo 로 flush 한 뒤, 문서(텍스트)와
//   파일(그림 등 바이너리)을 모두 모은다. 바이너리는 history-v1 의 blob 에서 읽는다.
// - applySnapshot: 브랜치 전환(checkout) 시 스냅샷 내용으로 프로젝트를 맞춘다.
//   바뀐 것만 고치고, 스냅샷에 없는 항목은 지운다. 실시간 편집 중인 사용자에게도
//   일반 편집처럼 반영된다 (EditorController 경유).
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import Path from 'node:path'
import logger from '@overleaf/logger'
import ProjectEntityHandler from '../../../../app/src/Features/Project/ProjectEntityHandler.mjs'
import ProjectGetter from '../../../../app/src/Features/Project/ProjectGetter.mjs'
import DocumentUpdaterHandler from '../../../../app/src/Features/DocumentUpdater/DocumentUpdaterHandler.mjs'
import HistoryManager from '../../../../app/src/Features/History/HistoryManager.mjs'
import EditorController from '../../../../app/src/Features/Editor/EditorController.mjs'
import FileTypeManager from '../../../../app/src/Features/Uploads/FileTypeManager.mjs'

export const SOURCE = 'paper-git'

function stripSlash(path) {
  return path.replace(/^\//, '')
}

/** git 과 같은 방식의 blob 해시 (Overleaf 파일 hash 와 같다) */
export function gitBlobHash(buffer) {
  return crypto
    .createHash('sha1')
    .update(`blob ${buffer.length}\0`)
    .update(buffer)
    .digest('hex')
}

async function streamToBuffer(stream, maxBytes) {
  const chunks = []
  let size = 0
  for await (const chunk of stream) {
    size += chunk.length
    if (size > maxBytes) {
      stream.destroy?.()
      return null
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

/**
 * @returns {Promise<{files: {path: string, content: string}[], skipped: {path: string, reason: string}[], rootDocPath: string|null}>}
 */
export async function buildSnapshot(projectId, { maxFileBytes }) {
  await DocumentUpdaterHandler.promises.flushProjectToMongo(projectId)
  const project = await ProjectGetter.promises.getProject(projectId, {
    rootDoc_id: 1,
  })
  const docs = await ProjectEntityHandler.promises.getAllDocs(projectId)
  const fileEntries = await ProjectEntityHandler.promises.getAllFiles(projectId)

  const files = []
  const skipped = []
  let rootDocPath = null

  for (const [path, doc] of Object.entries(docs)) {
    const content = (doc.lines || []).join('\n')
    files.push({
      path: stripSlash(path),
      content: Buffer.from(content, 'utf8').toString('base64'),
    })
    if (
      project.rootDoc_id &&
      doc._id?.toString() === project.rootDoc_id.toString()
    ) {
      rootDocPath = stripSlash(path)
    }
  }

  for (const [path, file] of Object.entries(fileEntries)) {
    if (!file.hash) {
      skipped.push({ path: stripSlash(path), reason: 'no-hash' })
      continue
    }
    try {
      const { stream } = await HistoryManager.promises.requestBlobWithProjectId(
        projectId,
        file.hash
      )
      const buffer = await streamToBuffer(stream, maxFileBytes)
      if (buffer == null) {
        skipped.push({ path: stripSlash(path), reason: 'too-large' })
        continue
      }
      files.push({
        path: stripSlash(path),
        content: buffer.toString('base64'),
      })
    } catch (err) {
      logger.warn(
        { err, projectId, path },
        'paper-git: failed to read file blob'
      )
      skipped.push({ path: stripSlash(path), reason: 'read-failed' })
    }
  }

  files.sort((a, b) => a.path.localeCompare(b.path))
  return { files, skipped, rootDocPath }
}

/**
 * 스냅샷 내용으로 프로젝트를 바꾼다.
 * @returns {Promise<{updated: string[], added: string[], deleted: string[]}>}
 */
export async function applySnapshot(projectId, userId, snapshotFiles) {
  await DocumentUpdaterHandler.promises.flushProjectToMongo(projectId)
  const docs = await ProjectEntityHandler.promises.getAllDocs(projectId)
  const fileEntries = await ProjectEntityHandler.promises.getAllFiles(projectId)

  const current = new Map()
  for (const [path, doc] of Object.entries(docs)) {
    current.set(stripSlash(path), {
      type: 'doc',
      content: (doc.lines || []).join('\n'),
    })
  }
  for (const [path, file] of Object.entries(fileEntries)) {
    current.set(stripSlash(path), { type: 'file', hash: file.hash })
  }

  const result = { updated: [], added: [], deleted: [] }
  const wanted = new Set()
  const tmpDir = await fs.mkdtemp(Path.join(os.tmpdir(), 'paper-git-'))
  try {
    for (const { path, content } of snapshotFiles) {
      wanted.add(path)
      const buffer = Buffer.from(content, 'base64')
      const existing = current.get(path)
      const fsPath = Path.join(tmpDir, crypto.randomUUID())
      await fs.writeFile(fsPath, buffer)
      const { binary } = await FileTypeManager.promises.getType(
        path,
        fsPath,
        existing?.type
      )
      const elementPath = '/' + path

      if (!binary) {
        const text = buffer.toString('utf8')
        if (existing?.type === 'doc' && existing.content === text) {
          continue
        }
        if (existing?.type === 'file') {
          await EditorController.promises.deleteEntityWithPath(
            projectId,
            elementPath,
            SOURCE,
            userId
          )
        }
        await EditorController.promises.upsertDocWithPath(
          projectId,
          elementPath,
          text.split(/\r\n|\n|\r/),
          SOURCE,
          userId
        )
      } else {
        if (
          existing?.type === 'file' &&
          existing.hash === gitBlobHash(buffer)
        ) {
          continue
        }
        if (existing?.type === 'doc') {
          await EditorController.promises.deleteEntityWithPath(
            projectId,
            elementPath,
            SOURCE,
            userId
          )
        }
        await EditorController.promises.upsertFileWithPath(
          projectId,
          elementPath,
          fsPath,
          null,
          SOURCE,
          userId
        )
      }
      ;(existing ? result.updated : result.added).push(path)
    }

    for (const path of current.keys()) {
      if (!wanted.has(path)) {
        await EditorController.promises.deleteEntityWithPath(
          projectId,
          '/' + path,
          SOURCE,
          userId
        )
        result.deleted.push(path)
      }
    }
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true })
  }
  return result
}

export default { buildSnapshot, applySnapshot, gitBlobHash, SOURCE }
