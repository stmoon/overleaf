// 연구실 구성원(노션 '학생 정보' DB)을 프로젝트 목록의 소유자·참여자에 이름·구분·얼굴 사진으로 보인다.
//  - 구성원은 paperPeople 모음에 둔다 (scripts/import-people.mjs 로 넣는다). 사진은 작게 줄여 함께 저장
//  - 전화번호·생년월일·학번 같은 민감한 값은 넣지 않는다 (이름·영문 이름·이메일·구분·사진만)
//  - Overleaf 사용자와는 이메일로, 없으면 한글 이름(성+이름)으로 잇는다
import { getCollectionInternal, ObjectId } from '../../../../app/src/infrastructure/mongodb.mjs'
import { expressify } from '@overleaf/promise-utils'
import SessionManager from '../../../../app/src/Features/Authentication/SessionManager.mjs'

const COLLECTION = 'paperPeople'

/** 이름 비교용: 공백·대소문자 무시 */
export const nameKey = s => String(s || '').replace(/\s+/g, '').toLowerCase()

/** Overleaf 사용자 하나에 맞는 구성원 (이메일 → 이름 순서) */
export function matchPerson(user, people) {
  const emails = new Set(
    [user.email, ...(user.emails || []).map(e => e.email)].filter(Boolean).map(e => e.toLowerCase())
  )
  const byEmail = people.find(p => (p.emails || []).some(e => emails.has(e.toLowerCase())))
  if (byEmail) return byEmail
  const first = user.first_name || ''
  const last = user.last_name || ''
  const names = new Set([nameKey(last + first), nameKey(first + last)].filter(Boolean))
  if (!names.size) return null
  return people.find(p => names.has(nameKey(p.name)) || (p.nameEn && names.has(nameKey(p.nameEn)))) || null
}

const ROLE_ORDER = ['교수', '박사과정', '석사과정', '연구학부생', '인턴연구학부생', '박사졸업생', '석사졸업생', '중도하차']

/** GET /paper/people/projects : 내가 볼 수 있는 프로젝트마다 소유자·참여자, 그리고 사람 정보 */
async function projectsPeople(req, res) {
  const userId = SessionManager.getLoggedInUserId(req.session)
  const uid = new ObjectId(String(userId))
  const projects = await getCollectionInternal('projects')
  const refs = ['collaberator_refs', 'readOnly_refs', 'reviewer_refs']
  const list = await projects
    .find(
      { $or: [{ owner_ref: uid }, ...refs.map(r => ({ [r]: uid })), { tokenAccessReadAndWrite_refs: uid }, { tokenAccessReadOnly_refs: uid }] },
      { projection: { owner_ref: 1, collaberator_refs: 1, readOnly_refs: 1, reviewer_refs: 1 } }
    )
    .toArray()

  const ids = new Set()
  const out = {}
  for (const p of list) {
    const owner = p.owner_ref ? String(p.owner_ref) : null
    const members = []
    for (const r of refs) for (const m of p[r] || []) {
      const id = String(m)
      if (id !== owner && !members.includes(id)) members.push(id)
    }
    if (owner) ids.add(owner)
    members.forEach(m => ids.add(m))
    out[String(p._id)] = { owner, members }
  }

  const users = await (await getCollectionInternal('users'))
    .find(
      { _id: { $in: [...ids].map(i => new ObjectId(i)) } },
      { projection: { email: 1, emails: 1, first_name: 1, last_name: 1 } }
    )
    .toArray()
  const people = await (await getCollectionInternal(COLLECTION))
    .find({}, { projection: { photo: 0 } })
    .toArray()

  const byUser = {}
  for (const u of users) {
    const p = matchPerson(u, people)
    const fallback = [u.last_name, u.first_name].filter(Boolean).join('') || u.email
    byUser[String(u._id)] = {
      name: p?.name || fallback,
      nameEn: p?.nameEn || null,
      role: p?.role || null,
      photo: p?.hasPhoto ? `/paper/people/photo/${p._id}?v=${p.photoVersion || 0}` : null,
      email: u.email,
    }
  }
  // 참여자는 구분 순서(교수 → 박사 → 석사 → 학부)와 이름 순서로
  const rank = id => {
    const r = ROLE_ORDER.indexOf(byUser[id]?.role)
    return r < 0 ? ROLE_ORDER.length : r
  }
  for (const v of Object.values(out)) {
    v.members.sort((a, b) => rank(a) - rank(b) || String(byUser[a]?.name).localeCompare(String(byUser[b]?.name), 'ko'))
  }
  res.json({ projects: out, people: byUser })
}

/** GET /paper/people/photo/:id : 얼굴 사진 (로그인한 사용자만) */
async function photo(req, res) {
  let id
  try {
    id = new ObjectId(String(req.params.id))
  } catch {
    return res.sendStatus(404)
  }
  const doc = await (await getCollectionInternal(COLLECTION)).findOne({ _id: id }, { projection: { photo: 1, photoType: 1 } })
  if (!doc?.photo) return res.sendStatus(404)
  res.set('Content-Type', doc.photoType || 'image/jpeg')
  res.set('Cache-Control', 'private, max-age=604800')
  res.send(Buffer.from(doc.photo.buffer ?? doc.photo))
}

export default {
  projectsPeople: expressify(projectsPeople),
  photo: expressify(photo),
}
