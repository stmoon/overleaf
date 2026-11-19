import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as path from 'node:path'
import { Readable } from 'node:stream'
import sinon from 'sinon'

const modulePath = path.join(
  import.meta.dirname,
  '../../../app/src/ProjectSnapshot.mjs'
)
const APP = '../../../../../app/src/Features'

const b64 = s => Buffer.from(s).toString('base64')

describe('ProjectSnapshot', function () {
  beforeEach(async function (ctx) {
    ctx.docs = {
      '/main.md': { _id: 'doc-main', lines: ['# Title', 'body'] },
      '/old.md': { _id: 'doc-old', lines: ['remove me'] },
    }
    ctx.files = {
      '/figures/a.png': { _id: 'file-a', hash: null },
    }
    ctx.ProjectEntityHandler = {
      promises: {
        getAllDocs: sinon.stub().callsFake(async () => ctx.docs),
        getAllFiles: sinon.stub().callsFake(async () => ctx.files),
      },
    }
    ctx.ProjectGetter = {
      promises: {
        getProject: sinon.stub().resolves({ rootDoc_id: 'doc-main' }),
      },
    }
    ctx.DocumentUpdaterHandler = {
      promises: { flushProjectToMongo: sinon.stub().resolves() },
    }
    ctx.HistoryManager = {
      promises: { requestBlobWithProjectId: sinon.stub() },
    }
    ctx.EditorController = {
      promises: {
        upsertDocWithPath: sinon.stub().resolves({}),
        upsertFileWithPath: sinon.stub().resolves({}),
        deleteEntityWithPath: sinon.stub().resolves(),
      },
    }
    ctx.FileTypeManager = {
      promises: {
        getType: sinon
          .stub()
          .callsFake(async name => ({ binary: name.endsWith('.png') })),
      },
    }

    vi.doMock(`${APP}/Project/ProjectEntityHandler.mjs`, () => ({
      default: ctx.ProjectEntityHandler,
    }))
    vi.doMock(`${APP}/Project/ProjectGetter.mjs`, () => ({
      default: ctx.ProjectGetter,
    }))
    vi.doMock(`${APP}/DocumentUpdater/DocumentUpdaterHandler.mjs`, () => ({
      default: ctx.DocumentUpdaterHandler,
    }))
    vi.doMock(`${APP}/History/HistoryManager.mjs`, () => ({
      default: ctx.HistoryManager,
    }))
    vi.doMock(`${APP}/Editor/EditorController.mjs`, () => ({
      default: ctx.EditorController,
    }))
    vi.doMock(`${APP}/Uploads/FileTypeManager.mjs`, () => ({
      default: ctx.FileTypeManager,
    }))

    ctx.ProjectSnapshot = (await import(modulePath)).default
  })

  describe('gitBlobHash', function () {
    it('matches git hash-object', function (ctx) {
      // printf 'hello\n' | git hash-object --stdin
      expect(ctx.ProjectSnapshot.gitBlobHash(Buffer.from('hello\n'))).to.equal(
        'ce013625030ba8dba906f756967f9e9ca394464a'
      )
    })
  })

  describe('buildSnapshot', function () {
    it('collects docs and binary files after flushing', async function (ctx) {
      ctx.files['/figures/a.png'].hash = 'abc'
      ctx.HistoryManager.promises.requestBlobWithProjectId.resolves({
        stream: Readable.from([Buffer.from('PNG')]),
      })
      const result = await ctx.ProjectSnapshot.buildSnapshot('p1', {
        maxFileBytes: 1024,
      })
      expect(
        ctx.DocumentUpdaterHandler.promises.flushProjectToMongo.calledWith('p1')
      ).to.equal(true)
      expect(result.rootDocPath).to.equal('main.md')
      expect(result.files).to.deep.equal([
        { path: 'figures/a.png', content: b64('PNG') },
        { path: 'main.md', content: b64('# Title\nbody') },
        { path: 'old.md', content: b64('remove me') },
      ])
      expect(result.skipped).to.deep.equal([])
    })

    it('skips files over the size limit', async function (ctx) {
      ctx.files['/figures/a.png'].hash = 'abc'
      ctx.HistoryManager.promises.requestBlobWithProjectId.resolves({
        stream: Readable.from([Buffer.alloc(100)]),
      })
      const result = await ctx.ProjectSnapshot.buildSnapshot('p1', {
        maxFileBytes: 10,
      })
      expect(result.skipped).to.deep.equal([
        { path: 'figures/a.png', reason: 'too-large' },
      ])
      expect(result.files.map(f => f.path)).to.deep.equal(['main.md', 'old.md'])
    })
  })

  describe('applySnapshot', function () {
    it('updates changed docs, adds new entries and deletes missing ones', async function (ctx) {
      ctx.files['/figures/a.png'].hash =
        ctx.ProjectSnapshot.gitBlobHash(Buffer.from('PNG'))
      const result = await ctx.ProjectSnapshot.applySnapshot('p1', 'u1', [
        { path: 'main.md', content: b64('# Title\nchanged') },
        { path: 'figures/a.png', content: b64('PNG') },
        { path: 'figures/b.png', content: b64('NEW') },
        { path: 'sec/intro.md', content: b64('intro') },
      ])
      expect(result).to.deep.equal({
        updated: ['main.md'],
        added: ['figures/b.png', 'sec/intro.md'],
        deleted: ['old.md'],
      })
      const upsertDoc = ctx.EditorController.promises.upsertDocWithPath
      expect(upsertDoc.callCount).to.equal(2)
      expect(upsertDoc.firstCall.args).to.deep.equal([
        'p1',
        '/main.md',
        ['# Title', 'changed'],
        'paper-git',
        'u1',
      ])
      const upsertFile = ctx.EditorController.promises.upsertFileWithPath
      expect(upsertFile.callCount).to.equal(1)
      expect(upsertFile.firstCall.args[1]).to.equal('/figures/b.png')
      expect(
        ctx.EditorController.promises.deleteEntityWithPath.firstCall.args
      ).to.deep.equal(['p1', '/old.md', 'paper-git', 'u1'])
    })

    it('does nothing when the project already matches', async function (ctx) {
      ctx.files = {}
      ctx.docs = { '/main.md': { _id: 'd', lines: ['same'] } }
      const result = await ctx.ProjectSnapshot.applySnapshot('p1', 'u1', [
        { path: 'main.md', content: b64('same') },
      ])
      expect(result).to.deep.equal({ updated: [], added: [], deleted: [] })
      expect(ctx.EditorController.promises.upsertDocWithPath.called).to.equal(
        false
      )
    })
  })
})
