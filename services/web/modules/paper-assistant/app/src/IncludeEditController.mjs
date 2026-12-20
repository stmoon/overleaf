// Visual 에서 \input 으로 펼쳐 보인 다른 파일의 글을 그 자리에서 고친다.
// POST /project/:Project_id/paper/include-edit { path, from, to, original, text }
//  - 쓰기 직전에 편집 중인 최신 글(document-updater)을 읽어 [from, to) 가 original 그대로일 때만 바꾼다
//  - 자리가 밀렸으면(앞쪽을 누가 고쳤으면) 같은 원문이 한 곳에만 있을 때 그곳을 바꾼다
//  - 원문이 바뀌었으면 409 (덮어쓰지 않는다)
import logger from '@overleaf/logger'
import { expressify } from '@overleaf/promise-utils'
import SessionManager from '../../../../app/src/Features/Authentication/SessionManager.mjs'
import DocumentUpdaterHandler from '../../../../app/src/Features/DocumentUpdater/DocumentUpdaterHandler.mjs'
import ProjectEntityHandler from '../../../../app/src/Features/Project/ProjectEntityHandler.mjs'
import EditorRealTimeController from '../../../../app/src/Features/Editor/EditorRealTimeController.mjs'

const SOURCE = 'paper-include-edit'
const MAX = 200000

/** 지금 글에서 original 의 자리: 그 자리 그대로면 그곳, 아니면 한 곳에만 있을 때 그곳 (없으면 -1) */
export function locateOriginal(cur, from, original) {
  if (Number.isInteger(from) && from >= 0 && cur.slice(from, from + original.length) === original) return from
  const first = cur.indexOf(original)
  if (first < 0 || cur.indexOf(original, first + 1) >= 0) return -1
  return first
}

async function includeEdit(req, res) {
  const projectId = req.params.Project_id
  const userId = SessionManager.getLoggedInUserId(req.session)
  const { path, from, original, text } = req.body || {}
  if (typeof path !== 'string' || typeof original !== 'string' || typeof text !== 'string') {
    return res.status(400).json({ error: 'path, original, text 가 필요합니다' })
  }
  if (!original.trim() || original.length > MAX || text.length > MAX) {
    return res.status(400).json({ error: '고칠 글이 비었거나 너무 깁니다' })
  }
  const want = path.startsWith('/') ? path : `/${path}`
  await DocumentUpdaterHandler.promises.flushProjectToMongo(projectId)
  const docs = await ProjectEntityHandler.promises.getAllDocs(projectId)
  const doc = docs[want]
  if (!doc?._id) return res.status(404).json({ error: `문서를 찾지 못했습니다: ${want}` })
  const docId = doc._id.toString()

  const live = await DocumentUpdaterHandler.promises.getDocument(projectId, docId, -1)
  const cur = (live.lines || []).join('\n')
  const at = locateOriginal(cur, Number(from), original)
  if (at < 0) {
    return res.status(409).json({ error: '그 부분이 그사이 바뀌었습니다. 다시 불러온 글을 보고 고쳐 주세요. 바꾸지 않았습니다.' })
  }
  const updated = cur.slice(0, at) + text + cur.slice(at + original.length)
  const check = await DocumentUpdaterHandler.promises.getDocument(projectId, docId, -1)
  if (check.version !== live.version) {
    return res.status(409).json({ error: '확인하는 동안 문서가 바뀌었습니다. 다시 시도해 주세요. 바꾸지 않았습니다.' })
  }
  await DocumentUpdaterHandler.promises.setDocument(projectId, docId, userId, updated.split('\n'), SOURCE)
  try {
    // 프로젝트를 열어 둔 편집기들이 다시 컴파일·다시 불러오게 (MCP 수정과 같은 알림)
    EditorRealTimeController.emitToRoom(projectId, 'paper-mcp-changed', { path: want })
  } catch (err) {
    logger.warn({ err, projectId }, 'include edit: notify failed')
  }
  res.json({ ok: true, path: want, from: at, to: at + text.length, text: updated })
}

export default { includeEdit: expressify(includeEdit) }
