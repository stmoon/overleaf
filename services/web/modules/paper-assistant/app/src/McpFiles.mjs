// MCP add_file: 그림·PDF 같은 파일을 프로젝트에 넣는다 (글 문서는 write_file).
// 내용은 base64(data) 또는 주소(url)로 받는다. 주소는 서버 안쪽(사설·내부 주소)으로 가지 못하게 막는다.
import Fs from 'node:fs/promises'
import Os from 'node:os'
import Path from 'node:path'
import Crypto from 'node:crypto'
import Dns from 'node:dns/promises'
import Net from 'node:net'

export const MAX_UPLOAD = 20 * 1024 * 1024
export const BINARY_TYPES = new Set(['.png', '.jpg', '.jpeg', '.gif', '.pdf', '.eps', '.svg', '.bmp', '.tif', '.tiff', '.webp'])

/** "data:image/png;base64,...." 도, 줄바꿈 섞인 base64 도 받는다 */
export function decodeBase64(data) {
  const s = String(data).replace(/^data:[^,]*;base64,/, '').replace(/\s+/g, '')
  if (!s || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(s)) return null
  return Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
}

/** 확장자와 실제 내용이 맞는지 (잘못 붙여 넣은 base64·웹 페이지를 그림으로 넣지 않게) */
export function contentMatches(ext, buf) {
  const head = buf.subarray(0, 16)
  const starts = sig => head.subarray(0, sig.length).equals(Buffer.from(sig))
  switch (ext) {
    case '.png':
      return starts([0x89, 0x50, 0x4e, 0x47])
    case '.jpg':
    case '.jpeg':
      return starts([0xff, 0xd8, 0xff])
    case '.gif':
      return starts([0x47, 0x49, 0x46, 0x38])
    case '.pdf':
      return buf.subarray(0, 1024).includes('%PDF-')
    case '.eps':
      return starts([0x25, 0x21]) || starts([0xc5, 0xd0, 0xd3, 0xc6])
    case '.svg':
      return /<svg[\s>]/i.test(buf.subarray(0, 4096).toString('utf8'))
    case '.bmp':
      return starts([0x42, 0x4d])
    case '.tif':
    case '.tiff':
      return starts([0x49, 0x49, 0x2a, 0x00]) || starts([0x4d, 0x4d, 0x00, 0x2a])
    case '.webp':
      return starts([0x52, 0x49, 0x46, 0x46]) && head.subarray(8, 12).toString() === 'WEBP'
    default:
      return false
  }
}

/** 사설·내부·특수 주소 (서버 안쪽 서비스로 요청을 보내지 못하게) */
export function isPrivateAddress(ip) {
  if (Net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number)
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19))
    )
  }
  const v = ip.toLowerCase()
  if (v.startsWith('::ffff:')) return isPrivateAddress(v.slice(7))
  return v === '::' || v === '::1' || /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || v.startsWith('ff')
}

export async function fetchPublic(url) {
  let u
  try {
    u = new URL(url)
  } catch {
    throw new Error('주소가 올바르지 않습니다')
  }
  if (!/^https?:$/.test(u.protocol)) throw new Error('http·https 주소만 받습니다')
  const host = u.hostname.replace(/^\[|\]$/g, '')
  const addrs = Net.isIP(host) ? [{ address: host }] : await Dns.lookup(host, { all: true })
  if (!addrs.length || addrs.some(a => isPrivateAddress(a.address))) {
    throw new Error('내부 주소에서는 가져올 수 없습니다')
  }
  // 다른 곳으로 넘기는 응답(redirect)은 따라가지 않는다: 넘긴 곳이 내부 주소일 수 있다
  const res = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(30000) })
  if (res.status >= 300 && res.status < 400) {
    throw new Error(`주소가 다른 곳(${res.headers.get('location') || '?'})으로 넘어갑니다. 최종 주소를 주세요`)
  }
  if (!res.ok) throw new Error(`가져오지 못했습니다 (${res.status})`)
  if (Number(res.headers.get('content-length') || 0) > MAX_UPLOAD) throw new Error('파일이 너무 큽니다 (20MB 까지)')
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length > MAX_UPLOAD) throw new Error('파일이 너무 큽니다 (20MB 까지)')
  return buf
}

/** 임시 파일에 써서 upsert(경로, 임시 파일)를 부르고 지운다 */
export async function withTempFile(buf, fn) {
  const tmp = Path.join(Os.tmpdir(), `paper-mcp-${Crypto.randomBytes(8).toString('hex')}`)
  await Fs.writeFile(tmp, buf)
  try {
    return await fn(tmp)
  } finally {
    await Fs.rm(tmp, { force: true })
  }
}
