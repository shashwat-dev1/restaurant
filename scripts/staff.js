import { readFileSync } from 'node:fs'
import { initializeApp, cert } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { passwordRecord, roles, usernamePattern } from '../staff-auth.js'

const [username, role] = process.argv.slice(2)
const password = readFileSync(0, 'utf8').replace(/\r?\n$/, '')
if (!usernamePattern.test(username ?? '') || !roles.includes(role)) throw new Error('Pass a lowercase username and a valid role.')
if (password.length < 14 || password.length > 128) throw new Error('Pass a password of 14–128 characters through stdin.')
const json = process.env.FIREBASE_SERVICE_ACCOUNT
initializeApp(json ? { credential:cert(JSON.parse(json)) } : { projectId:process.env.GCLOUD_PROJECT })
const db = getFirestore()
const user = db.doc('staffUsers/' + username)
const record = await passwordRecord(password)
await db.runTransaction(async transaction => {
  const existing = await transaction.get(user)
  if (existing.exists && existing.data().role !== role) throw new Error('Existing staff role differs.')
  transaction.set(user, { ...record, role, active:true, updatedAt:Date.now() }, { merge:true })
  transaction.create(db.collection('auditLogs').doc(), { action:existing.exists ? 'staff-password-reset' : 'staff-provision', username, role, at:Date.now() })
})
console.log('Staff account configured.')
