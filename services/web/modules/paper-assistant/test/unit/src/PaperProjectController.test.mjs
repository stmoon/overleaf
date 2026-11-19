import { describe, expect, it, vi, beforeEach } from 'vitest'
import * as path from 'node:path'
import fs from 'node:fs'

const modulePath = path.join(
  import.meta.dirname,
  '../../../app/src/PaperProjectController.mjs'
)
const APP = '../../../../../app/src/Features'

describe('PaperProjectController', function () {
  beforeEach(async function (ctx) {
    for (const mod of [
      'Authentication/SessionManager.mjs',
      'Project/ProjectCreationHandler.mjs',
      'Project/ProjectEntityUpdateHandler.mjs',
      'Project/ProjectDetailsHandler.mjs',
    ]) {
      vi.doMock(`${APP}/${mod}`, () => ({ default: { promises: {} } }))
    }
    ctx.Controller = await import(modulePath)
  })

  it('fills the starter with the journal and a YAML-safe title', function (ctx) {
    const template = fs.readFileSync(
      path.join(import.meta.dirname, '../../../app/starter/main.md'),
      'utf8'
    )
    const out = ctx.Controller.renderStarter(template, {
      journal: 'mdpi-drones',
      title: 'UAV: "fast" planning',
    })
    expect(out).to.contain('journal: mdpi-drones')
    expect(out).to.contain('title: "UAV: \\"fast\\" planning"')
    expect(out).not.to.contain('__')
  })

  it('uses an English placeholder title when the project name has Hangul', function (ctx) {
    const out = ctx.Controller.renderStarter('title: __TITLE__', {
      journal: 'ieee-access',
      title: '테스트 논문',
    })
    expect(out).to.equal('title: "Your Paper Title"')
  })

  it('offers the three journal templates that exist in paper/templates', function (ctx) {
    const templatesDir = path.join(
      import.meta.dirname,
      '../../../../../../../paper/templates'
    )
    for (const journal of ctx.Controller.JOURNALS) {
      expect(
        fs.existsSync(path.join(templatesDir, `${journal.id}.latex`)),
        journal.id
      ).to.equal(true)
    }
  })
})
