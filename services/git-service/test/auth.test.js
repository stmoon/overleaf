import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { startServer, PID } from './helpers.js'

let s
before(async () => { s = await startServer({ token: 's3cret' }) })
after(async () => { await s.close() })

test('health is open', async () => {
  assert.equal((await s.request('GET', '/health')).status, 200)
})

test('missing or wrong token -> 401', async () => {
  const r = await s.request('GET', `/projects/${PID}/log`)
  assert.equal(r.status, 401)
  assert.equal(r.json.error, 'unauthorized')
  assert.equal((await s.request('GET', `/projects/${PID}/log`, undefined, { 'X-Service-Token': 'nope' })).status, 401)
  assert.equal((await s.request('GET', '/whatever')).status, 401)
})

test('correct token passes', async () => {
  const r = await s.request('GET', `/projects/${PID}/log`, undefined, { 'X-Service-Token': 's3cret' })
  assert.equal(r.status, 200)
})
