// Input validation helpers. Everything here throws HttpError(400) on bad input.

export class HttpError extends Error {
  constructor(status, message, extra) {
    super(message)
    this.status = status
    if (extra) this.extra = extra
  }
}

const PROJECT_ID_RE = /^[0-9a-f]{24}$/

export function validateProjectId(id) {
  if (typeof id !== 'string' || !PROJECT_ID_RE.test(id)) {
    throw new HttpError(400, 'invalid project id')
  }
  return id
}

/**
 * Validate a repository-relative file path.
 * Rules: non-empty string, relative (no leading '/'), no '..' / '.' / empty
 * segments, no '.git' segment (case-insensitive), no backslashes, no control
 * characters.
 */
export function validateFilePath(p) {
  if (typeof p !== 'string' || p.length === 0) {
    throw new HttpError(400, 'invalid path: empty')
  }
  if (p.length > 4096) throw new HttpError(400, 'invalid path: too long')
  if (p.startsWith('/')) {
    throw new HttpError(400, `invalid path: absolute: ${p}`)
  }
  if (p.includes('\\')) {
    throw new HttpError(400, `invalid path: backslash: ${p}`)
  }
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f]/.test(p)) {
    throw new HttpError(400, 'invalid path: control character')
  }
  for (const seg of p.split('/')) {
    if (seg === '' || seg === '.' || seg === '..') {
      throw new HttpError(400, `invalid path: bad segment: ${p}`)
    }
    if (seg.toLowerCase() === '.git') {
      throw new HttpError(400, `invalid path: .git segment: ${p}`)
    }
  }
  return p
}

/**
 * Validate a snapshot file list [{path, content(base64)}].
 * Returns [{path, data: Buffer}] sorted by path. Rejects duplicates and
 * file/directory conflicts ("a" and "a/b").
 */
export function validateSnapshot(files) {
  if (!Array.isArray(files)) {
    throw new HttpError(400, 'files must be an array')
  }
  const out = []
  const seen = new Set()
  for (const f of files) {
    if (!f || typeof f !== 'object') throw new HttpError(400, 'invalid file entry')
    const path = validateFilePath(f.path)
    if (seen.has(path)) throw new HttpError(400, `duplicate path: ${path}`)
    seen.add(path)
    const content = f.content ?? ''
    if (typeof content !== 'string') {
      throw new HttpError(400, `content must be base64 string: ${path}`)
    }
    out.push({ path, data: Buffer.from(content, 'base64') })
  }
  for (const path of seen) {
    const parts = path.split('/')
    for (let i = 1; i < parts.length; i++) {
      const prefix = parts.slice(0, i).join('/')
      if (seen.has(prefix)) {
        throw new HttpError(400, `path conflict: ${prefix} is both a file and a directory`)
      }
    }
  }
  out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return out
}

/** Reject anything that git might interpret as an option. */
export function validateRefLike(ref, what = 'ref') {
  if (typeof ref !== 'string' || ref.length === 0 || ref.length > 256) {
    throw new HttpError(400, `invalid ${what}`)
  }
  if (ref.startsWith('-')) throw new HttpError(400, `invalid ${what}`)
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x20\x7f]/.test(ref)) throw new HttpError(400, `invalid ${what}`)
  return ref
}

/** Mask credentials in URLs (scheme://user:pass@host -> scheme://***@host). */
export function maskCredentials(text) {
  if (typeof text !== 'string') return text
  return text.replace(/([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)[^/@\s]+@/g, '$1***@')
}
