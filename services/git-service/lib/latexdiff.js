// Build a latexdiff PDF (or .tex) between two refs of a project.
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { run, CommandError } from './git.js'
import { HttpError, validateFilePath, validateRefLike } from './paths.js'

const LOG_TAIL_BYTES = 4096

function tail(text, n = LOG_TAIL_BYTES) {
  if (!text) return ''
  const buf = Buffer.isBuffer(text) ? text : Buffer.from(String(text), 'utf8')
  return buf.subarray(Math.max(0, buf.length - n)).toString('utf8')
}

function stepError(step, err) {
  if (err instanceof HttpError) return err
  let log
  if (err instanceof CommandError) {
    log = tail(Buffer.concat([err.stdout || Buffer.alloc(0), err.stderr || Buffer.alloc(0)]))
    if (!log) log = err.message
  } else if (err?.code === 'ENOENT') {
    log = `${step}: executable not found`
  } else {
    log = String(err?.message || err)
  }
  return new HttpError(422, `${step} failed${err?.timedOut ? ' (timeout)' : ''}`, { log })
}

/**
 * @param {import('./repo.js').Repos} repos
 * @param {object} config  { md2tex, latexmk, latexdiff, diffTimeoutMs }
 * @param {string} id      project id
 * @param {object} opts    { from, to, mainFile, format: 'pdf'|'tex' }
 * @returns {Promise<{contentType: string, data: Buffer}>}
 */
export async function buildLatexdiff(repos, config, id, { from, to, mainFile, format = 'pdf' }) {
  validateRefLike(from, 'from')
  validateRefLike(to, 'to')
  validateFilePath(mainFile)
  if (!/\.(md|tex)$/i.test(mainFile)) {
    throw new HttpError(400, 'mainFile must end with .md or .tex')
  }
  const deadline = Date.now() + config.diffTimeoutMs
  const remaining = () => {
    const ms = deadline - Date.now()
    if (ms <= 0) throw new HttpError(422, 'latexdiff timed out', { log: '' })
    return ms
  }

  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'git-service-latexdiff-'))
  try {
    const oldDir = path.join(work, 'old')
    const newDir = path.join(work, 'new')
    await fs.mkdir(oldDir)
    await fs.mkdir(newDir)
    await repos.exportRef(id, from, oldDir)
    await repos.exportRef(id, to, newDir)

    const isMd = /\.md$/i.test(mainFile)
    const texRel = isMd ? mainFile.replace(/\.md$/i, '.tex') : mainFile
    for (const dir of [oldDir, newDir]) {
      const src = path.join(dir, mainFile)
      try {
        await fs.access(src)
      } catch {
        throw new HttpError(422, `${mainFile} not found in ${dir === oldDir ? 'from' : 'to'} revision`, { log: '' })
      }
      if (isMd) {
        try {
          await run(config.md2tex, [src, path.join(dir, texRel)], {
            cwd: dir,
            timeout: remaining(),
          })
        } catch (err) {
          throw stepError(`md2tex (${dir === oldDir ? 'from' : 'to'})`, err)
        }
      }
    }

    // diff.tex goes next to the NEW main file so relative figures/bib resolve.
    const mainDir = path.join(newDir, path.dirname(texRel))
    let diffTex
    try {
      const { stdout } = await run(
        config.latexdiff,
        ['--flatten', path.join(oldDir, texRel), path.join(newDir, texRel)],
        { cwd: mainDir, timeout: remaining() }
      )
      diffTex = stdout
    } catch (err) {
      throw stepError('latexdiff', err)
    }
    await fs.writeFile(path.join(mainDir, 'diff.tex'), diffTex)
    if (format === 'tex') {
      return { contentType: 'text/plain; charset=utf-8', data: diffTex }
    }

    let latexmkErr = null
    try {
      await run(config.latexmk, ['-pdf', '-interaction=batchmode', '-f', 'diff.tex'], {
        cwd: mainDir,
        timeout: remaining(),
      })
    } catch (err) {
      if (err instanceof HttpError) throw err
      latexmkErr = err
    }
    const pdfPath = path.join(mainDir, 'diff.pdf')
    let pdf = null
    try {
      pdf = await fs.readFile(pdfPath)
    } catch {}
    // With -f latexmk may exit non-zero yet still produce a usable PDF.
    if (pdf && pdf.length > 0 && !latexmkErr?.timedOut) {
      return { contentType: 'application/pdf', data: pdf }
    }
    let log = ''
    try {
      log = tail(await fs.readFile(path.join(mainDir, 'diff.log')))
    } catch {}
    if (!log && latexmkErr) {
      log = stepError('latexmk', latexmkErr).extra.log
    }
    throw new HttpError(422, latexmkErr?.timedOut ? 'latexmk timed out' : 'latexmk failed to produce a PDF', { log })
  } finally {
    await fs.rm(work, { recursive: true, force: true })
  }
}
