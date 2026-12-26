// 코멘트를 단 뒤 그 부분이 어떻게 바뀌었나: 코멘트를 쓴 때의 히스토리 판과 지금의 차이에서
// 코멘트 자리(앞뒤 문장 포함)만 잘라 준다. 해결된 코멘트도 같다.
import Settings from '@overleaf/settings'
import { fetchJson } from '@overleaf/fetch-utils'
import { expressify } from '@overleaf/promise-utils'
import ChatApiHandler from '../../../../app/src/Features/Chat/ChatApiHandler.mjs'
import DocstoreManager from '../../../../app/src/Features/Docstore/DocstoreManager.mjs'
import DocumentUpdaterHandler from '../../../../app/src/Features/DocumentUpdater/DocumentUpdaterHandler.mjs'
import HistoryManager from '../../../../app/src/Features/History/HistoryManager.mjs'
import ProjectEntityHandler from '../../../../app/src/Features/Project/ProjectEntityHandler.mjs'
import UserGetter from '../../../../app/src/Features/User/UserGetter.mjs'

import { extractChange, versionAt } from './CommentChangeDiff.mjs'

async function commentChange(req, res) {
  const projectId = req.params.Project_id
  const threadId = req.params.thread_id
  await DocumentUpdaterHandler.promises.flushProjectToMongo(projectId)
  await HistoryManager.promises.flushProject(projectId)

  const all = await DocstoreManager.promises.getAllRanges(projectId)
  let found = null
  for (const d of all || []) {
    const c = (d.ranges?.comments || []).find(x => String(x.op?.t ?? x.id) === threadId)
    if (c) found = { docId: String(d._id), comment: c }
  }
  if (!found) return res.status(404).json({ error: '이 코멘트가 붙은 글을 찾지 못했습니다' })

  const paths = await ProjectEntityHandler.promises.getAllDocPathsFromProjectById(projectId)
  const pathname = (paths[found.docId] || '').replace(/^\//, '')
  if (!pathname) return res.status(404).json({ error: '코멘트가 붙은 파일을 찾지 못했습니다' })

  const threads = await ChatApiHandler.promises.getThreads(projectId)
  const first = threads?.[threadId]?.messages?.[0]
  const since = first?.timestamp ? Number(first.timestamp) : null

  const base = `${Settings.apis.project_history.url}/project/${projectId}`
  const latest = (await fetchJson(`${base}/version`)).version
  // 코멘트를 쓴 시각의 판: 최신부터 거슬러 올라가며 찾는다
  let fromV = null
  let before = null
  for (let page = 0; page < 40 && fromV == null; page++) {
    const q = new URLSearchParams({ min_count: '100' })
    if (before != null) q.set('before', String(before))
    const { updates, nextBeforeTimestamp } = await fetchJson(`${base}/updates?${q}`)
    if (!updates?.length) break
    if (since == null) {
      fromV = updates[updates.length - 1].fromV
      break
    }
    const v = versionAt(updates, since)
    if (updates.some(u => u.meta.end_ts <= since) || !nextBeforeTimestamp) fromV = v
    before = nextBeforeTimestamp
  }
  const p = found.comment.op.p
  const len = (found.comment.op.c || '').length
  if (fromV == null || fromV >= latest) {
    return res.json({ path: pathname, since, changed: false, segments: [], users: [], lastChange: null })
  }
  const q = new URLSearchParams({ pathname, from: String(fromV), to: String(latest) })
  let diff
  try {
    diff = (await fetchJson(`${base}/diff?${q}`)).diff
  } catch {
    return res.status(422).json({ error: '이 파일의 변경 기록을 읽지 못했습니다 (그사이 파일 이름이 바뀌었을 수 있습니다)' })
  }
  const out = extractChange(diff, p, p + len)
  const names = {}
  for (const id of out.users) {
    try {
      const u = await UserGetter.promises.getUser(id, { first_name: 1, last_name: 1, email: 1 })
      if (u) names[id] = [u.first_name, u.last_name].filter(Boolean).join(' ') || u.email
    } catch {}
  }
  res.json({ path: pathname, since, ...out, users: out.users.map(id => names[id] || id) })
}

export default { commentChange: expressify(commentChange) }
