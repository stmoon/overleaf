// Parse `git diff` unified output (with a/ b/ prefixes) into a structured form:
// [{path, oldPath, status:'A'|'M'|'D', binary, hunks:[{header, lines:[{type, text, oldNo, newNo}]}]}]

/** Decode a C-style quoted git path ("...") into a JS string. */
export function unquoteCPath(s) {
  if (!(s.startsWith('"') && s.endsWith('"'))) return s
  const body = s.slice(1, -1)
  const bytes = []
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]
    if (ch !== '\\') {
      for (const b of Buffer.from(ch, 'utf8')) bytes.push(b)
      continue
    }
    const n = body[++i]
    const simple = { n: 10, t: 9, r: 13, '"': 34, '\\': 92, a: 7, b: 8, f: 12, v: 11 }
    if (n in simple) bytes.push(simple[n])
    else if (/[0-7]/.test(n)) {
      const oct = body.slice(i, i + 3)
      bytes.push(parseInt(oct, 8))
      i += 2
    } else bytes.push(n.charCodeAt(0))
  }
  return Buffer.from(bytes).toString('utf8')
}

/** Read a (possibly quoted) path token starting at s[i]. Returns [path, nextIndex]. */
function readQuoted(s, i) {
  let j = i + 1
  while (j < s.length) {
    if (s[j] === '\\') j += 2
    else if (s[j] === '"') break
    else j++
  }
  return [unquoteCPath(s.slice(i, j + 1)), j + 1]
}

function stripPrefix(p, prefix) {
  return p.startsWith(prefix) ? p.slice(prefix.length) : p
}

/** Parse the "a/X b/Y" part of a `diff --git` line. */
export function parseDiffGitPaths(rest) {
  if (rest.startsWith('"')) {
    const [a, next] = readQuoted(rest, 0)
    let bRaw = rest.slice(next).replace(/^ /, '')
    const b = bRaw.startsWith('"') ? readQuoted(bRaw, 0)[0] : bRaw
    return [stripPrefix(a, 'a/'), stripPrefix(b, 'b/')]
  }
  if (rest.endsWith('"')) {
    const idx = rest.lastIndexOf(' "')
    const a = rest.slice(0, idx)
    const b = readQuoted(rest, idx + 1)[0]
    return [stripPrefix(a, 'a/'), stripPrefix(b, 'b/')]
  }
  // Unquoted. Without renames both names are equal: "a/P b/P".
  if ((rest.length - 5) % 2 === 0) {
    const len = (rest.length - 5) / 2
    const a = rest.slice(2, 2 + len)
    const b = rest.slice(len + 5)
    if (rest.startsWith('a/') && rest.slice(2 + len, len + 5) === ' b/' && a === b) {
      return [a, b]
    }
  }
  const idx = rest.indexOf(' b/')
  if (idx >= 0) return [stripPrefix(rest.slice(0, idx), 'a/'), rest.slice(idx + 3)]
  return [rest, rest]
}

function parseHeaderPath(line) {
  // "--- a/path" / "+++ b/path" / "--- /dev/null"; git may append a TAB.
  let p = line.slice(4).replace(/\t$/, '')
  if (p === '/dev/null') return null
  if (p.startsWith('"')) p = unquoteCPath(p)
  return p.replace(/^[ab]\//, '')
}

const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/

/**
 * @param {string|Buffer} input unified diff produced by git with a/ b/ prefixes
 */
export function parseUnifiedDiff(input) {
  const text = Buffer.isBuffer(input) ? input.toString('utf8') : String(input)
  const lines = text.split('\n')
  if (lines.length && lines[lines.length - 1] === '') lines.pop()

  const files = []
  let file = null
  let hunk = null
  let oldLeft = 0
  let newLeft = 0
  let oldNo = 0
  let newNo = 0

  for (const line of lines) {
    if (hunk && (oldLeft > 0 || newLeft > 0)) {
      const c = line[0]
      const body = line.slice(1)
      if (c === ' ' || line === '') {
        hunk.lines.push({ type: 'ctx', text: body, oldNo: oldNo++, newNo: newNo++ })
        oldLeft--
        newLeft--
        continue
      }
      if (c === '-') {
        hunk.lines.push({ type: 'del', text: body, oldNo: oldNo++, newNo: null })
        oldLeft--
        continue
      }
      if (c === '+') {
        hunk.lines.push({ type: 'add', text: body, oldNo: null, newNo: newNo++ })
        newLeft--
        continue
      }
      if (c === '\\') continue
      // malformed: fall through and treat as header line
      hunk = null
    }
    if (line.startsWith('\\')) {
      // "\ No newline at end of file" after the last hunk line
      const last = hunk?.lines[hunk.lines.length - 1]
      if (last) last.noNewline = true
      continue
    }
    if (line.startsWith('diff --git ')) {
      const [a, b] = parseDiffGitPaths(line.slice('diff --git '.length))
      file = { path: b, oldPath: a, status: 'M', binary: false, hunks: [] }
      files.push(file)
      hunk = null
      continue
    }
    if (!file) continue
    const m = HUNK_RE.exec(line)
    if (m) {
      oldNo = parseInt(m[1], 10)
      newNo = parseInt(m[3], 10)
      oldLeft = m[2] === undefined ? 1 : parseInt(m[2], 10)
      newLeft = m[4] === undefined ? 1 : parseInt(m[4], 10)
      hunk = { header: line, lines: [] }
      file.hunks.push(hunk)
      continue
    }
    if (hunk) continue // stray line after a completed hunk
    if (line.startsWith('new file mode')) file.status = 'A'
    else if (line.startsWith('deleted file mode')) file.status = 'D'
    else if (line.startsWith('Binary files ') || line === 'GIT binary patch') {
      file.binary = true
    } else if (line.startsWith('--- ')) {
      const p = parseHeaderPath(line)
      if (p !== null) file.oldPath = p
    } else if (line.startsWith('+++ ')) {
      const p = parseHeaderPath(line)
      if (p !== null) file.path = p
    }
  }
  for (const f of files) {
    if (f.status === 'D') f.path = f.oldPath
  }
  return files
}
