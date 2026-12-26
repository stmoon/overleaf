import { describe, it, expect } from 'vitest'
import { contentMatches, decodeBase64, isPrivateAddress, fetchPublic } from '../../../app/src/McpFiles.mjs'

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')

describe('MCP add_file', () => {
  it('base64 와 data: 주소를 풀고, base64 가 아니면 null', () => {
    const b64 = PNG.toString('base64')
    expect(decodeBase64(b64).equals(PNG)).toBe(true)
    expect(decodeBase64(`data:image/png;base64,${b64.slice(0, 8)}\n${b64.slice(8)}`).equals(PNG)).toBe(true)
    expect(decodeBase64('그림이 아님!')).toBe(null)
  })
  it('확장자와 내용이 맞아야 한다', () => {
    expect(contentMatches('.png', PNG)).toBe(true)
    expect(contentMatches('.jpg', PNG)).toBe(false)
    expect(contentMatches('.pdf', Buffer.from('%PDF-1.5\n'))).toBe(true)
    expect(contentMatches('.svg', Buffer.from('<?xml version="1.0"?><svg xmlns="x">'))).toBe(true)
    expect(contentMatches('.png', Buffer.from('<html>'))).toBe(false)
  })
  it('내부 주소를 막는다', async () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.5', '192.168.0.1', '169.254.169.254', '100.100.1.1', '::1', 'fd00::1', '::ffff:127.0.0.1']) {
      expect([ip, isPrivateAddress(ip)]).toEqual([ip, true])
    }
    expect(isPrivateAddress('8.8.8.8')).toBe(false)
    const err = url => fetchPublic(url).then(() => '', e => e.message)
    expect(await err('http://127.0.0.1:3000/x.png')).toMatch('내부 주소')
    expect(await err('file:///etc/passwd')).toMatch('http')
  })
})
