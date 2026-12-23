import { describe, it, expect, vi } from 'vitest'

for (const m of [
  'Authentication/SessionManager.mjs',
  'Project/ProjectCreationHandler.mjs',
  'Project/ProjectDetailsHandler.mjs',
  'Project/ProjectEntityUpdateHandler.mjs',
  'Project/ProjectOptionsHandler.mjs',
  'Editor/EditorController.mjs',
]) {
  vi.doMock(`../../../../../app/src/Features/${m}`, () => ({ default: {} }))
}
const { listTemplates, templateFiles } = await import('../../../app/src/TemplateController.mjs')

describe('프로젝트 목록 템플릿', () => {
  it('IEEE Access 템플릿이 목록에 있다', async () => {
    const list = await listTemplates()
    const t = list.find(x => x.id === 'ieee-access')
    expect(t).toBeTruthy()
    expect(t.root).toBe('main.tex')
    expect(t.compiler).toBe('pdflatex')
  })
  it('원고·양식 파일을 모두 담고 template.json 은 뺀다', async () => {
    const rel = (await templateFiles('ieee-access')).map(f => f.rel)
    for (const p of ['/main.tex', '/ieeeaccess.cls', '/IEEEtran.cls', '/IEEEtran.bst', '/spotcolor.sty', '/bullet.png', '/logo.png', '/notaglinelogo.png', '/references.bib', '/sections/01_introduction.tex', '/figures/author.png']) {
      expect(rel).toContain(p)
    }
    expect(rel).not.toContain('/template.json')
  })
})
