import { fail } from './domain.js'
import { passwordRecord, roles, usernamePattern } from './staff-auth.js'

export async function staffDirectory(db) {
  const result = await db.collection('staffUsers').orderBy('role').limit(150).get()
  return result.docs.map(doc => ({username:doc.id,role:doc.get('role'),active:doc.get('active') === true}))
}

export async function saveStaff(db,body,actor) {
  const username = typeof body.username === 'string' ? body.username.toLowerCase().trim() : ''
  const { role, active, password } = body
  if (!usernamePattern.test(username) || !roles.includes(role) || typeof active !== 'boolean' ||
    (password !== undefined && (typeof password !== 'string' || password.length < 14 || password.length > 128))) fail('Check the account details. Passwords need 14–128 characters.')
  if (username === actor.username && (role !== 'owner' || !active)) fail('You cannot remove your own owner access.',409)
  const record = password ? await passwordRecord(password) : null
  const ref = db.collection('staffUsers').doc(username)
  return db.runTransaction(async tx => {
    const current = await tx.get(ref)
    if (!current.exists && !record) fail('Set an initial password.')
    if (current.get('role') === 'owner' && current.get('active') && (role !== 'owner' || !active)) {
      const owners = await tx.get(db.collection('staffUsers').where('role','==','owner'))
      if (!owners.docs.some(doc => doc.id !== username && doc.get('active'))) fail('Keep at least one active owner.',409)
    }
    const at = Date.now()
    tx.set(ref,{ role,active,...(record ?? {}),updatedAt:at },{merge:true})
    tx.create(db.collection('auditLogs').doc(),{ action:current.exists ? 'staff-updated' : 'staff-created', username, role, active, passwordChanged:Boolean(record), by:actor.username, at })
    return { username, role, active }
  })
}

export async function restaurantDetails(db) {
  const data = (await db.doc('settings/restaurant').get()).data() ?? {}
  return { name:data.name ?? 'The Tasty Terrace', address:data.address ?? '', phone:data.phone ?? '',
    confirmationMinutes:data.confirmationMinutes ?? 5 }
}

export async function saveRestaurant(db,body,actor) {
  const {confirmationMinutes} = body
  const keys = [['name',80],['address',240],['phone',35]]
  const fields = {}
  for (const [key,max] of keys) {
    const value = body[key]
    if (typeof value !== 'string' || value.length > max) fail('Check the restaurant details.')
    fields[key] = value.trim()
  }
  if (!fields.name || !Number.isInteger(confirmationMinutes) || confirmationMinutes < 1 || confirmationMinutes > 60) fail('Enter a restaurant name and valid confirmation estimate.')
  fields.confirmationMinutes = confirmationMinutes
  const batch = db.batch()
  batch.set(db.doc('settings/restaurant'),fields,{merge:true})
  batch.create(db.collection('auditLogs').doc(),{ action:'restaurant-settings', by:actor.username, at:Date.now() })
  await batch.commit()
  return fields
}

export async function recentAudit(db) {
  const snapshot = await db.collection('auditLogs').orderBy('at','desc').limit(75).get()
  return snapshot.docs.map(doc => {
    const {action,by,at,orderId,table,username,item,from,to} = doc.data()
    return { action,by,at,reference:orderId ?? table ?? username ?? item ?? (from && to ? 'Table ' + from + ' to Table ' + to : '') }
  })
}
