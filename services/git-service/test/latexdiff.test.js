import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { startServer, PID, AUTHOR, files } from './helpers.js'

// Fake toolchain: TeX is not installed locally.
const MD2TEX = `#!/bin/sh
# md2tex.sh INPUT.md OUTPUT.tex
case "$(cat "$1")" in *BROKEN*) echo "pandoc: parse error in $1" >&2; exit 3;; esac
{ echo '\\documentclass{article}\\begin{document}'; cat "$1"; echo '\\end{document}'; } > "$2"
`
const LATEXDIFF = `#!/bin/sh
# latexdiff --flatten OLD NEW
[ "$1" = "--flatten" ] || { echo "expected --flatten" >&2; exit 2; }
echo "% latexdiff old=$2"
cat "$3" | sed 's/^/DIFF:/'
`
const LATEXMK = `#!/bin/sh
# latexmk -pdf -interaction=batchmode -f diff.tex
[ -f figs/a.txt ] || { echo "figure missing" > diff.log; exit 12; }
if grep -q FAILTEX diff.tex; then printf '%s\\n' "! Undefined control sequence." "l.3 \\\\foo" > diff.log; exit 12; fi
printf '%%PDF-1.4 fake\\n' > diff.pdf
cp diff.tex diff.pdf.src
`

let s, bin
const P = `/projects/${PID}`
let c1, c2

before(async () => {
  bin = await fs.mkdtemp(path.join(os.tmpdir(), 'git-service-fakebin-'))
  for (const [name, body] of Object.entries({ 'md2tex.sh': MD2TEX, latexdiff: LATEXDIFF, latexmk: LATEXMK })) {
    await fs.writeFile(path.join(bin, name), body, { mode: 0o755 })
  }
  s = await startServer({
    md2tex: path.join(bin, 'md2tex.sh'),
    latexdiff: path.join(bin, 'latexdiff'),
    latexmk: path.join(bin, 'latexmk'),
    diffTimeoutMs: 20000,
  })
  const base = { 'figs/a.txt': 'figure' }
  c1 = (await s.request('POST', `${P}/commit`, { message: 'v1', author: AUTHOR, files: files({ ...base, 'main.md': 'old text\n' }) })).json.commit
  c2 = (await s.request('POST', `${P}/commit`, { message: 'v2', author: AUTHOR, files: files({ ...base, 'main.md': 'new text\n' }) })).json.commit
})
after(async () => {
  await s.close()
  await fs.rm(bin, { recursive: true, force: true })
})

test('latexdiff returns a PDF', async () => {
  const r = await s.request('POST', `${P}/latexdiff`, { from: c1, to: c2, mainFile: 'main.md' })
  assert.equal(r.status, 200, r.buf.toString())
  assert.equal(r.contentType, 'application/pdf')
  assert.ok(r.buf.toString().startsWith('%PDF-1.4'))
})

test('latexdiff ?format=tex returns diff.tex', async () => {
  const r = await s.request('POST', `${P}/latexdiff?format=tex`, { from: c1, to: c2, mainFile: 'main.md' })
  assert.equal(r.status, 200)
  assert.match(r.contentType, /^text\/plain/)
  const tex = r.buf.toString()
  assert.match(tex, /^% latexdiff old=.*\/old\/main\.tex$/m)
  assert.match(tex, /^DIFF:new text$/m)
  assert.match(tex, /^DIFF:\\documentclass/m)
})

test('latexmk failure -> 422 with log tail', async () => {
  const c3 = (await s.request('POST', `${P}/commit`, { message: 'v3', author: AUTHOR, files: files({ 'figs/a.txt': 'f', 'main.md': 'FAILTEX\n' }) })).json.commit
  const r = await s.request('POST', `${P}/latexdiff`, { from: c2, to: c3, mainFile: 'main.md' })
  assert.equal(r.status, 422)
  assert.ok(r.json.error)
  assert.match(r.json.log, /Undefined control sequence/)
})

test('md2tex failure -> 422 with stderr', async () => {
  const c4 = (await s.request('POST', `${P}/commit`, { message: 'v4', author: AUTHOR, files: files({ 'figs/a.txt': 'f', 'main.md': 'BROKEN\n' }) })).json.commit
  const r = await s.request('POST', `${P}/latexdiff`, { from: c1, to: c4, mainFile: 'main.md' })
  assert.equal(r.status, 422)
  assert.match(r.json.error, /md2tex/)
  assert.match(r.json.log, /pandoc: parse error/)
})

test('latexdiff input validation', async () => {
  assert.equal((await s.request('POST', `${P}/latexdiff`, { from: c1, to: c2, mainFile: '../x.md' })).status, 400)
  assert.equal((await s.request('POST', `${P}/latexdiff`, { from: c1, to: c2, mainFile: 'main.txt' })).status, 400)
  assert.equal((await s.request('POST', `${P}/latexdiff`, { from: 'nope', to: c2, mainFile: 'main.md' })).status, 404)
  assert.equal((await s.request('POST', `${P}/latexdiff`, { from: c1, to: c2, mainFile: 'missing.md' })).status, 422)
})

test('temp dirs are cleaned up', async () => {
  const left = (await fs.readdir(os.tmpdir())).filter(n => n.startsWith('git-service-latexdiff-'))
  assert.deepEqual(left, [])
})
