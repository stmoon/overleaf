import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { startServer, PID, PID2, AUTHOR, files, b64, unb64 } from './helpers.js'

let s
before(async () => { s = await startServer() })
after(async () => { await s.close() })

const P = `/projects/${PID}`
const git = (...args) => execFileSync('git', ['-c', 'core.quotepath=false', ...args], { cwd: path.join(s.reposDir, PID), env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } }).toString()

const v1 = { 'main.md': '---\ntitle: Test\n---\n\n# Intro\n\nHello.\n', '그림/도표.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]), 'refs.bib': '@article{a}\n' }

test('health has no auth requirement and works', async () => {
  const r = await s.request('GET', '/health')
  assert.equal(r.status, 200)
  assert.deepEqual(r.json, { ok: true })
})

test('log/branches on missing repo are empty; snapshot is 404', async () => {
  assert.deepEqual((await s.request('GET', `${P}/log`)).json, { commits: [] })
  assert.deepEqual((await s.request('GET', `${P}/branches`)).json, { current: null, branches: [] })
  assert.equal((await s.request('GET', `${P}/snapshot`)).status, 404)
})

test('preview without repo: everything A, repo not created', async () => {
  const r = await s.request('POST', `${P}/preview`, { files: files(v1) })
  assert.equal(r.status, 200)
  assert.deepEqual(r.json.changed.map(c => c.status), ['A', 'A', 'A'])
  const png = r.json.files.find(f => f.path === '그림/도표.png')
  assert.equal(png.binary, true)
  const md = r.json.files.find(f => f.path === 'main.md')
  assert.equal(md.status, 'A')
  assert.ok(md.hunks[0].lines.every(l => l.type === 'add'))
  await assert.rejects(fs.access(path.join(s.reposDir, PID)))
})

test('bad project id / path validation -> 400', async () => {
  assert.equal((await s.request('GET', '/projects/notanid/log')).status, 400)
  for (const bad of ['../x', '/abs', '.git/config', 'a/.git/x', 'a/../../b']) {
    const r = await s.request('POST', `${P}/commit`, { message: 'm', author: AUTHOR, files: [{ path: bad, content: '' }] })
    assert.equal(r.status, 400, bad)
    assert.ok(r.json.error)
  }
  assert.equal((await s.request('POST', `${P}/commit`, { author: AUTHOR, files: [] })).status, 400)
  assert.equal((await s.request('POST', `${P}/commit`, { message: 'x', files: [] })).status, 400)
  assert.equal((await s.request('GET', `${P}/nope`)).status, 404)
})

let c1, c2
test('first commit initializes repo on main', async () => {
  const r = await s.request('POST', `${P}/commit`, { message: 'Initial draft', author: AUTHOR, files: files(v1) })
  assert.equal(r.status, 200, JSON.stringify(r.json))
  c1 = r.json.commit
  assert.match(c1, /^[0-9a-f]{40}$/)
  assert.equal(r.json.branch, 'main')
  assert.deepEqual(r.json.changed, [
    { path: 'main.md', status: 'A' },
    { path: 'refs.bib', status: 'A' },
    { path: '그림/도표.png', status: 'A' },
  ])
  assert.equal(r.json.stats.insertions, 8)
  assert.equal(r.json.stats.deletions, 0)
  // working tree synced, committer == author
  assert.equal(await fs.readFile(path.join(s.reposDir, PID, 'main.md'), 'utf8'), v1['main.md'])
  assert.equal(git('log', '-1', '--format=%an <%ae>|%cn <%ce>').trim(), 'Kim Tester <kim@example.com>|Kim Tester <kim@example.com>')
})

test('identical snapshot -> noChanges', async () => {
  const r = await s.request('POST', `${P}/commit`, { message: 'again', author: AUTHOR, files: files(v1) })
  assert.equal(r.status, 200)
  assert.equal(r.json.noChanges, true)
  assert.equal(git('rev-list', '--count', 'HEAD').trim(), '1')
})

test('modify + delete (file absent from snapshot is deleted)', async () => {
  const v2 = { 'main.md': v1['main.md'].replace('Hello.', 'Hello, world.') + '\n새 문단.\n', '그림/도표.png': v1['그림/도표.png'] }
  const r = await s.request('POST', `${P}/commit`, { message: 'Edit intro\n\nlonger body', author: AUTHOR, files: files(v2) })
  assert.equal(r.status, 200)
  c2 = r.json.commit
  assert.deepEqual(r.json.changed, [{ path: 'main.md', status: 'M' }, { path: 'refs.bib', status: 'D' }])
  assert.deepEqual(r.json.stats, { insertions: 3, deletions: 2 })
  await assert.rejects(fs.access(path.join(s.reposDir, PID, 'refs.bib')))
})

test('preview does not mutate branch, index or working tree', async () => {
  const headBefore = git('rev-parse', 'HEAD')
  const statusBefore = git('status', '--porcelain')
  const wtBefore = await fs.readFile(path.join(s.reposDir, PID, 'main.md'), 'utf8')
  const r = await s.request('POST', `${P}/preview`, { files: files({ 'main.md': 'totally new\n', 'new.tex': '\\x\n' }) })
  assert.equal(r.status, 200)
  assert.deepEqual(r.json.changed, [
    { path: 'main.md', status: 'M' },
    { path: 'new.tex', status: 'A' },
    { path: '그림/도표.png', status: 'D' },
  ])
  const md = r.json.files.find(f => f.path === 'main.md')
  assert.ok(md.hunks[0].lines.some(l => l.type === 'del' && l.text === '# Intro'))
  assert.ok(md.hunks[0].lines.some(l => l.type === 'add' && l.text === 'totally new' && l.newNo === 1))
  assert.equal(git('rev-parse', 'HEAD'), headBefore)
  assert.equal(git('status', '--porcelain'), statusBefore)
  assert.equal(statusBefore, '')
  assert.equal(await fs.readFile(path.join(s.reposDir, PID, 'main.md'), 'utf8'), wtBefore)
})

test('log', async () => {
  const r = await s.request('GET', `${P}/log`)
  assert.equal(r.status, 200)
  const [a, b] = r.json.commits
  assert.equal(r.json.commits.length, 2)
  assert.equal(a.hash, c2)
  assert.equal(a.shortHash, c2.slice(0, a.shortHash.length))
  assert.equal(a.message, 'Edit intro\n\nlonger body')
  assert.deepEqual(a.author, AUTHOR)
  assert.ok(!Number.isNaN(Date.parse(a.date)))
  assert.deepEqual(a.parents, [c1])
  assert.deepEqual(b.parents, [])
  assert.equal((await s.request('GET', `${P}/log?limit=1`)).json.commits.length, 1)
  const byPath = await s.request('GET', `${P}/log?path=${encodeURIComponent('refs.bib')}`)
  assert.equal(byPath.json.commits.length, 2)
  const png = await s.request('GET', `${P}/log?path=${encodeURIComponent('그림/도표.png')}`)
  assert.deepEqual(png.json.commits.map(c => c.hash), [c1])
  assert.equal((await s.request('GET', `${P}/log?branch=nope`)).status, 404)
})

test('diff: default to HEAD~1..HEAD, root commit, path filter', async () => {
  const d = await s.request('GET', `${P}/diff`)
  assert.equal(d.status, 200)
  assert.equal(d.json.from, c1)
  assert.equal(d.json.to, c2)
  assert.deepEqual(d.json.changed, [{ path: 'main.md', status: 'M' }, { path: 'refs.bib', status: 'D' }])
  const md = d.json.files.find(f => f.path === 'main.md')
  assert.ok(md.hunks[0].lines.some(l => l.type === 'add' && l.text === '새 문단.'))
  const del = d.json.files.find(f => f.path === 'refs.bib')
  assert.equal(del.status, 'D')

  const root = await s.request('GET', `${P}/diff?to=${c1}`)
  assert.equal(root.status, 200)
  assert.equal(root.json.from, null)
  assert.equal(root.json.changed.length, 3)
  assert.equal(root.json.files.find(f => f.path === '그림/도표.png').binary, true)

  const filtered = await s.request('GET', `${P}/diff?from=${c1}&to=${c2}&path=refs.bib`)
  assert.deepEqual(filtered.json.changed, [{ path: 'refs.bib', status: 'D' }])
  assert.equal((await s.request('GET', `${P}/diff?from=deadbeef`)).status, 404)
  assert.equal((await s.request('GET', `${P}/diff?from=--output=/tmp/x`)).status, 400)
})

test('snapshot', async () => {
  const r = await s.request('GET', `${P}/snapshot?ref=${c1}`)
  assert.equal(r.status, 200)
  assert.equal(r.json.commit, c1)
  const byPath = Object.fromEntries(r.json.files.map(f => [f.path, f.content]))
  assert.deepEqual(Object.keys(byPath).sort(), ['main.md', 'refs.bib', '그림/도표.png'])
  assert.equal(unb64(byPath['main.md']), v1['main.md'])
  assert.deepEqual(Buffer.from(byPath['그림/도표.png'], 'base64'), v1['그림/도표.png'])
  const head = await s.request('GET', `${P}/snapshot`)
  assert.equal(head.json.commit, c2)
})

test('file: one text file at a commit', async () => {
  const r = await s.request('GET', `${P}/file?ref=${c1}&path=main.md`)
  assert.equal(r.status, 200)
  assert.equal(r.json.commit, c1)
  assert.equal(r.json.content, v1['main.md'])
  const none = await s.request('GET', `${P}/file?ref=${c1}&path=nope.tex`)
  assert.equal(none.status, 200)
  assert.equal(none.json.content, null)
  assert.equal((await s.request('GET', `${P}/file?ref=${c1}&path=../x`)).status, 400)
})

test('branches: create, list, commit to branch, checkout returns snapshot, delete', async () => {
  assert.equal((await s.request('POST', `${P}/branches`, { name: 'bad..name' })).status, 400)
  assert.equal((await s.request('POST', `${P}/branches`, { name: '-x' })).status, 400)
  const cr = await s.request('POST', `${P}/branches`, { name: 'revision/1', from: c1 })
  assert.equal(cr.status, 201)
  assert.deepEqual(cr.json, { name: 'revision/1', commit: c1 })
  assert.equal((await s.request('POST', `${P}/branches`, { name: 'revision/1' })).status, 409)

  let list = await s.request('GET', `${P}/branches`)
  assert.equal(list.json.current, 'main')
  assert.deepEqual(list.json.branches.map(b => [b.name, b.commit]), [['main', c2], ['revision/1', c1]])

  // commit to a non-current branch does not touch main / working tree
  const r = await s.request('POST', `${P}/commit`, { branch: 'revision/1', message: 'rev', author: AUTHOR, files: files({ 'main.md': 'rev\n' }) })
  assert.equal(r.status, 200)
  assert.equal(r.json.branch, 'revision/1')
  assert.equal(git('rev-parse', 'main').trim(), c2)
  assert.equal(git('status', '--porcelain'), '')

  // commit to a missing branch creates it from current HEAD
  const nb = await s.request('POST', `${P}/commit`, { branch: 'feature', message: 'f', author: AUTHOR, files: files({ 'main.md': 'feature\n' }) })
  assert.equal(nb.status, 200)
  assert.deepEqual(git('rev-list', '--parents', '-n1', 'feature').trim().split(' ').slice(1), [c2])

  const co = await s.request('POST', `${P}/checkout`, { branch: 'revision/1' })
  assert.equal(co.status, 200)
  assert.equal(co.json.branch, 'revision/1')
  assert.equal(co.json.commit, r.json.commit)
  assert.deepEqual(co.json.files.map(f => [f.path, unb64(f.content)]), [['main.md', 'rev\n']])
  assert.equal(await fs.readFile(path.join(s.reposDir, PID, 'main.md'), 'utf8'), 'rev\n')
  await assert.rejects(fs.access(path.join(s.reposDir, PID, '그림')))

  list = await s.request('GET', `${P}/branches`)
  assert.equal(list.json.current, 'revision/1')

  // default commit branch is now the current one
  const onCur = await s.request('POST', `${P}/commit`, { message: 'rev2', author: AUTHOR, files: files({ 'main.md': 'rev2\n' }) })
  assert.equal(onCur.json.branch, 'revision/1')

  assert.equal((await s.request('DELETE', `${P}/branches/${encodeURIComponent('revision/1')}`)).status, 409)
  assert.equal((await s.request('POST', `${P}/checkout`, { branch: 'nope' })).status, 404)
  assert.equal((await s.request('POST', `${P}/checkout`, { branch: 'main' })).status, 200)
  const del = await s.request('DELETE', `${P}/branches/${encodeURIComponent('revision/1')}`)
  assert.equal(del.status, 200)
  assert.equal((await s.request('DELETE', `${P}/branches/${encodeURIComponent('revision/1')}`)).status, 404)
  list = await s.request('GET', `${P}/branches`)
  assert.deepEqual(list.json.branches.map(b => b.name), ['feature', 'main'])
})

test('concurrent commits on one project are serialized', async () => {
  const results = await Promise.all(
    Array.from({ length: 6 }, (_, i) =>
      s.request('POST', `/projects/${PID2}/commit`, { message: `c${i}`, author: AUTHOR, files: files({ 'main.md': `v${i}\n`, [`f${i}.md`]: 'x' }) })
    )
  )
  for (const r of results) assert.equal(r.status, 200, JSON.stringify(r.json))
  const log = await s.request('GET', `/projects/${PID2}/log`)
  assert.equal(log.json.commits.length, 6)
  // linear history
  for (let i = 0; i < 5; i++) assert.deepEqual(log.json.commits[i].parents, [log.json.commits[i + 1].hash])
})

test('invalid JSON -> 400', async () => {
  const res = await fetch(`http://127.0.0.1:${s.server.address().port}${P}/commit`, { method: 'POST', body: '{nope' })
  assert.equal(res.status, 400)
  assert.ok((await res.json()).error)
})

test('real git diff with Korean / spaces / quotes in paths', async () => {
  const P3 = '/projects/cccccccccccccccccccccccc'
  const names = ['논문 초안.md', 'a b/c b/d.md', 'q"uote.md']
  await s.request('POST', `${P3}/commit`, { message: 'a', author: AUTHOR, files: files(Object.fromEntries(names.map(n => [n, 'one\n']))) })
  const r = await s.request('POST', `${P3}/commit`, { message: 'b', author: AUTHOR, files: files(Object.fromEntries(names.map(n => [n, 'two\n']))) })
  assert.deepEqual(r.json.changed.map(c => c.path).sort(), [...names].sort())
  const d = await s.request('GET', `${P3}/diff`)
  assert.deepEqual(d.json.files.map(f => f.path).sort(), [...names].sort())
  for (const f of d.json.files) {
    assert.deepEqual(f.hunks[0].lines.map(l => l.type + l.text), ['delone', 'addtwo'])
  }
})
