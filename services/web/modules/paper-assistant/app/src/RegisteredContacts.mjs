// 프로젝트 공유 창의 사람 고르기 목록에 이 서버에 등록된 사용자 전원을 넣는다.
// 원래 Overleaf 는 함께 작업한 적이 있는 사람만 보여 주어, 새로 가입한 학생은 이메일을 직접 쳐야 했다.
// (작은 연구실 서버라 전원 목록이 짧다. 본인·가입 전 계정·이미 목록에 있는 사람은 뺀다)
import { getCollectionInternal, ObjectId } from '../../../../app/src/infrastructure/mongodb.mjs'

const LIMIT = 200

export async function registeredContacts(userId, contacts = []) {
  const seen = new Set((contacts || []).map(c => String(c.email || '').toLowerCase()))
  const users = await getCollectionInternal('users')
  const list = await users
    .find(
      { _id: { $ne: new ObjectId(String(userId)) }, holdingAccount: { $ne: true } },
      { projection: { email: 1, first_name: 1, last_name: 1 } }
    )
    .sort({ first_name: 1, email: 1 })
    .limit(LIMIT)
    .toArray()
  return list
    .filter(u => u.email && !seen.has(u.email.toLowerCase()))
    .map(u => ({
      id: u._id.toString(),
      email: u.email,
      first_name: u.first_name || '',
      last_name: u.last_name || '',
      type: 'user',
    }))
}
