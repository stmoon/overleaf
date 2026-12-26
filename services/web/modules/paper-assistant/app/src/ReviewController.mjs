// 댓글(리뷰 패널) 서버 경로. Overleaf 커뮤니티 판에는 댓글 화면과 chat 서비스(스레드 저장)는 있지만
// 그 사이를 잇는 웹 경로가 빠져 있어(유료판 track-changes 모듈 몫) 댓글을 달 수 없었다.
// 같은 경로를 여기서 chat 서비스와 document-updater 로 이어 준다.
//  - 스레드 목록·댓글 달기·고치기·지우기·해결·다시 열기·스레드 지우기
//  - 변경 추적 켜기/끄기, 변경 받아들이기, 프로젝트 ranges, 변경한 사람 목록
import logger from '@overleaf/logger'
import { expressify } from '@overleaf/promise-utils'
import ChatApiHandler from '../../../../app/src/Features/Chat/ChatApiHandler.mjs'
import DocumentUpdaterHandler from '../../../../app/src/Features/DocumentUpdater/DocumentUpdaterHandler.mjs'
import DocstoreManager from '../../../../app/src/Features/Docstore/DocstoreManager.mjs'
import EditorRealTimeController from '../../../../app/src/Features/Editor/EditorRealTimeController.mjs'
import SessionManager from '../../../../app/src/Features/Authentication/SessionManager.mjs'
import UserInfoManager from '../../../../app/src/Features/User/UserInfoManager.mjs'
import UserInfoController from '../../../../app/src/Features/User/UserInfoController.mjs'
import { Project } from '../../../../app/src/models/Project.mjs'

const MAX_COMMENT = 10_000

function userId(req) {
  return SessionManager.getLoggedInUserId(req.session)?.toString() || null
}

/** 사용자 id 들 → {id: 화면용 사용자 정보} */
async function usersById(ids) {
  const out = {}
  await Promise.all(
    [...new Set(ids.filter(Boolean).map(String))].map(async id => {
      try {
        out[id] = UserInfoController.formatPersonalInfo(
          await UserInfoManager.promises.getPersonalInfo(id)
        )
      } catch (err) {
        logger.warn({ err, userId: id }, 'paper-review: user lookup failed')
        out[id] = { id }
      }
    })
  )
  return out
}

function content(req) {
  const c = req.body?.content
  return typeof c === 'string' && c.trim() && c.length <= MAX_COMMENT ? c : null
}

async function getThreads(req, res) {
  const projectId = req.params.Project_id
  const threads = await ChatApiHandler.promises.getThreads(projectId)
  const ids = []
  for (const t of Object.values(threads)) {
    for (const m of t.messages || []) ids.push(m.user_id)
    if (t.resolved_by_user_id) ids.push(t.resolved_by_user_id)
  }
  const users = await usersById(ids)
  for (const t of Object.values(threads)) {
    for (const m of t.messages || []) m.user = users[m.user_id] || { id: m.user_id }
    if (t.resolved_by_user_id) t.resolved_by_user = users[t.resolved_by_user_id]
  }
  res.json(threads)
}

async function sendComment(req, res) {
  const { Project_id: projectId, thread_id: threadId } = req.params
  const text = content(req)
  if (!text) return res.status(400).json({ error: '댓글 내용이 없거나 너무 깁니다' })
  const uid = userId(req)
  const message = await ChatApiHandler.promises.sendComment(projectId, threadId, uid, text)
  message.user = (await usersById([uid]))[uid]
  EditorRealTimeController.emitToRoom(projectId, 'new-comment', threadId, message)
  res.sendStatus(204)
}

async function editMessage(req, res) {
  const { Project_id: projectId, thread_id: threadId, message_id: messageId } = req.params
  const text = content(req)
  if (!text) return res.status(400).json({ error: '댓글 내용이 없거나 너무 깁니다' })
  await ChatApiHandler.promises.editMessage(projectId, threadId, messageId, userId(req), text)
  EditorRealTimeController.emitToRoom(projectId, 'edit-message', threadId, messageId, text)
  res.sendStatus(204)
}

async function deleteMessage(req, res) {
  const { Project_id: projectId, thread_id: threadId, message_id: messageId } = req.params
  await ChatApiHandler.promises.deleteMessage(projectId, threadId, messageId)
  EditorRealTimeController.emitToRoom(projectId, 'delete-message', threadId, messageId)
  res.sendStatus(204)
}

async function deleteOwnMessage(req, res) {
  const { Project_id: projectId, thread_id: threadId, message_id: messageId } = req.params
  await ChatApiHandler.promises.deleteUserMessage(projectId, threadId, userId(req), messageId)
  EditorRealTimeController.emitToRoom(projectId, 'delete-message', threadId, messageId)
  res.sendStatus(204)
}

async function resolveThread(req, res) {
  const { Project_id: projectId, doc_id: docId, thread_id: threadId } = req.params
  const uid = userId(req)
  await DocumentUpdaterHandler.promises.resolveThread(projectId, docId, threadId, uid)
  await ChatApiHandler.promises.resolveThread(projectId, threadId, uid)
  const user = (await usersById([uid]))[uid]
  EditorRealTimeController.emitToRoom(projectId, 'resolve-thread', threadId, user)
  res.sendStatus(204)
}

async function reopenThread(req, res) {
  const { Project_id: projectId, doc_id: docId, thread_id: threadId } = req.params
  await DocumentUpdaterHandler.promises.reopenThread(projectId, docId, threadId, userId(req))
  await ChatApiHandler.promises.reopenThread(projectId, threadId)
  EditorRealTimeController.emitToRoom(projectId, 'reopen-thread', threadId)
  res.sendStatus(204)
}

async function deleteThread(req, res) {
  const { Project_id: projectId, doc_id: docId, thread_id: threadId } = req.params
  await DocumentUpdaterHandler.promises.deleteThread(projectId, docId, threadId, userId(req))
  await ChatApiHandler.promises.deleteThread(projectId, threadId)
  EditorRealTimeController.emitToRoom(projectId, 'delete-thread', threadId)
  res.sendStatus(204)
}

// 프로젝트 전체 문서의 코멘트·변경 범위 ("해결된 코멘트" 목록이 쓴다).
// 문서 갱신 서버(redis)에는 지금 열려 있는 문서만 있어서, 거기서 읽으면 닫힌 파일의 코멘트가 빠져
// 해결된 코멘트가 하나도 안 보였다. 먼저 저장(flush)하고 docstore 에서 모든 문서의 범위를 읽는다
export function toRangesList(docs) {
  return (docs || []).map(d => ({ id: String(d._id ?? d.id), ranges: d.ranges || {} }))
}

async function getRanges(req, res) {
  const projectId = req.params.Project_id
  await DocumentUpdaterHandler.promises.flushProjectToMongo(projectId)
  res.json(toRangesList(await DocstoreManager.promises.getAllRanges(projectId)))
}

/** 변경 추적으로 글을 바꾼 사람들 (리뷰 패널에 이름을 보여 준다) */
async function getChangesUsers(req, res) {
  const docs = await DocumentUpdaterHandler.promises.getProjectRanges(req.params.Project_id)
  const ids = []
  for (const d of docs || []) {
    for (const c of d.ranges?.changes || []) ids.push(c.metadata?.user_id)
  }
  res.json(Object.values(await usersById(ids)))
}

async function acceptChanges(req, res) {
  const { Project_id: projectId, doc_id: docId } = req.params
  const ids = Array.isArray(req.body?.change_ids) ? req.body.change_ids.map(String) : []
  if (!ids.length) return res.status(400).json({ error: 'change_ids 가 없습니다' })
  await DocumentUpdaterHandler.promises.acceptChanges(projectId, docId, ids, userId(req))
  EditorRealTimeController.emitToRoom(projectId, 'accept-changes', docId, ids)
  res.sendStatus(204)
}

/** 변경 추적: {on: bool} 은 모두에게, {on_for: {사용자: bool}, on_for_guests} 는 사람마다 */
async function setTrackChanges(req, res) {
  const projectId = req.params.Project_id
  const body = req.body || {}
  let state
  if (typeof body.on === 'boolean') {
    state = body.on
  } else if (body.on_for && typeof body.on_for === 'object') {
    state = {}
    for (const [k, v] of Object.entries(body.on_for)) if (v === true) state[k] = true
    if (body.on_for_guests === true) state.__guests__ = true
  } else {
    return res.status(400).json({ error: 'on 또는 on_for 가 필요합니다' })
  }
  await Project.updateOne({ _id: projectId }, { $set: { track_changes: state } }).exec()
  EditorRealTimeController.emitToRoom(projectId, 'toggle-track-changes', state)
  res.sendStatus(204)
}

export default {
  getThreads: expressify(getThreads),
  sendComment: expressify(sendComment),
  editMessage: expressify(editMessage),
  deleteMessage: expressify(deleteMessage),
  deleteOwnMessage: expressify(deleteOwnMessage),
  resolveThread: expressify(resolveThread),
  reopenThread: expressify(reopenThread),
  deleteThread: expressify(deleteThread),
  getRanges: expressify(getRanges),
  getChangesUsers: expressify(getChangesUsers),
  acceptChanges: expressify(acceptChanges),
  setTrackChanges: expressify(setTrackChanges),
}
