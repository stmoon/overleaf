// Append-only JSONL usage log. Logging failures never propagate.
import fs from 'node:fs/promises'
import path from 'node:path'

export function createUsageLog(logPath, { onError = defaultOnError } = {}) {
  let dirReady = null

  async function ensureDir() {
    if (!dirReady) {
      dirReady = fs.mkdir(path.dirname(logPath), { recursive: true }).catch(err => {
        dirReady = null // retry next time
        throw err
      })
    }
    return dirReady
  }

  async function record(entry) {
    try {
      await ensureDir()
      await fs.appendFile(logPath, JSON.stringify(entry) + '\n', 'utf8')
    } catch (err) {
      onError(err)
    }
  }

  // Aggregate per (userId, provider). `since` is a Date or null.
  async function aggregate(since) {
    let raw
    try {
      raw = await fs.readFile(logPath, 'utf8')
    } catch (err) {
      if (err.code === 'ENOENT') raw = ''
      else throw err
    }
    const sinceMs = since ? since.getTime() : -Infinity
    const groups = new Map()
    const totals = { requests: 0, ok: 0, errors: 0, inputTokens: 0, outputTokens: 0 }
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue
      let e
      try {
        e = JSON.parse(line)
      } catch {
        continue
      }
      const ts = Date.parse(e.ts)
      if (!(ts >= sinceMs)) continue
      const userId = e.userId ?? null
      const provider = e.provider ?? null
      const key = JSON.stringify([userId, provider])
      let g = groups.get(key)
      if (!g) {
        g = { userId, provider, requests: 0, ok: 0, errors: 0, inputTokens: 0, outputTokens: 0 }
        groups.set(key, g)
      }
      for (const t of [g, totals]) {
        t.requests += 1
        if (e.ok) t.ok += 1
        else t.errors += 1
        t.inputTokens += Number(e.inputTokens) || 0
        t.outputTokens += Number(e.outputTokens) || 0
      }
    }
    const rows = [...groups.values()].sort(
      (a, b) =>
        String(a.userId).localeCompare(String(b.userId)) ||
        String(a.provider).localeCompare(String(b.provider))
    )
    return { since: since ? since.toISOString() : null, totals, rows }
  }

  return { record, aggregate, path: logPath }
}

function defaultOnError(err) {
  console.error(`[ai-gateway] usage log write failed: ${err.message}`)
}
