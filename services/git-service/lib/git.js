// Thin wrapper around the git CLI (execFile with argument arrays only) and a
// per-project in-process mutex.
import { execFile } from 'node:child_process'
import { maskCredentials } from './paths.js'

export class CommandError extends Error {
  constructor(message, { code, stdout, stderr, timedOut } = {}) {
    super(maskCredentials(message))
    this.code = code
    this.stdout = stdout
    this.stderr = stderr
    this.timedOut = !!timedOut
  }
}

const MAX_BUFFER = 1024 * 1024 * 1024 // 1 GiB

/**
 * Run a program. Never uses a shell.
 * @returns {Promise<{stdout: Buffer, stderr: Buffer}>}
 */
export function run(file, args, opts = {}) {
  const { cwd, env, input, timeout = 0, maxBuffer = MAX_BUFFER } = opts
  return new Promise((resolve, reject) => {
    const child = execFile(
      file,
      args,
      {
        cwd,
        env: { ...process.env, ...env },
        encoding: 'buffer',
        maxBuffer,
        timeout,
        killSignal: 'SIGKILL',
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        if (err) {
          const timedOut = err.killed && timeout > 0
          const errText = stderr?.length ? stderr.toString('utf8') : err.message
          reject(
            new CommandError(
              timedOut
                ? `${file} timed out after ${timeout}ms`
                : `${file} ${args[0] ?? ''} failed: ${errText.trim()}`,
              {
                code: typeof err.code === 'number' ? err.code : err.code ?? null,
                stdout,
                stderr,
                timedOut,
              }
            )
          )
        } else {
          resolve({ stdout, stderr })
        }
      }
    )
    if (child.stdin) {
      child.stdin.on('error', () => {}) // EPIPE if the process exits early
      if (input != null) child.stdin.end(input)
      else child.stdin.end()
    }
  })
}

// Environment that isolates git from host/user config (hooks, gpg signing,
// pagers, prompts...). Repo-local config still applies.
export const GIT_BASE_ENV = {
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_TERMINAL_PROMPT: '0',
  GIT_PAGER: 'cat',
  GIT_OPTIONAL_LOCKS: '0',
  LC_ALL: 'C.UTF-8',
}

const GIT_GLOBAL_ARGS = ['-c', 'core.quotepath=false', '-c', 'protocol.ext.allow=never']

/**
 * Run git in `cwd`. Returns stdout as Buffer (or string if opts.text).
 */
export async function git(cwd, args, opts = {}) {
  const { env, ...rest } = opts
  const { stdout } = await run('git', [...GIT_GLOBAL_ARGS, ...args], {
    cwd,
    env: { ...GIT_BASE_ENV, ...env },
    ...rest,
  })
  return opts.text ? stdout.toString('utf8') : stdout
}

/** Same as git() but returns trimmed text. */
export async function gitText(cwd, args, opts = {}) {
  return (await git(cwd, args, { ...opts, text: true })).replace(/\n+$/, '')
}

/** Run git, returning null instead of throwing on non-zero exit. */
export async function gitTry(cwd, args, opts = {}) {
  try {
    return await gitText(cwd, args, opts)
  } catch (err) {
    if (err instanceof CommandError && !err.timedOut) return null
    throw err
  }
}

// ---------------------------------------------------------------- locking

const locks = new Map()

/**
 * Serialize async functions per key. Calls with the same key run one at a
 * time in FIFO order.
 */
export function withLock(key, fn) {
  const prev = locks.get(key) || Promise.resolve()
  let release
  const gate = new Promise(r => (release = r))
  const tail = prev.then(() => gate)
  locks.set(key, tail)
  return prev.then(async () => {
    try {
      return await fn()
    } finally {
      release()
      if (locks.get(key) === tail) locks.delete(key)
    }
  })
}
