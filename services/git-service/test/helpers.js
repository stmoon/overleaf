import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createServer } from '../app.js'

export const PID = 'aaaaaaaaaaaaaaaaaaaaaaaa'
export const PID2 = 'bbbbbbbbbbbbbbbbbbbbbbbb'
export const AUTHOR = { name: 'Kim Tester', email: 'kim@example.com' }

export const b64 = s => Buffer.from(s, 'utf8').toString('base64')
export const unb64 = s => Buffer.from(s, 'base64').toString('utf8')
export const files = obj => Object.entries(obj).map(([p, c]) => ({ path: p, content: Buffer.isBuffer(c) ? c.toString('base64') : b64(c) }))

export async function startServer(overrides = {}) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'git-service-test-'))
  const reposDir = path.join(tmp, 'repos')
  await fs.mkdir(reposDir)
  const server = createServer({ reposDir, logRequests: false, ...overrides })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${server.address().port}`

  async function request(method, url, body, headers = {}) {
    const res = await fetch(base + url, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const ct = res.headers.get('content-type') || ''
    const buf = Buffer.from(await res.arrayBuffer())
    const json = ct.startsWith('application/json') ? JSON.parse(buf.toString('utf8')) : null
    return { status: res.status, json, buf, contentType: ct }
  }

  return {
    tmp,
    reposDir,
    server,
    request,
    async close() {
      await new Promise(r => server.close(r))
      await fs.rm(tmp, { recursive: true, force: true })
    },
  }
}
