// 한글 PDF 자동 생성 선택 (프로젝트마다). 켜면 컴파일할 때 reading.md 의 번역으로 output-ko.pdf 도 만든다
// (CLSI KoreanPdfManager.js). 컴파일 시간이 두 배쯤 걸려 기본은 끔.
import { expressify } from '@overleaf/promise-utils'
import { db, ObjectId } from '../../../../app/src/infrastructure/mongodb.mjs'
import EditorRealTimeController from '../../../../app/src/Features/Editor/EditorRealTimeController.mjs'
import ProjectEntityHandler from '../../../../app/src/Features/Project/ProjectEntityHandler.mjs'
import { isKoreanManuscript } from './DocLanguage.mjs'

// 한글 원고인지. 못 읽으면 영문으로 본다(기능을 숨기지 않는다)
async function koreanManuscript(projectId) {
  try {
    return isKoreanManuscript(await ProjectEntityHandler.promises.getAllDocs(projectId))
  } catch {
    return false
  }
}

async function get(req, res) {
  const p = await db.projects.findOne(
    { _id: new ObjectId(req.params.Project_id) },
    { projection: { paperKoreanPdf: 1 } }
  )
  const korean = await koreanManuscript(req.params.Project_id)
  // 한글 원고는 한글로 바꿀 것이 없다: 켜져 있던 자동 생성도 끈다(컴파일 시간만 두 배로 든다)
  if (korean && p?.paperKoreanPdf) {
    await db.projects.updateOne(
      { _id: new ObjectId(req.params.Project_id) },
      { $set: { paperKoreanPdf: false } }
    )
  }
  res.json({ enabled: Boolean(p?.paperKoreanPdf) && !korean, korean })
}

async function set(req, res) {
  if (typeof req.body?.enabled !== 'boolean') {
    return res.status(400).json({ error: 'enabled 가 필요합니다' })
  }
  const enabled = req.body.enabled
  await db.projects.updateOne(
    { _id: new ObjectId(req.params.Project_id) },
    { $set: { paperKoreanPdf: enabled } }
  )
  EditorRealTimeController.emitToRoom(req.params.Project_id, 'paper-korean-pdf', enabled)
  res.json({ enabled })
}

export default { get: expressify(get), set: expressify(set) }
