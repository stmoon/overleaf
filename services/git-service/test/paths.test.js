import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validateFilePath, validateProjectId, validateSnapshot, maskCredentials } from '../lib/paths.js'

test('valid file paths', () => {
  for (const p of ['main.md', 'figs/a.png', '논문/본문.md', 'a b/c.tex', '.gitignore', 'x/.github/y', 'a..b']) {
    assert.equal(validateFilePath(p), p)
  }
})

test('invalid file paths are rejected with 400', () => {
  for (const p of ['', '/etc/passwd', '../x', 'a/../b', 'a/./b', './a', 'a//b', 'a/', '.git', '.git/config', 'a/.git/b', 'A/.GIT/x', 'a\\b', 'a\nb', 'a\0b', null, 42]) {
    assert.throws(() => validateFilePath(p), e => e.status === 400, `expected reject: ${JSON.stringify(p)}`)
  }
})

test('project id validation', () => {
  assert.equal(validateProjectId('0123456789abcdef01234567'), '0123456789abcdef01234567')
  for (const id of ['', 'xyz', '0123456789ABCDEF01234567', '0123456789abcdef0123456', '../0123456789abcdef01234']) {
    assert.throws(() => validateProjectId(id), e => e.status === 400)
  }
})

test('snapshot validation rejects duplicates and file/dir conflicts', () => {
  assert.throws(() => validateSnapshot([{ path: 'a', content: '' }, { path: 'a', content: '' }]), /duplicate/)
  assert.throws(() => validateSnapshot([{ path: 'a', content: '' }, { path: 'a/b', content: '' }]), /conflict/)
  const out = validateSnapshot([{ path: 'b', content: 'aGk=' }, { path: 'a', content: '' }])
  assert.deepEqual(out.map(f => f.path), ['a', 'b'])
  assert.equal(out[1].data.toString(), 'hi')
})

test('maskCredentials', () => {
  assert.equal(maskCredentials('https://user:ghp_secret@github.com/x/y.git'), 'https://***@github.com/x/y.git')
  assert.equal(maskCredentials('fatal: https://oauth2:tok@gitlab.com/a failed'), 'fatal: https://***@gitlab.com/a failed')
  assert.equal(maskCredentials('https://github.com/x/y.git'), 'https://github.com/x/y.git')
})
