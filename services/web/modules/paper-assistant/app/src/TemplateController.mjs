// 프로젝트 목록 왼쪽 "템플릿": 연구실 양식으로 새 프로젝트 만들기
//  - 템플릿은 modules/paper-assistant/templates/<id>/ 폴더 하나 (template.json + 원고 파일들)
//  - GET  /paper/templates            → 목록 [{ id, title, description, defaultName }]
//  - POST /paper/templates/:id/new    { name } → 새 프로젝트 { project_id }
import fs from 'node:fs/promises'
import path from 'node:path'
import { expressify } from '@overleaf/promise-utils'
import SessionManager from '../../../../app/src/Features/Authentication/SessionManager.mjs'
import ProjectCreationHandler from '../../../../app/src/Features/Project/ProjectCreationHandler.mjs'
import ProjectDetailsHandler from '../../../../app/src/Features/Project/ProjectDetailsHandler.mjs'
import ProjectEntityUpdateHandler from '../../../../app/src/Features/Project/ProjectEntityUpdateHandler.mjs'
import ProjectOptionsHandler from '../../../../app/src/Features/Project/ProjectOptionsHandler.mjs'
import EditorController from '../../../../app/src/Features/Editor/EditorController.mjs'

const ROOT = path.join(import.meta.dirname, '../../templates')
const SOURCE = 'paper-template'
const TEXT = /\.(tex|bib|cls|bst|sty|md|txt|bbx|cbx|def|cfg|clo)$/i
const ID = /^[a-z0-9][a-z0-9-]*$/

export async function listTemplates() {
  let names = []
  try {
    names = await fs.readdir(ROOT)
  } catch {
    return []
  }
  const out = []
  for (const id of names.sort()) {
    if (!ID.test(id)) continue
    try {
      const meta = JSON.parse(await fs.readFile(path.join(ROOT, id, 'template.json'), 'utf8'))
      out.push({ id, title: meta.title || id, description: meta.description || '', defaultName: meta.defaultName || meta.title || id, root: meta.root || 'main.tex', compiler: meta.compiler || 'pdflatex' })
    } catch {}
  }
  return out
}

/** 템플릿 폴더의 파일들 (template.json 은 빼고), 경로는 / 로 시작 */
export async function templateFiles(id) {
  const base = path.join(ROOT, id)
  const out = []
  const walk = async dir => {
    for (const e of await fs.readdir(dir, { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue
      const abs = path.join(dir, e.name)
      if (e.isDirectory()) await walk(abs)
      else if (!(dir === base && e.name === 'template.json')) out.push({ abs, rel: '/' + path.relative(base, abs).split(path.sep).join('/') })
    }
  }
  await walk(base)
  return out.sort((a, b) => a.rel.localeCompare(b.rel))
}

async function list(req, res) {
  res.json({ templates: (await listTemplates()).map(({ id, title, description, defaultName }) => ({ id, title, description, defaultName })) })
}

async function create(req, res) {
  const userId = SessionManager.getLoggedInUserId(req.session)
  const tpl = (await listTemplates()).find(t => t.id === req.params.id)
  if (!tpl) return res.status(404).json({ error: '템플릿을 찾지 못했습니다' })
  const wanted = String(req.body?.name || tpl.defaultName).trim().slice(0, 150) || tpl.defaultName
  const name = await ProjectDetailsHandler.promises.generateUniqueName(userId, wanted)
  const project = await ProjectCreationHandler.promises.createBlankProject(userId, name)
  const projectId = project._id.toString()
  let rootDocId = null
  for (const f of await templateFiles(tpl.id)) {
    if (TEXT.test(f.rel)) {
      const lines = (await fs.readFile(f.abs, 'utf8')).replace(/\r\n/g, '\n').split('\n')
      const { doc } = await EditorController.promises.upsertDocWithPath(projectId, f.rel, lines, SOURCE, userId)
      if (f.rel === `/${tpl.root}`) rootDocId = doc._id
    } else {
      await EditorController.promises.upsertFileWithPath(projectId, f.rel, f.abs, null, SOURCE, userId)
    }
  }
  if (rootDocId) await ProjectEntityUpdateHandler.promises.setRootDoc(projectId, rootDocId)
  await ProjectOptionsHandler.promises.setCompiler(projectId, tpl.compiler)
  res.json({ project_id: projectId, name })
}

export default { list: expressify(list), create: expressify(create) }
