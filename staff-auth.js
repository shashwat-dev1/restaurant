import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { fail } from './domain.js'

const derive = promisify(scrypt)
const digest = value => createHash('sha256').update(value).digest('hex')
export const roles = ['owner', 'manager', 'kitchen', 'cashier', 'waiter']
export const usernamePattern = /^[a-z0-9][a-z0-9_-]{2,39}$/
export const passwordRecord = async password => {
  const salt = randomBytes(24).toString('hex')
  const hash = (await derive(password, salt, 64)).toString('hex')
  return { salt, hash }
}
const lifetime = 8 * 60 * 60 * 1000
const cookie = (value, age) => 'terrace_staff=' + value + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + age +
  (process.env.VERCEL || process.env.NODE_ENV === 'production' ? '; Secure' : '')
const sessionRef = (db, req) => {
  const value = /(?:^|;\s*)terrace_staff=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie ?? '')?.[1]
  return value ? db.doc('staffSessions/' + digest(value)) : null
}
export async function staffFor(db, req, allowed = roles) {
  const session = (await sessionRef(db, req)?.get())?.data()
  if (!session || session.expiresAt.toMillis() <= Date.now()) fail('Sign in to continue.', 401)
  const user = (await db.doc('staffUsers/' + session.username).get()).data()
  if (!user?.active || user.hash !== session.passwordHash) fail('Sign in to continue.', 401)
  if (!allowed.includes(user.role)) fail('You do not have access to this portal.', 403)
  return { username:session.username, role:user.role }
}
export async function login(db, req, res, body) {
  const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : ''
  const password = body.password
  if (!usernamePattern.test(username) || typeof password !== 'string' || password.length > 128) fail('Invalid username or password.', 401)
  const window = Math.floor(Date.now() / (15 * 60 * 1000))
  const ip = req.headers['x-real-ip'] ?? req.socket?.remoteAddress ?? 'unknown'
  const limits = [db.doc('staffRate/' + digest(ip + ':' + window)), db.doc('staffRate/' + digest(username + ':' + window))]
  await db.runTransaction(async tx => {
    const attempts = await tx.getAll(...limits)
    if (attempts.some(row => (row.data()?.count ?? 0) >= 12)) fail('Too many attempts. Try again later.', 429)
    attempts.forEach(row => tx.set(row.ref, { count:(row.data()?.count ?? 0) + 1, expiresAt:new Date((window + 2) * 15 * 60 * 1000) }))
  })
  const user = (await db.doc('staffUsers/' + username).get()).data()
  const guess = await derive(password, user?.salt ?? 'invalid-user-salt', 64)
  const expected = Buffer.from(user?.hash ?? '00'.repeat(64), 'hex')
  if (!timingSafeEqual(guess, expected) || !user?.active || !roles.includes(user.role)) fail('Invalid username or password.', 401)
  return issueSession(db,res,username,user,lifetime)
}

async function issueSession(db,res,username,user,duration) {
  const token = randomBytes(32).toString('hex')
  await db.doc('staffSessions/' + digest(token)).create({ username, passwordHash:user.hash, expiresAt:new Date(Date.now() + duration) })
  res.setHeader('Set-Cookie', cookie(token, duration / 1000))
  return { username, role:user.role }
}

export async function demoLogin(db,req,res,body) {
  if (process.env.PUBLIC_STAFF_DEMO !== 'true') fail('Demo sign-in is unavailable.',403)
  const demoRoles = { admin:'manager', kitchen:'kitchen', cashier:'cashier', waiter:'waiter' }
  if (!Object.hasOwn(demoRoles,body.portal)) fail('Choose a demo portal.')
  const username = 'demo-' + body.portal
  const now = Date.now()
  const minute = Math.floor(now / 60000)
  const ip = req.headers['x-real-ip'] ?? req.socket?.remoteAddress ?? 'unknown'
  const limit = db.doc('staffRate/' + digest('public-demo:' + ip + ':' + minute))
  const user = await db.runTransaction(async tx => {
    const [attempts, account] = await tx.getAll(limit, db.doc('staffUsers/' + username))
    const count = attempts.get('count') ?? 0
    if (count >= 12) fail('Too many attempts. Try again in a minute.',429)
    const record = account.data()
    if (!record?.active || record.role !== demoRoles[body.portal]) fail('Demo sign-in is unavailable.',403)
    tx.set(limit,{ count:count + 1, expiresAt:new Date((minute + 2) * 60000) })
    return record
  })
  return issueSession(db,res,username,user,60 * 60 * 1000)
}
export async function logout(db, req, res) {
  await sessionRef(db, req)?.delete()
  res.setHeader('Set-Cookie', cookie('', 0))
  return { signedOut:true }
}
