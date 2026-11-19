import { vi, expect, describe, beforeEach, afterEach, it } from 'vitest'
import Path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'

const MODULE_PATH = Path.join(
  import.meta.dirname,
  '../../../app/js/MarkdownManager'
)

describe('MarkdownManager', () => {
  beforeEach(async ctx => {
    ctx.tmpDir = fs.mkdtempSync(Path.join(os.tmpdir(), 'markdown-test-'))
    ctx.compileDir = Path.join(ctx.tmpDir, 'compile')
    fs.mkdirSync(ctx.compileDir)
    ctx.script = Path.join(ctx.tmpDir, 'md2tex.sh')
    ctx.settings = { markdown: { md2texPath: ctx.script, timeoutMs: 5000 } }
    vi.doMock('@overleaf/settings', () => ({ default: ctx.settings }))
    ctx.MarkdownManager = (await import(MODULE_PATH)).default
  })

  afterEach(ctx => {
    vi.doUnmock('@overleaf/settings')
    fs.rmSync(ctx.tmpDir, { recursive: true })
  })

  function writeScript(ctx, body) {
    fs.writeFileSync(ctx.script, `#!/bin/sh\n${body}\n`, { mode: 0o755 })
  }

  it('detects markdown root documents', ctx => {
    expect(ctx.MarkdownManager.isMarkdown('main.md')).to.equal(true)
    expect(ctx.MarkdownManager.isMarkdown('paper/Main.MD')).to.equal(true)
    expect(ctx.MarkdownManager.isMarkdown('main.tex')).to.equal(false)
    expect(ctx.MarkdownManager.texPathFor('paper/main.md')).to.equal(
      'paper/main.tex'
    )
  })

  it('leaves LaTeX root documents untouched', async ctx => {
    const result = await ctx.MarkdownManager.convertIfMarkdown(
      ctx.compileDir,
      'main.tex',
      []
    )
    expect(result).to.deep.equal({
      mainFile: 'main.tex',
      converted: false,
      ok: true,
    })
  })

  it('runs the converter and returns the generated .tex path', async ctx => {
    writeScript(ctx, 'printf "converted from %s" "$(basename "$1")" > "$2"')
    fs.writeFileSync(Path.join(ctx.compileDir, 'main.md'), '# Hello')
    const result = await ctx.MarkdownManager.convertIfMarkdown(
      ctx.compileDir,
      'main.md',
      [{ path: 'main.md' }]
    )
    expect(result).to.deep.equal({
      mainFile: 'main.tex',
      converted: true,
      ok: true,
    })
    expect(
      fs.readFileSync(Path.join(ctx.compileDir, 'main.tex'), 'utf8')
    ).to.equal('converted from main.md')
  })

  it('writes a LaTeX error document when conversion fails', async ctx => {
    writeScript(
      ctx,
      'echo "md2tex: 지원하지 않는 저널 양식입니다: {nature}" >&2; exit 1'
    )
    fs.writeFileSync(Path.join(ctx.compileDir, 'main.md'), '# Hello')
    const result = await ctx.MarkdownManager.convertIfMarkdown(
      ctx.compileDir,
      'main.md',
      [{ path: 'main.md' }]
    )
    expect(result.ok).to.equal(false)
    const tex = fs.readFileSync(Path.join(ctx.compileDir, 'main.tex'), 'utf8')
    expect(tex).to.contain('\\PackageError{markdown}')
    expect(tex).to.contain('지원하지 않는 저널 양식입니다')
    // braces from the message must not unbalance the generated document
    expect(tex).not.to.contain('{nature}')
  })

  it('refuses to overwrite an existing .tex resource', async ctx => {
    writeScript(ctx, 'echo should-not-run > "$2"')
    fs.writeFileSync(Path.join(ctx.compileDir, 'main.md'), '# Hello')
    const result = await ctx.MarkdownManager.convertIfMarkdown(
      ctx.compileDir,
      'main.md',
      [{ path: 'main.md' }, { path: 'main.tex' }]
    )
    expect(result.ok).to.equal(false)
    const tex = fs.readFileSync(Path.join(ctx.compileDir, 'main.tex'), 'utf8')
    expect(tex).to.contain('\\PackageError{markdown}')
  })

  it('sanitizes TeX special characters', ctx => {
    expect(ctx.MarkdownManager.sanitizeForTeX('a{b}\\c%d\n\ne')).to.equal(
      'a b  c d | e'
    )
  })
})
