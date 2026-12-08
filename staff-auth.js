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
export const demoAccounts = () => process.env.PUBLIC_STAFF_DEMO === 'true'
  ? Object.entries({admin:'owner',manager:'manager',kitchen:'kitchen',cashier:'cashier',waiter:'waiter'})
      .map(([username,role]) => ({username,role,password:username + '-demo'}))
  : []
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
  if (session.demo && !demoAccounts().some(account => account.username === session.username && account.role === user.role)) fail('Sign in to continue.', 401)
  if (!allowed.includes(user.role)) fail('You do not have access to this portal.', 403)
  return { username:session.username, role:user.role, ...(session.demo ? {demo:true} : {}) }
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
  const demo = demoAccounts().some(account => account.username === username && account.role === user?.role && account.password === password)
  if ((!timingSafeEqual(guess, expected) && !demo) || !user?.active || !roles.includes(user.role)) fail('Invalid username or password.', 401)
  const token = randomBytes(32).toString('hex')
  await db.doc('staffSessions/' + digest(token)).create({ username, passwordHash:user.hash, ...(demo ? {demo:true} : {}), expiresAt:new Date(Date.now() + lifetime) })
  res.setHeader('Set-Cookie', cookie(token, lifetime / 1000))
  return { username, role:user.role, ...(demo ? {demo:true} : {}) }
}
export async function logout(db, req, res) {
  await sessionRef(db, req)?.delete()
  res.setHeader('Set-Cookie', cookie('', 0))
  return { signedOut:true }
}
