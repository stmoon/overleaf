// Claude·ChatGPT 가 이 Overleaf 에 바로 붙는 MCP 서버 (Streamable HTTP, JSON 응답).
//  - 주소: POST /mcp
//  - 인증: Authorization: Bearer <토큰>
//      · olmcp_… 개인 토큰 (/paper/mcp 에서 만든다, Claude Code·Desktop 용)
//      · OAuth 2.1 접근 토큰 (claude.ai·ChatGPT 커넥터가 McpOAuth.mjs 의 동의 화면을 거쳐 받는다)
//  - 도구: 링크 → 프로젝트, 목차(절 번호·P 번호), 문단 읽기·바꾸기(원문 확인), PDF 쪽 → 문단, 파일 읽기·쓰기, 컴파일
//  - 권한: 토큰 주인이 소유했거나 초대(공유)받은 프로젝트만. 링크 공유·공개 프로젝트로 얻은 접근은 MCP 에서 쓰지 않는다.
//    읽기 전용·검토 권한이면 쓰기 도구가 거절된다. 사이트 관리자(isAdmin)는 모든 프로젝트를 다룰 수 있다
import Crypto from 'node:crypto'
import Path from 'node:path'
import logger from '@overleaf/logger'
import Settings from '@overleaf/settings'
import { db, getCollectionInternal, ObjectId } from '../../../../app/src/infrastructure/mongodb.mjs'
import SessionManager from '../../../../app/src/Features/Authentication/SessionManager.mjs'
import AuthorizationManager from '../../../../app/src/Features/Authorization/AuthorizationManager.mjs'
import CollaboratorsGetter from '../../../../app/src/Features/Collaborators/CollaboratorsGetter.mjs'
import ProjectGetter from '../../../../app/src/Features/Project/ProjectGetter.mjs'
import ProjectEntityHandler from '../../../../app/src/Features/Project/ProjectEntityHandler.mjs'
import DocumentUpdaterHandler from '../../../../app/src/Features/DocumentUpdater/DocumentUpdaterHandler.mjs'
import EditorController from '../../../../app/src/Features/Editor/EditorController.mjs'
import EditorRealTimeController from '../../../../app/src/Features/Editor/EditorRealTimeController.mjs'
import CompileManager from '../../../../app/src/Features/Compile/CompileManager.mjs'
import HistoryManager from '../../../../app/src/Features/History/HistoryManager.mjs'
import { buildOutline, normalizeSectionRef, paragraphsInSection } from './PaperOutline.mjs'
import { BINARY_TYPES, contentMatches, decodeBase64, fetchPublic, MAX_UPLOAD, withTempFile } from './McpFiles.mjs'
import { connectedApps, oauthUserForToken, publicBase, revokeUserGrants } from './McpOAuth.mjs'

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
  if (!token) return null
  if (token.startsWith('olmcp_at_')) return await oauthUserForToken(token)
  if (!token.startsWith('olmcp_')) return null
  const user = await db.users.findOne({ 'paperMcpTokens.hash': hash(token) }, { projection: { _id: 1 } })
  return user ? user._id.toString() : null
}

/** 프로젝트 id 또는 링크(https://…/project/<id>…) → id */
export function projectIdOf(value) {
  const s = String(value ?? '').trim()
  const m = s.match(/\/project\/([0-9a-f]{24})(?:[/?#]|$)/i) || s.match(/^([0-9a-f]{24})$/i)
  return m ? m[1].toLowerCase() : s
}

// ---- 도구 ----

class ToolError extends Error {}

const normPath = p => {
  const s = `/${String(p || '').replace(/^\/+/, '')}`
  if (s === '/' || s.split('/').includes('..')) throw new ToolError(`잘못된 경로: ${p}`)
  return s
}

/**
 * MCP 에서의 권한: 'owner' | 'readAndWrite' | 'review' | 'readOnly' | null
 *  - 관리자는 모든 프로젝트에 owner
 *  - 그 밖에는 소유자이거나 초대받은 협업자일 때만. 링크 공유(토큰)·공개 설정으로 얻은 접근은 인정하지 않는다
 */
export async function mcpPrivilege(userId, projectId) {
  if (await AuthorizationManager.promises.isUserSiteAdmin(userId)) return 'owner'
  let access
  try {
    access = await CollaboratorsGetter.promises.getProjectAccess(projectId)
  } catch {
    return null
  }
  if (access.isUserTokenMember(userId)) return null
  const level = access.privilegeLevelForUser(userId)
  return level && level !== 'none' ? level : null
}

const WRITE_LEVELS = new Set(['owner', 'readAndWrite'])

async function ensureRead(userId, projectId) {
  if (!ObjectId.isValid(projectId)) throw new ToolError('project_id 가 올바르지 않습니다')
  const level = await mcpPrivilege(userId, projectId)
  if (!level) throw new ToolError('이 프로젝트를 볼 권한이 없습니다 (내가 소유했거나 초대받은 프로젝트만 다룰 수 있습니다)')
  return level
}

async function ensureWrite(userId, projectId) {
  const level = await ensureRead(userId, projectId)
  if (!WRITE_LEVELS.has(level)) throw new ToolError('이 프로젝트를 고칠 권한이 없습니다 (읽기 전용)')
  return level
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
  notifyChanged(projectId, path)
}

/** 프로젝트를 열어 둔 편집기에 알린다 → 편집기가 다시 컴파일해 바뀐 PDF 를 보인다 */
function notifyChanged(projectId, path) {
  try {
    EditorRealTimeController.emitToRoom(projectId, 'paper-mcp-changed', { path })
  } catch (err) {
    logger.warn({ err, projectId }, 'paper-mcp: notify failed')
  }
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

const pid = {
  type: 'string',
  description: 'Overleaf 프로젝트 id 또는 프로젝트 링크 (https://…/project/<id>). 사용자가 붙인 링크를 그대로 넣어도 된다',
}
const paraAddr = {
  section: { type: 'string', description: '절 번호 (예: "3.2", "A") 또는 절 제목. get_outline 의 section' },
  p: {
    type: 'integer',
    description:
      '문단 번호 P. 편집기·PDF 문단 왼쪽에 보이는 P 번호(논문 전체에서 이어 센다, \\input 파일 포함)와 같다. section 과 함께 주면: 그 절 안에 그 P 번호 문단이 있으면 그것, 없으면 절 안 몇째 문단',
  },
  local: { type: 'integer', description: '절 안에서 몇째 문단 (1부터). section 과 함께' },
  file: { type: 'string', description: '파일 경로 (예: sections/intro.tex). 보통 필요 없다 (P 는 논문 전체에서 하나뿐). 주면 그 파일 안에서만 찾는다' },
}
const fpath = { type: 'string', description: '프로젝트 안 파일 경로, 예: main.tex, sections/intro.tex' }

export const TOOLS = [
  {
    name: 'resolve_project_url',
    description:
      '사용자가 붙인 Overleaf 프로젝트 링크로 프로젝트를 찾는다: id, 이름, 내 권한(읽기/편집), 루트 문서. 링크를 받으면 가장 먼저 부른다.',
    inputSchema: {
      type: 'object',
      properties: { url: { type: 'string', description: 'Overleaf 프로젝트 링크 또는 id' } },
      required: ['url'],
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'get_outline',
    description:
      '논문 목차: 절 번호(1, 3.2, A)·제목과, 문단마다 P 번호(편집기·PDF 에 보이는 번호, 논문 전체에서 이어 센다)·절 안 번호·줄 범위·첫머리. ' +
      '\\input·\\include 파일도 그 자리에서 따라간다. "3.2절 P2" "P5" 같은 지시를 문단으로 바꿀 때 쓴다.',
    inputSchema: {
      type: 'object',
      properties: {
        project_id: pid,
        section: { type: 'string', description: '이 절(하위 절 포함)만 보기 (선택)' },
      },
      required: ['project_id'],
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'read_paragraph',
    description:
      '문단 하나를 읽는다: {section, p} / {section, local} / {p (+file)} 로 지정. 원문(LaTeX 그대로)과 위치(파일, P 번호, 절, 줄)를 준다. ' +
      '고치기 전에 반드시 읽고, 받은 text 를 replace_paragraph 의 original 로 그대로 넘긴다.',
    inputSchema: { type: 'object', properties: { project_id: pid, ...paraAddr }, required: ['project_id'] },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'replace_paragraph',
    description:
      '문단 하나를 새 글로 바꾼다 (그 문단 범위만 바뀌고, 열린 편집기에 바로 보인다). original 에는 read_paragraph 가 준 text 를 그대로 넣는다: ' +
      '그사이 누가 그 문단을 고쳤으면 바꾸지 않고 거절한다(다시 읽고 고칠 것). LaTeX 명령·\\cite·\\ref·수식은 지킨다.',
    inputSchema: {
      type: 'object',
      properties: {
        project_id: pid,
        ...paraAddr,
        original: { type: 'string', description: 'read_paragraph 로 받은 지금 문단 글 (확인용)' },
        new_text: { type: 'string', description: '바꿀 문단 글 (LaTeX). 빈 줄을 넣으면 문단이 나뉜다' },
      },
      required: ['project_id', 'original', 'new_text'],
    },
  },
  {
    name: 'locate_pdf',
    description:
      'PDF 쪽 번호로 그 쪽에 있는 문단들을 읽는 순서대로 찾는다 (컴파일 후 SyncTeX). 각 문단의 파일·P 번호·절·줄을 준다. ' +
      '"5페이지 둘째 문단" → locate_pdf(page=5) 의 2번째. y(쪽 위에서부터 pt, 0~842)를 주면 그 높이의 문단도 따로 알려 준다.',
    inputSchema: {
      type: 'object',
      properties: {
        project_id: pid,
        page: { type: 'integer', description: 'PDF 쪽 번호 (1부터)' },
        y: { type: 'number', description: '쪽 위에서부터의 높이 (pt, 선택)' },
      },
      required: ['project_id', 'page'],
    },
    annotations: { readOnlyHint: true },
  },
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
    name: 'add_file',
    description:
      '그림 같은 파일(png jpg gif pdf eps svg bmp tif webp)을 프로젝트에 넣는다 (같은 경로가 있으면 바꾼다, 폴더도 만든다). ' +
      '내 컴퓨터의 파일은 data·url 없이 부르면 한 번 쓰는 올리기 주소와 curl 명령을 준다: 그 명령으로 파일을 올린다 (base64 로 옮겨 적지 말 것). ' +
      '작은 파일은 data(base64), 공개된 그림은 url(http·https 주소)로 바로 넣을 수도 있다. 최대 20MB. ' +
      '넣은 뒤 원고에 \\includegraphics{경로} 를 넣어야 PDF 에 나온다. 글 문서는 write_file 을 쓴다.',
    inputSchema: {
      type: 'object',
      properties: {
        project_id: pid,
        path: { type: 'string', description: '넣을 경로 (예: figures/result.png). 확장자가 파일 종류와 맞아야 한다' },
        data: { type: 'string', description: '작은 파일 내용 base64 ("data:image/png;base64,..." 도 된다). 큰 파일은 비워 두고 올리기 주소를 받는다' },
        url: { type: 'string', description: '파일을 가져올 공개 주소 (data 대신)' },
      },
      required: ['project_id', 'path'],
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
    // 원고는 바꾸지 않는다 (PDF 만 다시 만든다): ChatGPT 가 매번 허락을 묻지 않게
    annotations: { readOnlyHint: true, idempotentHint: true },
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

// ---- 파일(그림) 넣기 ----

function binaryPath(path) {
  const p = normPath(path)
  const ext = Path.extname(p).toLowerCase()
  if (!BINARY_TYPES.has(ext)) {
    throw new ToolError(`넣을 수 있는 파일은 ${[...BINARY_TYPES].join(' ')} 입니다. 글 문서는 write_file 을 쓰세요`)
  }
  return p
}

/** 검사하고 프로젝트에 넣는다. 넣은 크기(KB) */
async function saveBinary(userId, projectId, p, buf) {
  if (!buf?.length) throw new ToolError('파일이 비어 있습니다')
  if (buf.length > MAX_UPLOAD) throw new ToolError('파일이 너무 큽니다 (20MB 까지)')
  const ext = Path.extname(p).toLowerCase()
  if (!contentMatches(ext, buf)) throw new ToolError(`내용이 ${ext} 파일이 아닙니다 (확장자를 내용에 맞추세요)`)
  if ((await readDoc(projectId, p)) != null) throw new ToolError(`${p.slice(1)} 는 글 문서입니다. 다른 경로를 쓰세요`)
  await withTempFile(buf, fsPath => EditorController.promises.upsertFileWithPath(projectId, p, fsPath, null, SOURCE, userId))
  notifyChanged(projectId, p)
  return Math.round(buf.length / 1024)
}

// 한 번 쓰는 올리기 주소: 모델이 큰 파일을 base64 로 옮겨 적지 않고 curl 로 바로 올리게 한다
const UPLOAD_TTL = 15 * 60 // 초
const sha256 = v => Crypto.createHash('sha256').update(v).digest('hex')
let uploadsIndexed = false
async function uploads() {
  const c = await getCollectionInternal('paperMcpUploads')
  if (!uploadsIndexed) {
    uploadsIndexed = true
    await c.createIndex({ hash: 1 }, { unique: true }).catch(() => {})
    await c.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }).catch(() => {})
  }
  return c
}

async function newUploadLink(userId, projectId, path) {
  const token = Crypto.randomBytes(24).toString('base64url')
  await (await uploads()).insertOne({
    hash: sha256(token),
    userId: new ObjectId(String(userId)),
    projectId: new ObjectId(String(projectId)),
    path,
    expiresAt: new Date(Date.now() + UPLOAD_TTL * 1000),
  })
  const base = (process.env.PAPER_MCP_PUBLIC_URL || publicBase()).replace(/\/$/, '')
  return `${base}/paper/mcp/upload/${token}`
}

/** PUT·POST /paper/mcp/upload/:token (몸통 = 파일 그대로) */
async function upload(req, res) {
  const entry = await (await uploads()).findOneAndDelete({ hash: sha256(String(req.params.token || '')) })
  const found = entry?.value !== undefined ? entry.value : entry // 드라이버 판에 따라 모양이 다르다
  if (!found || found.expiresAt < new Date()) {
    return res.status(404).json({ error: '올리기 주소가 없거나 끝났습니다. add_file 을 다시 불러 새 주소를 받으세요' })
  }
  if (!Buffer.isBuffer(req.body)) {
    return res.status(400).json({ error: '파일을 몸통 그대로 보내세요: curl -T <파일> "<주소>"' })
  }
  try {
    await ensureWrite(found.userId, found.projectId)
    const kb = await saveBinary(found.userId, String(found.projectId), found.path, req.body)
    res.json({ ok: true, path: found.path.slice(1), kb, next: `원고에 \\includegraphics{${found.path.slice(1)}} 를 넣으세요` })
  } catch (err) {
    if (err instanceof ToolError) return res.status(400).json({ error: err.message })
    throw err
  }
}

// ---- 문단 주소 (절 번호·P 번호) ----

const norm = t => String(t ?? '').replace(/\s+/g, ' ').trim()

async function projectOutline(projectId) {
  const project = await ProjectGetter.promises.getProject(projectId, { rootFolder: 1, rootDoc_id: 1, name: 1 })
  const { docs: entities } = ProjectEntityHandler.getAllEntitiesFromProject(project)
  const all = await docsOf(projectId)
  const docs = {}
  for (const [path, doc] of Object.entries(all)) docs[path] = (doc.lines || []).join('\n')
  const root = entities.find(d => String(d.doc._id) === String(project.rootDoc_id))?.path ?? null
  const docIds = Object.fromEntries(entities.map(d => [d.path, String(d.doc._id)]))
  return { project, docs, docIds, root, outline: buildOutline(docs, root) }
}

const brief = (para, preview = 160) => ({
  file: para.file.slice(1),
  p: para.p,
  section: para.section,
  sectionTitle: para.sectionTitle,
  local: para.local,
  lines: `${para.startLine}-${para.endLine}`,
  ...(preview ? { preview: norm(para.text).slice(0, preview) } : {}),
})

/** {section, p, local, file} → 문단 (못 찾으면 ToolError, 무엇으로 찾았는지도) */
export function findParagraph(outline, { section, p, local, file }) {
  const fileKey = file ? normPath(file) : null
  if (section != null && String(section).trim()) {
    const ref = normalizeSectionRef(section)
    let index = outline.sections.findIndex(s => s.number != null && s.number.toLowerCase() === ref.toLowerCase())
    if (index < 0) {
      const t = ref.toLowerCase()
      index = outline.sections.findIndex(s => s.title.toLowerCase() === t)
      if (index < 0) index = outline.sections.findIndex(s => s.title.toLowerCase().includes(t))
    }
    if (index < 0) {
      const list = outline.sections.map(s => `${s.number ?? '-'} ${s.title}`).join(', ')
      throw new ToolError(`"${section}" 절이 없습니다. 있는 절: ${list}`)
    }
    const inSec = paragraphsInSection(outline, index)
    if (!inSec.length) throw new ToolError(`${section} 절에 본문 문단이 없습니다`)
    if (local != null) {
      const hit = inSec[local - 1]
      if (!hit) throw new ToolError(`${section} 절에는 문단이 ${inSec.length}개뿐입니다`)
      return { para: hit, by: `${section} 절의 ${local}째 문단` }
    }
    if (p != null) {
      const label = inSec.find(x => x.p === p && (!fileKey || x.file === fileKey))
      if (label) return { para: label, by: `${section} 절 안의 편집기 번호 P${p}` }
      const hit = inSec[p - 1]
      if (hit) return { para: hit, by: `${section} 절의 ${p}째 문단 (편집기 번호는 P${hit.p})` }
      throw new ToolError(`${section} 절에는 문단이 ${inSec.length}개뿐입니다 (P${p} 없음)`)
    }
    return { para: inSec[0], by: `${section} 절의 첫 문단` }
  }
  if (p == null) throw new ToolError('section 또는 p 가 필요합니다')
  // P 는 논문 전체에서 하나뿐이다
  const hit = outline.paragraphs.find(x => x.p === p)
  if (hit && (!fileKey || hit.file === fileKey)) return { para: hit, by: `P${p} (${hit.file.slice(1)})` }
  if (fileKey) {
    // 예전 방식(파일마다 1부터)으로 file 과 함께 준 번호
    const inFile = outline.paragraphs.find(x => x.file === fileKey && x.fileP === p)
    if (inFile) return { para: inFile, by: `${fileKey.slice(1)} 의 ${p}째 문단 (논문 번호는 P${inFile.p})` }
    throw new ToolError(`${fileKey.slice(1)} 에 P${p} 문단이 없습니다`)
  }
  throw new ToolError(`P${p} 문단이 없습니다 (논문 전체 문단은 P1~P${outline.paragraphs.length})`)
}

/** 컴파일 (바로 앞 컴파일 1초 안이면 잠깐 기다렸다 다시) */
async function compileProject(projectId, userId) {
  for (let i = 0; ; i++) {
    const result = await CompileManager.promises.compile(projectId, userId, {})
    if (result.status !== 'too-recently-compiled' || i >= 3) return result
    await new Promise(resolve => setTimeout(resolve, 1200))
  }
}

/** PDF 쪽 위 점들 → SyncTeX 원고 위치 */
async function syncPoints(projectId, userId, build, clsiServerId, page, points) {
  const out = new Array(points.length).fill(null)
  let next = 0
  const worker = async () => {
    while (next < points.length) {
      const i = next++
      const [h, v] = points[i]
      try {
        const body = await CompileManager.promises.syncTeX(projectId, userId, {
          direction: 'pdf',
          compileFromClsiCache: false,
          validatedOptions: { page, h, v, buildId: build },
          clsiServerId,
        })
        const c = body?.code?.[0]
        if (c?.file && c.line) out[i] = { file: `/${String(c.file).replace(/^(\.\/)+/, '')}`, line: Number(c.line), v }
      } catch {}
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker))
  return out
}

const text = t => ({ content: [{ type: 'text', text: typeof t === 'string' ? t : JSON.stringify(t, null, 2) }] })

const handlers = {
  async resolve_project_url(userId, { url }) {
    const projectId = projectIdOf(url)
    if (!ObjectId.isValid(projectId) || projectId.length !== 24) {
      throw new ToolError('링크에서 프로젝트 id 를 찾지 못했습니다 (…/project/<24자리 id> 모양이어야 합니다)')
    }
    const canWrite = WRITE_LEVELS.has(await ensureRead(userId, projectId))
    const project = await ProjectGetter.promises.getProject(projectId, { rootFolder: 1, rootDoc_id: 1, name: 1 })
    const { docs } = ProjectEntityHandler.getAllEntitiesFromProject(project)
    const root = docs.find(d => String(d.doc._id) === String(project.rootDoc_id))
    return text({
      project_id: projectId,
      name: project.name,
      access: canWrite ? '편집' : '읽기',
      rootDoc: root?.path?.replace(/^\//, '') || null,
      next: '목차는 get_outline, 문단은 read_paragraph 로',
    })
  },

  async get_outline(userId, { project_id: projectId, section }) {
    await ensureRead(userId, projectId)
    const { outline, project, root } = await projectOutline(projectId)
    let paragraphs = outline.paragraphs
    let sections = outline.sections
    if (section) {
      const { para } = findParagraph(outline, { section })
      const index = para.sectionIndex
      paragraphs = paragraphsInSection(outline, index)
      const stop = outline.sections.findIndex((s, i) => i > index && s.level <= outline.sections[index].level)
      sections = outline.sections.slice(index, stop < 0 ? undefined : stop)
    }
    return text({
      name: project.name,
      rootDoc: root?.slice(1) ?? null,
      files: outline.files.map(f => f.slice(1)),
      note: 'p 는 편집기·PDF 에 보이는 문단 번호(논문 전체에서 이어 센다), local 은 절 안 순서, lines 는 파일 줄 범위',
      sections: sections.map(s => ({ section: s.number, title: s.title, file: s.file.slice(1), line: s.line })),
      paragraphs: paragraphs.map(x => brief(x, 100)),
    })
  },

  async read_paragraph(userId, args) {
    await ensureRead(userId, args.project_id)
    const { outline } = await projectOutline(args.project_id)
    const { para, by } = findParagraph(outline, args)
    return text({ ...brief(para, 0), found: by, text: para.text })
  },

  async replace_paragraph(userId, args) {
    const { project_id: projectId, original, new_text: next } = args
    await ensureWrite(userId, projectId)
    if (typeof original !== 'string' || typeof next !== 'string') throw new ToolError('original, new_text 가 필요합니다')
    if (!next.trim()) throw new ToolError('new_text 가 비었습니다 (문단을 지우려면 edit_file 을 쓰세요)')
    const { outline, docIds } = await projectOutline(projectId)
    const { para, by } = findParagraph(outline, args)
    const docId = docIds[para.file]
    if (!docId) throw new ToolError(`문서를 찾지 못했습니다: ${para.file}`)
    // 쓰기 직전에 편집 중인 최신 글(document-updater)을 다시 읽어 원문이 그대로인지 본다
    const live = await DocumentUpdaterHandler.promises.getDocument(projectId, docId, -1)
    const cur = (live.lines || []).join('\n')
    const fresh = buildOutline({ [para.file]: cur }, para.file)
    const again = fresh.paragraphs.find(x => x.file === para.file && x.fileP === para.fileP)
    if (!again || norm(again.text) !== norm(para.text) || norm(para.text) !== norm(original)) {
      throw new ToolError(
        `그 문단이 그사이 바뀌었거나 original 이 지금 글과 다릅니다 (${by}). read_paragraph 로 다시 읽고 고쳐 주세요. 바꾸지 않았습니다.`
      )
    }
    const updated = cur.slice(0, again.from) + next + cur.slice(again.to)
    const check = await DocumentUpdaterHandler.promises.getDocument(projectId, docId, -1)
    if (check.version !== live.version) {
      throw new ToolError('확인하는 동안 문서가 바뀌었습니다. read_paragraph 로 다시 읽고 고쳐 주세요. 바꾸지 않았습니다.')
    }
    await DocumentUpdaterHandler.promises.setDocument(projectId, docId, userId, updated.split('\n'), SOURCE)
    notifyChanged(projectId, para.file)
    return text({
      ok: true,
      changed: `${by} (${para.file.slice(1)} 줄 ${again.startLine}-${again.endLine})`,
      next: '확인하려면 read_paragraph, 오류는 compile',
    })
  },

  async locate_pdf(userId, { project_id: projectId, page, y }) {
    await ensureRead(userId, projectId)
    const pageNo = Number(page)
    if (!Number.isInteger(pageNo) || pageNo < 1) throw new ToolError('page 는 1 이상의 정수입니다')
    const result = await compileProject(projectId, userId)
    const pdf = (result.outputFiles || []).find(f => f.path === 'output.pdf')
    if (!pdf) throw new ToolError(`컴파일에 실패해 PDF 가 없습니다 (${result.status}). compile 로 오류를 보세요`)
    const { outline } = await projectOutline(projectId)
    // 왼쪽 단·오른쪽 단을 위에서 아래로 훑는다 (한 단 논문이면 두 줄이 같은 곳을 가리킨다)
    const points = []
    for (const h of [170, 440]) for (let v = 40; v <= 800; v += 16) points.push([h, v])
    if (y != null) points.push([170, Number(y)], [440, Number(y)])
    const hits = await syncPoints(projectId, userId, pdf.build, result.clsiServerId, pageNo, points)
    const paraOf = hit => hit && outline.paragraphs.find(x => x.file === hit.file && hit.line >= x.startLine && hit.line <= x.endLine)
    const order = []
    const seenParas = new Set()
    hits.slice(0, y != null ? -2 : undefined).forEach(hit => {
      const para = paraOf(hit)
      if (para && !seenParas.has(para)) {
        seenParas.add(para)
        order.push({ ...brief(para, 120), top: hit.v })
      }
    })
    if (!hits.some(Boolean)) throw new ToolError(`${pageNo}쪽에서 원고 위치를 찾지 못했습니다 (쪽 번호가 PDF 범위 안인지 보세요)`)
    const out = {
      page: pageNo,
      note: '읽는 순서(왼쪽 단 위→아래, 다음 오른쪽 단). 쪽 맨 위 문단은 앞쪽에서 이어진 것일 수 있다',
      paragraphs: order.map((x, i) => ({ order: i + 1, ...x })),
    }
    if (y != null) {
      const at = hits.slice(-2).map(paraOf).find(Boolean)
      out.atY = at ? brief(at, 120) : null
    }
    return text(out)
  },

  async list_projects(userId) {
    const all = await ProjectGetter.promises.findAllUsersProjects(userId, 'name lastUpdated archived trashed')
    const access = {
      owned: '소유',
      readAndWrite: '편집',
      review: '검토',
      readOnly: '읽기',
    }
    const out = []
    for (const [kind, list] of Object.entries(all)) {
      if (kind.startsWith('token')) continue // 링크로만 연 프로젝트는 MCP 에서 다루지 않는다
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

  async add_file(userId, { project_id: projectId, path, data, url }) {
    await ensureWrite(userId, projectId)
    const p = binaryPath(path)
    if (data && url) throw new ToolError('data(base64) 와 url 가운데 하나만 주세요')
    if (!data && !url) {
      if ((await readDoc(projectId, p)) != null) throw new ToolError(`${p.slice(1)} 는 글 문서입니다. 다른 경로를 쓰세요`)
      const link = await newUploadLink(userId, projectId, p)
      return text({
        upload_url: link,
        expires_in_minutes: UPLOAD_TTL / 60,
        how: `한 번만 쓸 수 있는 주소입니다. 터미널에서 다음 명령으로 파일을 올리면 ${p.slice(1)} 로 들어갑니다.`,
        command: `curl -sS -T <내 파일 경로> "${link}"`,
        then: `원고에 \\includegraphics{${p.slice(1)}} 를 넣고 compile 로 확인하세요. 터미널을 쓸 수 없으면 사용자에게 편집기 파일 목록에 끌어다 놓아 달라고 하세요.`,
      })
    }
    let buf
    if (data) {
      buf = decodeBase64(data)
      if (!buf) throw new ToolError('data 가 base64 가 아닙니다')
    } else {
      try {
        buf = await fetchPublic(url)
      } catch (err) {
        throw new ToolError(err.message)
      }
    }
    const kb = await saveBinary(userId, projectId, p, buf)
    return text(`${p.slice(1)} 를 넣었습니다 (${kb}KB). 원고에 \\includegraphics{${p.slice(1)}} 로 넣으세요.`)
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
    const result = await compileProject(projectId, userId)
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

// 논문·문서 작성 보조: 사용자는 링크와 "3.2절 P2", "P5", "5페이지 둘째 문단" 같은 말로 문단을 가리킨다
export const INSTRUCTIONS = [
  '이 서버는 Overleaf 의 논문·보고서 원고(LaTeX/Markdown)를 읽고 다듬는 글쓰기 보조용이다.',
  '순서: (1) 사용자가 붙인 링크를 resolve_project_url 에 넣어 프로젝트와 권한을 확인한다 (project_id 자리에 링크를 그대로 넣어도 된다).',
  '(2) get_outline 으로 절 번호(3.2)와 문단 번호(P)를 본다. P 는 편집기·PDF 문단 왼쪽에 보이는 번호이고 \\input 한 장절 파일까지 논문 전체에서 이어 센다.',
  '"3.2절 P2" 는 read_paragraph(section="3.2", p=2), "P5" 는 read_paragraph(p=5), "5페이지 둘째 문단" 은 locate_pdf(page=5) 의 2번째 문단이다.',
  '(3) read_paragraph 로 원문을 읽는다. (4) 고칠 때는 replace_paragraph 에 읽은 text 를 original 로 그대로 넘기고 new_text 에 새 문단을 넣는다.',
  '그 문단만 바뀐다. 그사이 사람이 고쳤으면 거절되니 다시 읽고 고친다.',
  '(5) 고친 뒤 compile 로 LaTeX 오류가 없는지 본다.',
  '고칠 때 지킬 것: \\cite·\\ref·\\label·수식($…$)·LaTeX 명령은 그대로 둔다. 뜻·주장·수치를 바꾸지 않는다. 바꾸기 전에 무엇을 왜 바꾸는지 짧게 보여 주고, 사용자가 확인만 원하면 고치지 않는다.',
  '여러 곳을 크게 고칠 때만 read_file·edit_file·write_file 을 쓴다.',
  '그림을 넣을 때는 add_file 로 파일(base64 또는 공개 주소)을 올리고, 원고에 \\includegraphics 를 넣은 뒤 compile 로 확인한다.',
].join('\n')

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
        instructions: INSTRUCTIONS,
      })
    case 'ping':
      return reply({})
    case 'tools/list':
      return reply({ tools: TOOLS })
    case 'tools/call': {
      const fn = handlers[params?.name]
      if (!fn) return fail(-32602, `없는 도구: ${params?.name}`)
      try {
        const args = { ...(params.arguments || {}) }
        // project_id 자리에 링크를 넣어도 된다
        if (args.project_id != null) args.project_id = projectIdOf(args.project_id)
        return reply(await fn(userId, args))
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
    // OAuth 커넥터(claude.ai·ChatGPT)는 이 주소에서 인증 서버를 찾는다
    res.set('WWW-Authenticate', `Bearer resource_metadata="${publicBase(req)}/.well-known/oauth-protected-resource"`)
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
    publicMcpUrl: process.env.PAPER_MCP_PUBLIC_URL ? `${process.env.PAPER_MCP_PUBLIC_URL.replace(/\/$/, '')}/mcp` : null,
    apps: await connectedApps(userId).catch(() => []),
    token,
    tokens: (user?.paperMcpTokens || []).map(t => ({ label: t.label, createdAt: t.createdAt })),
  })
}

/** GET /paper/mcp/info (편집기 도움말 > Claude 연결): 붙일 MCP 주소들 */
function info(req, res) {
  res.json({
    mcpUrl: `${Settings.siteUrl.replace(/\/$/, '')}/mcp`,
    publicMcpUrl: process.env.PAPER_MCP_PUBLIC_URL ? `${process.env.PAPER_MCP_PUBLIC_URL.replace(/\/$/, '')}/mcp` : null,
    tokenPage: '/paper/mcp',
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
  await revokeUserGrants(userId)
  res.redirect('/paper/mcp')
}

/**
 * GET /project/:Project_id/paper/manuscript (편집기): 원고 글 전체와 루트 문서.
 * 편집기·PDF 가 이것으로 buildOutline 을 똑같이 돌려 논문 전체 문단 번호(P)를 MCP 와 맞춘다.
 */
async function manuscript(req, res) {
  const projectId = req.params.Project_id
  const project = await ProjectGetter.promises.getProject(projectId, { rootFolder: 1, rootDoc_id: 1 })
  const { docs: entities } = ProjectEntityHandler.getAllEntitiesFromProject(project)
  const all = await docsOf(projectId)
  const docs = {}
  // 클래스·스타일 파일은 문단이 없으니 docs 에 넣지 않고 따로 보낸다
  // (Visual 이 제목부·안내문·절 제목·인용 모양을 PDF 처럼 그리려고 읽는다)
  const styles = {}
  for (const [path, doc] of Object.entries(all)) {
    if (/\.(cls|sty)$/i.test(path)) {
      const text = (doc.lines || []).join('\n')
      if (text.length < 400000) styles[path] = text
      continue
    }
    if (/\.(bib|bst|clo|bbx|cbx|def|cfg)$/i.test(path)) continue
    docs[path] = (doc.lines || []).join('\n')
  }
  const root = entities.find(d => String(d.doc._id) === String(project.rootDoc_id))?.path ?? null
  const docIds = Object.fromEntries(entities.filter(d => docs[d.path] != null).map(d => [d.path, String(d.doc._id)]))
  res.json({ root, docs, docIds, styles })
}

export default {
  mcp,
  mcpGet,
  tokenPage: (req, res) => tokenPage(req, res),
  info,
  newToken,
  revokeTokens,
  manuscript: (req, res, next) => manuscript(req, res).catch(next),
  upload: (req, res, next) => upload(req, res).catch(next),
}
