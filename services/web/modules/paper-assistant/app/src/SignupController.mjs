// 가입 요청 → 관리자 승인 → 계정 생성
//  - GET/POST /paper/signup: 누구나 가입을 요청한다 (이메일·이름·소속·가입 목적·비밀번호).
//    비밀번호는 bcrypt 해시로만 보관한다 (메일 서버가 없어 승인 뒤 비밀번호 설정 메일을 보낼 수 없으므로)
//  - GET /paper/admin/signups: 사이트 관리자가 요청을 보고 승인·거절한다
//  - 승인하면 그 이메일로 계정을 만들고 요청 때 정한 비밀번호를 그대로 넣는다 → 바로 로그인할 수 있다
import Path from 'node:path'
import logger from '@overleaf/logger'
import { getCollectionInternal, ObjectId } from '../../../../app/src/infrastructure/mongodb.mjs'
import SessionManager from '../../../../app/src/Features/Authentication/SessionManager.mjs'
import AuthenticationManager from '../../../../app/src/Features/Authentication/AuthenticationManager.mjs'
import UserGetter from '../../../../app/src/Features/User/UserGetter.mjs'
import UserRegistrationHandler from '../../../../app/src/Features/User/UserRegistrationHandler.mjs'
import EmailHelper from '../../../../app/src/Features/Helpers/EmailHelper.mjs'
import Crypto from 'node:crypto'
import { expressify } from '@overleaf/promise-utils'

const VIEW = name => Path.join(import.meta.dirname, '../views', name)
const COLLECTION = 'paperSignupRequests'

let indexed = false
async function requests() {
  const c = await getCollectionInternal(COLLECTION)
  if (!indexed) {
    indexed = true
    await c.createIndex({ email: 1, status: 1 }).catch(() => {})
    await c.createIndex({ createdAt: -1 }).catch(() => {})
  }
  return c
}

const clip = (v, n) => String(v ?? '').trim().slice(0, n)

function signupPage(req, res, extra = {}) {
  if (SessionManager.isUserLoggedIn(req.session)) return res.redirect('/project')
  res.render(VIEW('signup'), {
    title: '회원가입',
    form: {},
    error: null,
    done: false,
    ...extra,
  })
}

/** 입력 검사 → 오류 글 (없으면 null) */
function validate(form, password, confirm) {
  if (!form.email || AuthenticationManager.validateEmail(form.email)) return '이메일 주소를 확인해 주세요.'
  if (!form.first_name) return '이름을 적어 주세요.'
  if (!form.affiliation) return '소속을 적어 주세요.'
  if (!form.reason) return '가입 목적을 적어 주세요.'
  if (password !== confirm) return '비밀번호 확인이 같지 않습니다.'
  const bad = AuthenticationManager.validatePassword(password, form.email)
  if (bad) {
    const code = bad.info?.code
    if (code === 'too_short') return '비밀번호는 8자 이상이어야 합니다.'
    if (code === 'too_long') return '비밀번호가 너무 깁니다 (72자 이하).'
    if (code === 'too_similar') return '비밀번호가 이메일 주소와 너무 비슷합니다.'
    return '쓸 수 없는 비밀번호입니다. 다른 비밀번호를 정해 주세요.'
  }
  return null
}

async function submitSignup(req, res) {
  if (SessionManager.isUserLoggedIn(req.session)) return res.redirect('/project')
  const body = req.body || {}
  const form = {
    email: EmailHelper.parseEmail(clip(body.email, 254)) || clip(body.email, 254),
    first_name: clip(body.first_name, 60),
    last_name: clip(body.last_name, 60),
    affiliation: clip(body.affiliation, 120),
    reason: clip(body.reason, 1000),
  }
  const password = String(body.password ?? '')
  const error = validate(form, password, String(body.confirm ?? ''))
  if (error) return signupPage(req, res, { form, error })

  const existing = await UserGetter.promises.getUserByAnyEmail(form.email)
  if (existing && existing.holdingAccount === false) {
    return signupPage(req, res, {
      form,
      error: '이미 가입된 이메일입니다. 로그인하거나 비밀번호 재설정을 이용해 주세요.',
    })
  }
  const hashedPassword = await AuthenticationManager.promises.hashPassword(password)
  const c = await requests()
  // 같은 이메일로 다시 요청하면 기다리는 요청을 새 내용으로 바꾼다
  await c.updateOne(
    { email: form.email, status: 'pending' },
    {
      $set: { ...form, hashedPassword, updatedAt: new Date(), ip: req.ip },
      $setOnInsert: { status: 'pending', createdAt: new Date() },
    },
    { upsert: true }
  )
  logger.info({ email: form.email }, 'paper signup requested')
  signupPage(req, res, { done: true, form: { email: form.email } })
}

async function adminPage(req, res) {
  const c = await requests()
  const pending = await c
    .find({ status: 'pending' }, { projection: { hashedPassword: 0 } })
    .sort({ createdAt: 1 })
    .toArray()
  const recent = await c
    .find({ status: { $ne: 'pending' } }, { projection: { hashedPassword: 0 } })
    .sort({ decidedAt: -1 })
    .limit(30)
    .toArray()
  res.render(VIEW('signup-admin'), {
    title: '가입 승인',
    pending,
    recent,
    message: req.query.msg ? clip(req.query.msg, 200) : null,
  })
}

async function decide(req, res) {
  const adminId = SessionManager.getLoggedInUserId(req.session)
  const id = String(req.params.id || '')
  if (!ObjectId.isValid(id)) return res.redirect('/paper/admin/signups')
  const c = await requests()
  const r = await c.findOne({ _id: new ObjectId(id), status: 'pending' })
  const back = msg => res.redirect(`/paper/admin/signups?msg=${encodeURIComponent(msg)}`)
  if (!r) return back('이미 처리된 요청입니다.')
  const approve = req.body?.decision === 'approve'
  const done = { decidedAt: new Date(), decidedBy: new ObjectId(adminId) }

  if (!approve) {
    await c.updateOne({ _id: r._id }, { $set: { status: 'rejected', ...done }, $unset: { hashedPassword: 1 } })
    logger.info({ email: r.email }, 'paper signup rejected')
    return back(`${r.email} 요청을 거절했습니다.`)
  }

  let user
  try {
    // 임시 비밀번호로 만든 뒤 요청 때 정한 비밀번호(해시)로 바꾼다
    user = await UserRegistrationHandler.promises.registerNewUser({
      email: r.email,
      first_name: r.first_name,
      last_name: r.last_name,
      password: Crypto.randomBytes(24).toString('hex'),
      analyticsId: Crypto.randomUUID(),
    })
  } catch (err) {
    if (err.message === 'EmailAlreadyRegistered') {
      await c.updateOne({ _id: r._id }, { $set: { status: 'duplicate', ...done }, $unset: { hashedPassword: 1 } })
      return back(`${r.email} 은 이미 가입된 이메일입니다.`)
    }
    logger.err({ err, email: r.email }, 'paper signup approve failed')
    return back(`계정을 만들지 못했습니다: ${err.message}`)
  }
  const users = await getCollectionInternal('users')
  await users.updateOne({ _id: user._id }, { $set: { hashedPassword: r.hashedPassword } })
  await c.updateOne(
    { _id: r._id },
    { $set: { status: 'approved', userId: user._id, ...done }, $unset: { hashedPassword: 1 } }
  )
  logger.info({ email: r.email, userId: user._id }, 'paper signup approved')
  back(`${r.email} 계정을 만들었습니다. 요청 때 정한 비밀번호로 로그인할 수 있습니다.`)
}

export default {
  signupPage: (req, res) => signupPage(req, res),
  submitSignup: expressify(submitSignup),
  adminPage: expressify(adminPage),
  decide: expressify(decide),
}
