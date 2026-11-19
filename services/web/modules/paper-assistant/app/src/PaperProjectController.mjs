// 저널 양식을 고른 마크다운 논문 프로젝트를 만든다 (main.md + refs.bib, main.md 를 루트 문서로).
import fs from 'node:fs/promises'
import Path from 'node:path'
import SessionManager from '../../../../app/src/Features/Authentication/SessionManager.mjs'
import ProjectCreationHandler from '../../../../app/src/Features/Project/ProjectCreationHandler.mjs'
import ProjectEntityUpdateHandler from '../../../../app/src/Features/Project/ProjectEntityUpdateHandler.mjs'
import ProjectDetailsHandler from '../../../../app/src/Features/Project/ProjectDetailsHandler.mjs'

export const JOURNALS = [
  { id: 'ieee-access', name: 'IEEE Access' },
  { id: 'ieee-sensors', name: 'IEEE Sensors Journal' },
  { id: 'mdpi-drones', name: 'MDPI Drones' },
]

const STARTER_DIR = Path.join(import.meta.dirname, '../starter')

export function renderStarter(template, { journal, title }) {
  // YAML 안에 들어가므로 따옴표로 감싸고 이스케이프한다
  const yamlTitle = JSON.stringify(title)
  return template
    .replaceAll('__JOURNAL__', journal)
    .replaceAll('__TITLE__', yamlTitle)
}

function newPaperPage(req, res) {
  const selected = JOURNALS.some(j => j.id === req.query.journal)
    ? req.query.journal
    : JOURNALS[0].id
  res.render(Path.join(import.meta.dirname, '../views/new-paper'), {
    title: '새 마크다운 논문',
    journals: JOURNALS,
    selectedJournal: selected,
  })
}

async function createPaper(req, res, next) {
  const userId = SessionManager.getLoggedInUserId(req.session)
  const journal = JOURNALS.some(j => j.id === req.body?.journal)
    ? req.body.journal
    : JOURNALS[0].id
  let name = (req.body?.name || '').trim() || 'Untitled Paper'
  try {
    name = await ProjectDetailsHandler.promises.generateUniqueName(userId, name)
    const project = await ProjectCreationHandler.promises.createBlankProject(
      userId,
      name
    )
    const rootFolderId = project.rootFolder[0]._id
    const mainTemplate = await fs.readFile(
      Path.join(STARTER_DIR, 'main.md'),
      'utf8'
    )
    const bib = await fs.readFile(Path.join(STARTER_DIR, 'refs.bib'), 'utf8')
    const { doc } = await ProjectEntityUpdateHandler.promises.addDoc(
      project._id,
      rootFolderId,
      'main.md',
      renderStarter(mainTemplate, { journal, title: name }).split('\n'),
      userId,
      'paper-new'
    )
    await ProjectEntityUpdateHandler.promises.addDoc(
      project._id,
      rootFolderId,
      'refs.bib',
      bib.split('\n'),
      userId,
      'paper-new'
    )
    await ProjectEntityUpdateHandler.promises.setRootDoc(project._id, doc._id)
    res.redirect(`/project/${project._id}`)
  } catch (err) {
    next(err)
  }
}

export default { newPaperPage, createPaper, JOURNALS }
