// Per-project repository operations. All public methods take the per-project
// lock, so operations on the same project never interleave.
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { git, gitText, gitTry, withLock, run, CommandError } from './git.js'
import {
  HttpError,
  validateProjectId,
  validateSnapshot,
  validateFilePath,
  validateRefLike,
  maskCredentials,
} from './paths.js'
import { parseUnifiedDiff } from './diff-parser.js'

const DEFAULT_BRANCH = 'main'

export class Repos {
  constructor(config) {
    this.config = config
    this.reposDir = config.reposDir
  }

  dir(id) {
    return path.join(this.reposDir, validateProjectId(id))
  }

  async exists(id) {
    try {
      await fs.access(path.join(this.dir(id), '.git', 'HEAD'))
      return true
    } catch {
      return false
    }
  }

  lock(id, fn) {
    validateProjectId(id)
    return withLock(id, fn)
  }

  // ------------------------------------------------------------ helpers

  async ensureRepo(id) {
    const dir = this.dir(id)
    if (await this.exists(id)) return dir
    await fs.mkdir(dir, { recursive: true })
    await git(dir, ['init', '-q', '-b', DEFAULT_BRANCH])
    await git(dir, ['config', 'core.quotepath', 'false'])
    return dir
  }

  async requireRepo(id) {
    if (!(await this.exists(id))) throw new HttpError(404, 'repository not found')
    return this.dir(id)
  }

  async validateBranchName(name) {
    validateRefLike(name, 'branch name')
    if (name.startsWith('@') || name.includes('@{')) {
      throw new HttpError(400, 'invalid branch name')
    }
    const ok = await gitTry(os.tmpdir(), ['check-ref-format', '--branch', name])
    if (ok === null) throw new HttpError(400, `invalid branch name: ${name}`)
    return name
  }

  async currentBranch(dir) {
    return gitTry(dir, ['symbolic-ref', '--short', '-q', 'HEAD'])
  }

  async resolveCommit(dir, ref) {
    validateRefLike(ref)
    return gitTry(dir, ['rev-parse', '--verify', '-q', '--end-of-options', `${ref}^{commit}`])
  }

  async branchCommit(dir, name) {
    return gitTry(dir, ['rev-parse', '--verify', '-q', `refs/heads/${name}^{commit}`])
  }

  async treeOf(dir, commit) {
    return gitText(dir, ['rev-parse', `${commit}^{tree}`])
  }

  async emptyTree(dir) {
    return gitText(dir, ['hash-object', '-t', 'tree', '-w', '--stdin'], { input: '' })
  }

  /** Write blobs + a tree for a full snapshot using a temporary index. */
  async buildTree(dir, files) {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'git-service-tree-'))
    try {
      const env = { GIT_INDEX_FILE: path.join(tmp, 'index') }
      if (files.length) {
        const ordered = files.map((_, i) => path.join(tmp, `blob-${i}`))
        for (let i = 0; i < files.length; i++) await fs.writeFile(ordered[i], files[i].data)
        const out = await gitText(dir, ['hash-object', '-w', '--no-filters', '--stdin-paths'], {
          input: ordered.join('\n') + '\n',
        })
        const hashes = out.split('\n')
        if (hashes.length !== files.length) throw new Error('hash-object count mismatch')
        const records = files.map((f, i) => `100644 ${hashes[i]}\t${f.path}\0`).join('')
        await git(dir, ['update-index', '--add', '-z', '--index-info'], { env, input: records })
      }
      return await gitText(dir, ['write-tree'], { env })
    } finally {
      await fs.rm(tmp, { recursive: true, force: true })
    }
  }

  async nameStatus(dir, a, b, filterPath) {
    const args = ['diff-tree', '-r', '--no-renames', '--name-status', '-z', a, b]
    if (filterPath) args.push('--', filterPath)
    const parts = (await git(dir, args)).toString('utf8').split('\0')
    const changed = []
    for (let i = 0; i + 1 < parts.length; i += 2) {
      if (!parts[i]) break
      changed.push({ path: parts[i + 1], status: parts[i][0] })
    }
    return changed
  }

  async numstat(dir, a, b) {
    const out = (await git(dir, ['diff-tree', '-r', '--no-renames', '--numstat', '-z', a, b])).toString('utf8')
    let insertions = 0
    let deletions = 0
    for (const rec of out.split('\0')) {
      const m = /^(\d+|-)\t(\d+|-)\t/.exec(rec)
      if (!m) continue
      if (m[1] !== '-') insertions += parseInt(m[1], 10)
      if (m[2] !== '-') deletions += parseInt(m[2], 10)
    }
    return { insertions, deletions }
  }

  async structuredDiff(dir, a, b, filterPath) {
    const changed = await this.nameStatus(dir, a, b, filterPath)
    const args = [
      'diff-tree', '-r', '-p', '--no-renames', '--no-color', '--no-ext-diff',
      '--src-prefix=a/', '--dst-prefix=b/', a, b,
    ]
    if (filterPath) args.push('--', filterPath)
    const files = parseUnifiedDiff(await git(dir, args)).map(f => ({
      path: f.path,
      status: f.status,
      binary: f.binary,
      hunks: f.hunks,
    }))
    return { changed, files }
  }

  // ------------------------------------------------------------ commit

  async commit(id, body) {
    const { message, author } = body || {}
    if (typeof message !== 'string' || !message.trim()) {
      throw new HttpError(400, 'message is required')
    }
    validateAuthor(author)
    const files = validateSnapshot(body.files)
    if (body.branch != null) await this.validateBranchName(body.branch)

    return this.lock(id, async () => {
      const dir = await this.ensureRepo(id)
      const current = await this.currentBranch(dir)
      const branch = body.branch || current || DEFAULT_BRANCH
      const headCommit = await this.resolveCommit(dir, 'HEAD')
      let parent = await this.branchCommit(dir, branch)
      const isNewBranch = !parent
      if (isNewBranch) parent = headCommit // create from current HEAD

      const tree = await this.buildTree(dir, files)
      const parentTree = parent ? await this.treeOf(dir, parent) : await this.emptyTree(dir)

      if (tree === parentTree) {
        if (isNewBranch && parent) {
          await git(dir, ['update-ref', `refs/heads/${branch}`, parent, ''])
        }
        return { noChanges: true, branch, commit: parent || null }
      }

      const msg = message.endsWith('\n') ? message : message + '\n'
      const args = ['-c', `user.name=${author.name}`, '-c', `user.email=${author.email}`, 'commit-tree', tree]
      if (parent) args.push('-p', parent)
      args.push('-F', '-')
      const commit = await gitText(dir, args, { input: msg })
      await git(dir, ['update-ref', '-m', 'git-service commit', `refs/heads/${branch}`, commit, isNewBranch ? '' : parent])

      if (!headCommit && branch !== current) {
        // HEAD was unborn: make the newly created branch the current one
        await git(dir, ['symbolic-ref', 'HEAD', `refs/heads/${branch}`])
      }
      if (!headCommit || branch === current) {
        await git(dir, ['reset', '-q', '--hard'])
      }

      const changed = await this.nameStatus(dir, parentTree, tree)
      const stats = await this.numstat(dir, parentTree, tree)
      return { commit, branch, changed, stats }
    })
  }

  // ------------------------------------------------------------ preview

  async preview(id, body) {
    const files = validateSnapshot(body?.files)
    if (body?.branch != null) await this.validateBranchName(body.branch)
    return this.lock(id, async () => {
      if (!(await this.exists(id))) {
        // Use a throw-away bare repo so the project repo is not created.
        const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'git-service-preview-'))
        try {
          await git(tmp, ['init', '-q', '--bare'])
          const tree = await this.buildTree(tmp, files)
          return await this.structuredDiff(tmp, await this.emptyTree(tmp), tree)
        } finally {
          await fs.rm(tmp, { recursive: true, force: true })
        }
      }
      const dir = this.dir(id)
      let base = body.branch ? await this.branchCommit(dir, body.branch) : null
      if (!base) base = await this.resolveCommit(dir, 'HEAD')
      const baseTree = base ? await this.treeOf(dir, base) : await this.emptyTree(dir)
      const tree = await this.buildTree(dir, files)
      return this.structuredDiff(dir, baseTree, tree)
    })
  }

  // ------------------------------------------------------------ log

  async log(id, { branch, limit, path: filterPath } = {}) {
    if (branch) await this.validateBranchName(branch)
    if (filterPath) validateFilePath(filterPath)
    let n = parseInt(limit ?? '50', 10)
    if (!Number.isFinite(n) || n < 1) n = 50
    n = Math.min(n, 1000)
    return this.lock(id, async () => {
      if (!(await this.exists(id))) return { commits: [] }
      const dir = this.dir(id)
      const tip = branch ? await this.branchCommit(dir, branch) : await this.resolveCommit(dir, 'HEAD')
      if (!tip) {
        if (branch) throw new HttpError(404, `branch not found: ${branch}`)
        return { commits: [] }
      }
      const args = ['log', '-z', `--format=%H%x00%h%x00%an%x00%ae%x00%aI%x00%P%x00%B`, `-n${n}`, tip]
      if (filterPath) args.push('--', filterPath)
      const out = (await git(dir, args)).toString('utf8')
      const parts = out.split('\0')
      const commits = []
      // -z separates commits with NUL as well, so each commit is 7 fields
      for (let i = 0; i + 6 < parts.length; i += 7) {
        const [hash, shortHash, name, email, date, parents, msg] = parts.slice(i, i + 7)
        if (!hash) break
        commits.push({
          hash,
          shortHash,
          message: msg.replace(/\s+$/, ''),
          author: { name, email },
          date: new Date(date).toISOString(),
          parents: parents ? parents.split(' ') : [],
        })
      }
      return { commits }
    })
  }

  // ------------------------------------------------------------ branches

  async branches(id) {
    return this.lock(id, async () => {
      if (!(await this.exists(id))) return { current: null, branches: [] }
      const dir = this.dir(id)
      const current = await this.currentBranch(dir)
      const out = await gitText(dir, [
        'for-each-ref', '--sort=refname',
        '--format=%(refname:short)%00%(objectname)%00%(committerdate:iso-strict)',
        'refs/heads',
      ])
      const branches = out
        ? out.split('\n').map(l => {
            const [name, commit, date] = l.split('\0')
            return { name, commit, date: date ? new Date(date).toISOString() : null }
          })
        : []
      return { current, branches }
    })
  }

  async createBranch(id, body) {
    const name = body?.name
    await this.validateBranchName(name)
    if (body.from != null) validateRefLike(body.from, 'from')
    return this.lock(id, async () => {
      const dir = await this.requireRepo(id)
      const from = await this.resolveCommit(dir, body.from || 'HEAD')
      if (!from) throw new HttpError(404, `ref not found: ${body.from || 'HEAD'}`)
      if (await this.branchCommit(dir, name)) throw new HttpError(409, `branch already exists: ${name}`)
      await git(dir, ['update-ref', `refs/heads/${name}`, from, ''])
      return { name, commit: from }
    })
  }

  async deleteBranch(id, name) {
    await this.validateBranchName(name)
    return this.lock(id, async () => {
      const dir = await this.requireRepo(id)
      if ((await this.currentBranch(dir)) === name) {
        throw new HttpError(409, 'cannot delete the current branch')
      }
      const commit = await this.branchCommit(dir, name)
      if (!commit) throw new HttpError(404, `branch not found: ${name}`)
      await git(dir, ['update-ref', '-d', `refs/heads/${name}`, commit])
      return { deleted: name, commit }
    })
  }

  async checkout(id, body) {
    const branch = body?.branch
    await this.validateBranchName(branch)
    return this.lock(id, async () => {
      const dir = await this.requireRepo(id)
      const commit = await this.branchCommit(dir, branch)
      if (!commit) throw new HttpError(404, `branch not found: ${branch}`)
      await git(dir, ['checkout', '-q', '-f', branch, '--'])
      await git(dir, ['clean', '-q', '-f', '-d'])
      const snap = await this.readSnapshot(dir, commit)
      return { branch, ref: branch, commit, files: snap }
    })
  }

  // ------------------------------------------------------------ snapshot / diff

  async readSnapshot(dir, commit) {
    const ls = (await git(dir, ['ls-tree', '-r', '-z', '--full-tree', commit])).toString('utf8')
    const entries = []
    for (const rec of ls.split('\0')) {
      if (!rec) continue
      const tab = rec.indexOf('\t')
      const [, type, oid] = rec.slice(0, tab).split(' ')
      if (type !== 'blob') continue
      entries.push({ path: rec.slice(tab + 1), oid })
    }
    if (!entries.length) return []
    const out = await git(dir, ['cat-file', '--batch'], {
      input: entries.map(e => e.oid).join('\n') + '\n',
    })
    let pos = 0
    return entries.map(e => {
      const nl = out.indexOf(0x0a, pos)
      const header = out.subarray(pos, nl).toString('utf8').split(' ')
      const size = parseInt(header[2], 10)
      const data = out.subarray(nl + 1, nl + 1 + size)
      pos = nl + 1 + size + 1
      return { path: e.path, content: data.toString('base64') }
    })
  }

  async snapshot(id, ref) {
    const r = ref || 'HEAD'
    validateRefLike(r)
    return this.lock(id, async () => {
      const dir = await this.requireRepo(id)
      const commit = await this.resolveCommit(dir, r)
      if (!commit) throw new HttpError(404, `ref not found: ${r}`)
      return { ref: r, commit, files: await this.readSnapshot(dir, commit) }
    })
  }

  /** 한 커밋의 파일 하나 (글). 그 커밋에 없으면 content: null */
  async fileAt(id, ref, filePath) {
    const r = ref || 'HEAD'
    validateRefLike(r)
    validateFilePath(filePath)
    return this.lock(id, async () => {
      const dir = await this.requireRepo(id)
      const commit = await this.resolveCommit(dir, r)
      if (!commit) throw new HttpError(404, `ref not found: ${r}`)
      let content = null
      try {
        content = (await git(dir, ['cat-file', 'blob', `${commit}:${filePath}`])).toString('utf8')
      } catch {
        content = null
      }
      return { ref: r, commit, path: filePath, content }
    })
  }

  async diff(id, { from, to, path: filterPath, branch } = {}) {
    if (from) validateRefLike(from, 'from')
    if (to) validateRefLike(to, 'to')
    if (branch) await this.validateBranchName(branch)
    if (filterPath) validateFilePath(filterPath)
    return this.lock(id, async () => {
      const dir = await this.requireRepo(id)
      const toRef = to || (branch ? `refs/heads/${branch}` : 'HEAD')
      const toCommit = await this.resolveCommit(dir, toRef)
      if (!toCommit) throw new HttpError(404, `ref not found: ${to || branch || 'HEAD'}`)
      let fromTree
      let fromCommit = null
      if (from) {
        fromCommit = await this.resolveCommit(dir, from)
        if (!fromCommit) throw new HttpError(404, `ref not found: ${from}`)
        fromTree = await this.treeOf(dir, fromCommit)
      } else {
        fromCommit = await gitTry(dir, ['rev-parse', '--verify', '-q', `${toCommit}~1`])
        fromTree = fromCommit ? await this.treeOf(dir, fromCommit) : await this.emptyTree(dir)
      }
      const toTree = await this.treeOf(dir, toCommit)
      const result = await this.structuredDiff(dir, fromTree, toTree, filterPath)
      return { from: fromCommit, to: toCommit, ...result }
    })
  }

  /** Export a ref's tree into destDir (must exist). Returns the commit. */
  async exportRef(id, ref, destDir) {
    validateRefLike(ref)
    const tarPath = path.join(destDir, '..', `${path.basename(destDir)}.tar`)
    const commit = await this.lock(id, async () => {
      const dir = await this.requireRepo(id)
      const c = await this.resolveCommit(dir, ref)
      if (!c) throw new HttpError(404, `ref not found: ${ref}`)
      await git(dir, ['archive', '--format=tar', '-o', tarPath, c])
      return c
    })
    try {
      await run('tar', ['-xf', tarPath, '-C', destDir])
    } finally {
      await fs.rm(tarPath, { force: true })
    }
    return commit
  }

  // ------------------------------------------------------------ remote

  validateRemoteUrl(url) {
    if (typeof url !== 'string' || !url || url.length > 2048 || url.startsWith('-')) {
      throw new HttpError(400, 'invalid url')
    }
    // eslint-disable-next-line no-control-regex
    if (/[\x00-\x20\x7f]/.test(url)) throw new HttpError(400, 'invalid url')
    const ok =
      /^https?:\/\/[^/]+\/.+/.test(url) ||
      /^ssh:\/\/[^/]+\/.+/.test(url) ||
      /^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:[^/].*/.test(url) ||
      (this.config.allowFileRemotes && /^file:\/\/\/.+/.test(url))
    if (!ok) throw new HttpError(400, 'unsupported remote url (use https://, ssh:// or user@host:path)')
    return url
  }

  async setRemote(id, body) {
    const url = this.validateRemoteUrl(body?.url)
    return this.lock(id, async () => {
      const dir = await this.requireRepo(id)
      await git(dir, ['config', '--replace-all', 'remote.origin.url', url])
      await git(dir, ['config', '--replace-all', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*'])
      return { url: maskCredentials(url) }
    })
  }

  async getRemote(id) {
    return this.lock(id, async () => {
      const dir = await this.requireRepo(id)
      const url = await gitTry(dir, ['config', '--get', 'remote.origin.url'])
      return { url: url ? maskCredentials(url) : null }
    })
  }

  async push(id, body) {
    if (body?.branch != null) await this.validateBranchName(body.branch)
    return this.lock(id, async () => {
      const dir = await this.requireRepo(id)
      const url = await gitTry(dir, ['config', '--get', 'remote.origin.url'])
      if (!url) throw new HttpError(409, 'no remote configured')
      const branch = body?.branch || (await this.currentBranch(dir))
      if (!branch || !(await this.branchCommit(dir, branch))) {
        throw new HttpError(404, `branch not found: ${branch}`)
      }
      const mask = s => {
        let t = maskCredentials(s)
        if (url) t = t.split(url).join(maskCredentials(url))
        return t.trim()
      }
      try {
        const { stdout, stderr } = await run(
          'git',
          ['-c', 'protocol.ext.allow=never', '-c', 'credential.helper=', 'push', 'origin', branch],
          {
            cwd: dir,
            env: {
              GIT_CONFIG_NOSYSTEM: '1',
              GIT_CONFIG_GLOBAL: '/dev/null',
              GIT_TERMINAL_PROMPT: '0',
              GIT_ASKPASS: '/bin/false',
              SSH_ASKPASS: '/bin/false',
              GIT_SSH_COMMAND: 'ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new',
            },
            timeout: this.config.pushTimeoutMs,
          }
        )
        return { ok: true, branch, output: mask(stdout.toString('utf8') + stderr.toString('utf8')) }
      } catch (err) {
        if (!(err instanceof CommandError)) throw err
        const output = mask(
          (err.stdout?.toString('utf8') || '') + (err.stderr?.toString('utf8') || '') ||
            err.message
        )
        throw new HttpError(502, err.timedOut ? 'push timed out' : 'push failed', { ok: false, output })
      }
    })
  }
}

function validateAuthor(author) {
  if (!author || typeof author !== 'object') throw new HttpError(400, 'author is required')
  for (const k of ['name', 'email']) {
    const v = author[k]
    if (typeof v !== 'string' || !v.trim() || v.length > 256 || /[<>\n\r\0]/.test(v)) {
      throw new HttpError(400, `author.${k} is required`)
    }
  }
}
