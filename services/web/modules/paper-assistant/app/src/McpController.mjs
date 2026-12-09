// Claude(Claude Code·Claude Desktop)가 이 Overleaf 에 바로 붙는 MCP 서버 (Streamable HTTP, JSON 응답).
//  - 주소: POST /mcp, 인증: Authorization: Bearer <토큰> (토큰은 /paper/mcp 에서 만든다)
//  - 도구: 프로젝트 목록, 파일 목록·읽기·쓰기·고치기, 컴파일(오류 요약), 해석 파일(reading.md) 보기
//  - 권한은 그 토큰 주인의 Overleaf 권한과 같다 (읽기 전용 프로젝트는 쓰기 도구가 거절된다)
import Crypto from 'node:crypto'
import Path from 'node:path'
import logger from '@overleaf/logger'
import Settings from '@overleaf/settings'
import { db, ObjectId } from '../../../../app/src/infrastructure/mongodb.mjs'
import SessionManager from '../../../../app/src/Features/Authentication/SessionManager.mjs'
import AuthorizationManager from '../../../../app/src/Features/Authorization/AuthorizationManager.mjs'
import ProjectGetter from '../../../../app/src/Features/Project/ProjectGetter.mjs'
import ProjectEntityHandler from '../../../../app/src/Features/Project/ProjectEntityHandler.mjs'
import DocumentUpdaterHandler from '../../../../app/src/Features/DocumentUpdater/DocumentUpdaterHandler.mjs'
import EditorController from '../../../../app/src/Features/Editor/EditorController.mjs'
import CompileManager from '../../../../app/src/Features/Compile/CompileManager.mjs'
import HistoryManager from '../../../../app/src/Features/History/HistoryManager.mjs'

const SOURCE = 'paper-mcp'
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05']
const IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif' }
const MAX_IMAGE = 4 * 1024 * 1024

// ---- 토큰 ----

const hash = token => Crypto.createHash('sha256').update(token).digest('hex')

export async function createToken(userId, label) {
  const token = `olmcp_${Crypto.randomBytes(24).toString('hex')}`
  await db.users.updateOne(
    { _id: new ObjectId(userId) },
    {
      $push: {
        paperMcpTokens: { hash: hash(token), label: String(label || '').slice(0, 60), createdAt: new Date() },
      },
    }
  )
  return token
}

async function userForToken(token) {
  if (!token || !token.startsWith('olmcp_')) return null
  const user = await db.users.findOne({ 'paperMcpTokens.hash': hash(token) }, { projection: { _id: 1 } })
  return user ? user._id.toString() : null
}

// ---- 도구 ----

class ToolError extends Error {}

const normPath = p => {
  const s = `/${String(p || '').replace(/^\/+/, '')}`
  if (s === '/' || s.split('/').includes('..')) throw new ToolError(`잘못된 경로: ${p}`)
  return s
}

async function ensureRead(userId, projectId) {
  if (!ObjectId.isValid(projectId)) throw new ToolError('project_id 가 올바르지 않습니다')
  if (!(await AuthorizationManager.promises.canUserReadProject(userId, projectId, null))) {
    throw new ToolError('이 프로젝트를 볼 권한이 없습니다')
  }
}

async function ensureWrite(userId, projectId) {
  await ensureRead(userId, projectId)
  if (!(await AuthorizationManager.promises.canUserWriteProjectContent(userId, projectId, null))) {
    throw new ToolError('이 프로젝트를 고칠 권한이 없습니다 (읽기 전용)')
  }
}

async function docsOf(projectId) {
  await DocumentUpdaterHandler.promises.flushProjectToMongo(projectId)
  return await ProjectEntityHandler.promises.getAllDocs(projectId)
}

async function readDoc(projectId, path) {
  const docs = await docsOf(projectId)
  const doc = docs[path]
  return doc ? (doc.lines || []).join('\n') : null
}

async function writeDoc(userId, projectId, path, text) {
  await EditorController.promises.upsertDocWithPath(projectId, path, text.split('\n'), SOURCE, userId)
}

/** latexmk 로그에서 오류·경고를 줄여 뽑는다 */
export function summarizeLog(log) {
  const lines = String(log || '').split('\n')
  const errors = []
  const warnings = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (line.startsWith('! ')) {
      let where = ''
      for (let j = i + 1; j < Math.min(i + 12, lines.length); j++) {
        const m = lines[j].match(/^l\.(\d+)\s?(.*)$/)
        if (m) {
          where = ` (줄 ${m[1]}: ${m[2].trim()})`
          break
        }
      }
      // 가장 가까운 앞쪽 "(./파일.tex" 를 파일 이름으로
      let file = ''
      for (let j = i; j >= 0 && !file; j--) {
        const m = lines[j].match(/\(\.\/([^\s()]+\.(?:tex|md|sty|cls|bbl))/g)
        if (m) file = m[m.length - 1].slice(3)
      }
      errors.push(`${file ? `${file}: ` : ''}${line.slice(2)}${where}`)
    } else if (/(LaTeX|Package \S+) Warning:/.test(line)) {
      let w = line
      for (let j = i + 1; j < lines.length && lines[j].trim() && !/Warning:/.test(lines[j]); j++) w += ` ${lines[j].trim()}`
      warnings.push(w.replace(/\s+/g, ' ').trim())
    }
  }
  return { errors: [...new Set(errors)].slice(0, 30), warnings: [...new Set(warnings)].slice(0, 30) }
}

const pid = { type: 'string', description: 'Overleaf 프로젝트 id (list_projects 에서 얻는다)' }
const fpath = { type: 'string', description: '프로젝트 안 파일 경로, 예: main.tex, sections/intro.tex' }

export const TOOLS = [
  {
    name: 'list_projects',
    description: '내가 볼 수 있는 Overleaf 프로젝트 목록 (id, 이름, 권한, 마지막 수정).',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'list_files',
    description: '프로젝트의 모든 파일 경로. 글 문서(doc)와 그림 같은 파일(file)을 나눠 준다. 루트 문서도 알려 준다.',
    inputSchema: { type: 'object', properties: { project_id: pid }, required: ['project_id'] },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'read_file',
    description:
      '프로젝트 파일 내용을 읽는다. 글 문서(.tex .md .bib 등)는 글로, png·jpg 그림은 이미지로 준다. 편집기에 열린 최신 내용이다.',
    inputSchema: { type: 'object', properties: { project_id: pid, path: fpath }, required: ['project_id', 'path'] },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'write_file',
    description: '글 문서를 통째로 쓴다 (없으면 새로 만든다, 폴더도). 열려 있는 편집기에 바로 반영된다.',
    inputSchema: {
      type: 'object',
      properties: { project_id: pid, path: fpath, content: { type: 'string', description: '파일 전체 내용' } },
      required: ['project_id', 'path', 'content'],
    },
  },
  {
    name: 'edit_file',
    description:
      '글 문서의 한 곳을 바꾼다: old_string 을 new_string 으로. old_string 은 파일 안에 정확히 한 번 있어야 한다 (replace_all 이면 모두).',
    inputSchema: {
      type: 'object',
      properties: {
        project_id: pid,
        path: fpath,
        old_string: { type: 'string' },
        new_string: { type: 'string' },
        replace_all: { type: 'boolean' },
      },
      required: ['project_id', 'path', 'old_string', 'new_string'],
    },
  },
  {
    name: 'compile',
    description:
      '프로젝트를 컴파일하고 결과(성공 여부, LaTeX 오류·경고 요약, PDF 주소)를 준다. 오류는 파일과 줄 번호를 함께 준다.',
    inputSchema: {
      type: 'object',
      properties: { project_id: pid, full_log: { type: 'boolean', description: '로그 전체(끝 20000자)도 받기' } },
      required: ['project_id'],
    },
  },
  {
    name: 'get_reading',
    description:
      '논문 해석 파일(reading.md): 원고 문장마다 한국어 번역과 어려운 단어 뜻. 사람이 고친 번역이 들어 있을 수 있다. query 를 주면 그 글이 든 문장만.',
    inputSchema: {
      type: 'object',
      properties: { project_id: pid, query: { type: 'string', description: '찾을 글 (영문 또는 한글)' } },
      required: ['project_id'],
    },
    annotations: { readOnlyHint: true },
  },
]

const text = t => ({ content: [{ type: 'text', text: typeof t === 'string' ? t : JSON.stringify(t, null, 2) }] })

const handlers = {
  async list_projects(userId) {
    const all = await ProjectGetter.promises.findAllUsersProjects(userId, 'name lastUpdated archived trashed')
    const access = {
      owned: '소유',
      readAndWrite: '편집',
      tokenReadAndWrite: '편집(링크)',
      review: '검토',
      readOnly: '읽기',
      tokenReadOnly: '읽기(링크)',
    }
    const out = []
    for (const [kind, list] of Object.entries(all)) {
      for (const p of list || []) {
        out.push({ id: p._id.toString(), name: p.name, access: access[kind] || kind, lastUpdated: p.lastUpdated })
      }
    }
    out.sort((a, b) => new Date(b.lastUpdated) - new Date(a.lastUpdated))
    return text(out)
  },

  async list_files(userId, { project_id: projectId }) {
    await ensureRead(userId, projectId)
    const project = await ProjectGetter.promises.getProject(projectId, { rootFolder: 1, rootDoc_id: 1, name: 1 })
    const { docs, files } = ProjectEntityHandler.getAllEntitiesFromProject(project)
    const root = docs.find(d => String(d.doc._id) === String(project.rootDoc_id))
    return text({
      name: project.name,
      rootDoc: root?.path?.replace(/^\//, '') || null,
      docs: docs.map(d => d.path.replace(/^\//, '')).sort(),
      files: files.map(f => f.path.replace(/^\//, '')).sort(),
    })
  },

  async read_file(userId, { project_id: projectId, path }) {
    await ensureRead(userId, projectId)
    const p = normPath(path)
    const content = await readDoc(projectId, p)
    if (content != null) return text(content)
    const project = await ProjectGetter.promises.getProject(projectId, { rootFolder: 1, 'overleaf.history.id': 1 })
    const { files } = ProjectEntityHandler.getAllEntitiesFromProject(project)
    const file = files.find(f => f.path === p)
    if (!file) throw new ToolError(`파일이 없습니다: ${path}`)
    const mime = IMAGE_TYPES[Path.extname(p).toLowerCase()]
    if (!mime) return text(`글이 아닌 파일입니다 (${Path.extname(p) || '확장자 없음'}). 그림은 png·jpg 만 읽을 수 있습니다.`)
    const res = await fetch(HistoryManager.getFilestoreBlobURL(project.overleaf.history.id, file.file.hash))
    if (!res.ok) throw new ToolError(`파일을 가져오지 못했습니다 (${res.status})`)
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length > MAX_IMAGE) return text(`그림이 너무 큽니다 (${buf.length} 바이트)`)
    return { content: [{ type: 'image', data: buf.toString('base64'), mimeType: mime }] }
  },

  async write_file(userId, { project_id: projectId, path, content }) {
    await ensureWrite(userId, projectId)
    if (typeof content !== 'string') throw new ToolError('content 는 글이어야 합니다')
    const p = normPath(path)
    await writeDoc(userId, projectId, p, content)
    return text(`${p.slice(1)} 를 썼습니다 (${content.split('\n').length}줄).`)
  },

  async edit_file(userId, { project_id: projectId, path, old_string: from, new_string: to, replace_all: all }) {
    await ensureWrite(userId, projectId)
    const p = normPath(path)
    if (typeof from !== 'string' || !from || typeof to !== 'string') throw new ToolError('old_string, new_string 이 필요합니다')
    const cur = await readDoc(projectId, p)
    if (cur == null) throw new ToolError(`글 문서가 없습니다: ${path}`)
    const count = cur.split(from).length - 1
    if (!count) throw new ToolError('old_string 을 파일에서 찾지 못했습니다 (공백·줄바꿈까지 같아야 합니다)')
    if (count > 1 && !all) throw new ToolError(`old_string 이 ${count}곳에 있습니다. 더 길게 주거나 replace_all 을 쓰세요`)
    const next = all ? cur.split(from).join(to) : cur.replace(from, () => to)
    await writeDoc(userId, projectId, p, next)
    return text(`${p.slice(1)}: ${all ? count : 1}곳을 바꿨습니다.`)
  },

  async compile(userId, { project_id: projectId, full_log: fullLog }) {
    await ensureRead(userId, projectId)
    const result = await CompileManager.promises.compile(projectId, userId, {})
    const files = result.outputFiles || []
    const out = { status: result.status }
    if (result.validationProblems) out.validationProblems = result.validationProblems
    const logFile = files.find(f => f.path === 'output.log')
    if (logFile) {
      try {
        const res = await fetch(`${Settings.apis.clsi.url}${logFile.url}`)
        const log = res.ok ? await res.text() : ''
        Object.assign(out, summarizeLog(log))
        if (fullLog) out.log = log.slice(-20000)
      } catch (err) {
        logger.warn({ err, projectId }, 'paper-mcp: log fetch failed')
      }
    }
    const pdf = files.find(f => f.path === 'output.pdf')
    if (pdf) out.pdf = `${Settings.siteUrl}/project/${projectId}/build/${pdf.build}/output/output.pdf`
    if (files.some(f => f.path === 'output-ko.pdf')) {
      out.koreanPdf = `${Settings.siteUrl}/project/${projectId}/build/${pdf?.build}/output/output-ko.pdf`
    }
    return text(out)
  },

  async get_reading(userId, { project_id: projectId, query }) {
    await ensureRead(userId, projectId)
    const content = await readDoc(projectId, '/reading.md')
    if (content == null) return text('해석 파일(reading.md)이 아직 없습니다. 편집기에서 프로젝트를 열면 만들어집니다.')
    if (!query) return text(content)
    const q = String(query).toLowerCase()
    const blocks = content.split(/\n(?=> )/).filter(b => b.startsWith('> ') && b.toLowerCase().includes(q))
    return text(blocks.length ? blocks.join('\n') : `"${query}" 가 든 문장이 없습니다.`)
  },
}

// ---- JSON-RPC ----

async function handleMessage(userId, msg) {
  const { id, method, params } = msg || {}
  const reply = result => ({ jsonrpc: '2.0', id, result })
  const fail = (code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } })
  if (!msg || msg.jsonrpc !== '2.0' || typeof method !== 'string') return fail(-32600, 'Invalid Request')
  if (id === undefined) return null // 알림 (notifications/initialized 등)
  switch (method) {
    case 'initialize':
      return reply({
        protocolVersion: PROTOCOLS.includes(params?.protocolVersion) ? params.protocolVersion : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'overleaf', title: 'Overleaf (논문)', version: '1.0.0' },
        instructions:
          '이 Overleaf 서버의 논문 프로젝트를 읽고 고치고 컴파일한다. 먼저 list_projects 로 project_id 를 얻는다. ' +
          '고칠 때는 read_file 로 최신 내용을 본 뒤 edit_file 을 쓴다. 고친 뒤 compile 로 오류를 확인한다.',
      })
    case 'ping':
      return reply({})
    case 'tools/list':
      return reply({ tools: TOOLS })
    case 'tools/call': {
      const fn = handlers[params?.name]
      if (!fn) return fail(-32602, `없는 도구: ${params?.name}`)
      try {
        return reply(await fn(userId, params.arguments || {}))
      } catch (err) {
        if (!(err instanceof ToolError)) logger.warn({ err, tool: params.name }, 'paper-mcp: tool failed')
        return reply({ content: [{ type: 'text', text: err instanceof ToolError ? err.message : `실패: ${err.message}` }], isError: true })
      }
    }
    default:
      return fail(-32601, `Method not found: ${method}`)
  }
}

async function mcp(req, res) {
  const userId = await userForToken(req.token)
  if (!userId) {
    res.set('WWW-Authenticate', 'Bearer')
    return res.status(401).json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: '토큰이 없거나 잘못되었습니다' } })
  }
  const body = req.body
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map(m => handleMessage(userId, m)))).filter(Boolean)
    return out.length ? res.json(out) : res.sendStatus(202)
  }
  const out = await handleMessage(userId, body)
  return out ? res.json(out) : res.sendStatus(202)
}

function mcpGet(req, res) {
  // 서버가 먼저 보내는 알림은 없다 (SSE 흐름 없음)
  res.set('Allow', 'POST').sendStatus(405)
}

// ---- 토큰 페이지 ----

async function tokenPage(req, res, token = null) {
  const userId = SessionManager.getLoggedInUserId(req.session)
  const user = await db.users.findOne({ _id: new ObjectId(userId) }, { projection: { paperMcpTokens: 1 } })
  res.render(Path.join(import.meta.dirname, '../views/mcp'), {
    title: 'Claude 연결 (MCP)',
    mcpUrl: `${Settings.siteUrl}/mcp`,
    token,
    tokens: (user?.paperMcpTokens || []).map(t => ({ label: t.label, createdAt: t.createdAt })),
  })
}

async function newToken(req, res) {
  const userId = SessionManager.getLoggedInUserId(req.session)
  const token = await createToken(userId, req.body?.label || 'Claude')
  await tokenPage(req, res, token)
}

async function revokeTokens(req, res) {
  const userId = SessionManager.getLoggedInUserId(req.session)
  await db.users.updateOne({ _id: new ObjectId(userId) }, { $unset: { paperMcpTokens: 1 } })
  res.redirect('/paper/mcp')
}

export default { mcp, mcpGet, tokenPage: (req, res) => tokenPage(req, res), newToken, revokeTokens }
