import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { startServer, PID, AUTHOR, files } from './helpers.js'

let s
const P = `/projects/${PID}`
before(async () => { s = await startServer({ allowFileRemotes: true, pushTimeoutMs: 20000 }) })
after(async () => { await s.close() })

test('remote requires an existing repo', async () => {
  assert.equal((await s.request('PUT', `${P}/remote`, { url: 'https://github.com/a/b.git' })).status, 404)
})

test('set remote masks credentials; rejects dangerous urls', async () => {
  await s.request('POST', `${P}/commit`, { message: 'm', author: AUTHOR, files: files({ 'main.md': 'x\n' }) })
  for (const url of ['ext::sh -c touch% /tmp/pwned', '-uhttps://x/y', '/etc', 'https://', 'fd::17']) {
    assert.equal((await s.request('PUT', `${P}/remote`, { url })).status, 400, url)
  }
  const put = await s.request('PUT', `${P}/remote`, { url: 'https://oauth2:ghp_SECRET@github.com/lab/paper.git' })
  assert.equal(put.status, 200)
  assert.equal(put.json.url, 'https://***@github.com/lab/paper.git')
  const get = await s.request('GET', `${P}/remote`)
  assert.equal(get.json.url, 'https://***@github.com/lab/paper.git')
  assert.ok(!JSON.stringify(get.json).includes('SECRET'))
})

test('push to a local bare remote', async () => {
  const bare = path.join(s.tmp, 'remote.git')
  execFileSync('git', ['init', '-q', '--bare', bare])
  assert.equal((await s.request('PUT', `${P}/remote`, { url: `file://${bare}` })).status, 200)
  const r = await s.request('POST', `${P}/push`, { branch: 'main' })
  assert.equal(r.status, 200, JSON.stringify(r.json))
  assert.equal(r.json.ok, true)
  const local = execFileSync('git', ['rev-parse', 'main'], { cwd: path.join(s.reposDir, PID) }).toString()
  const remote = execFileSync('git', ['rev-parse', 'main'], { cwd: bare }).toString()
  assert.equal(remote, local)
})

test('failed push output is masked', async () => {
  const missing = path.join(s.tmp, 'missing.git')
  await fs.rm(missing, { recursive: true, force: true })
  // credentials inside a URL that fails
  assert.equal((await s.request('PUT', `${P}/remote`, { url: 'https://user:TOPSECRET@127.0.0.1:1/x.git' })).status, 200)
  const r = await s.request('POST', `${P}/push`, { branch: 'main' })
  assert.equal(r.status, 502)
  assert.equal(r.json.ok, false)
  assert.ok(!JSON.stringify(r.json).includes('TOPSECRET'), JSON.stringify(r.json))
  assert.equal((await s.request('POST', `${P}/push`, { branch: 'nope' })).status, 404)
})
