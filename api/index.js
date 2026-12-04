import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { initializeApp, cert, getApps } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { validPhone, validKey, nextStatus, fail, makeOrder } from '../domain.js'

function database() {
  if (!getApps().length) {
    const json = process.env.FIREBASE_SERVICE_ACCOUNT
    initializeApp(json ? { credential:cert(JSON.parse(json)) } : { projectId:process.env.GCLOUD_PROJECT })
  }
  return getFirestore()
}

const hash = value => createHash('sha256').update(value).digest('hex')
const equal = (a, b) => timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)))
function profileId(phone) {
  if (!validPhone(phone)) fail('Enter a 10-digit Indian mobile number starting with 6, 7, 8 or 9.')
  const secret = process.env.PROFILE_SECRET
  if (!secret || secret.length < 32) fail('Customer lookup is unavailable.', 503)
  return createHmac('sha256', secret).update(phone).digest('hex')
}

async function lookup(db, body, req) {
  const id = profileId(body.phone)
  await tableFor(db, body.table)
  const ip = req.headers['x-real-ip'] ?? req.socket.remoteAddress ?? 'unknown'
  const minute = Math.floor(Date.now() / 60000)
  const limit = db.doc('lookupLimits/' + hash(ip + ':' + minute))
  return db.runTransaction(async tx => {
    const [attempts, profile] = await tx.getAll(limit, db.doc('customers/' + id))
    const count = attempts.data()?.count ?? 0
    if (count >= 12) fail('Too many lookups. Try again in a minute.', 429)
    tx.set(limit, { count:count + 1, expiresAt:new Date((minute + 2) * 60000) })
    return { name:profile.data()?.name ?? null }
  })
}

async function tableFor(db, token) {
  if (!validKey(token)) fail('Scan the QR code on your table to continue.')
  const table = (await db.doc('tables/' + token).get()).data()
  if (!table?.active) fail('This table is unavailable.', 409)
  return table
}

async function place(db, body) {
  const customerId = profileId(body.phone)
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  const note = typeof body.note === 'string' ? body.note.trim() : ''
  const lines = body.lines
  if (!Number.isSafeInteger(body.total) || body.total < 0 || !name || name.length > 60 || note.length > 300 || !validKey(body.table) ||
      typeof body.request !== 'string' || !/^[a-f0-9-]{36}$/.test(body.request) ||
      !lines || Array.isArray(lines) || typeof lines !== 'object') fail('Check your checkout details.')
  const entries = Object.entries(lines).sort(([a],[b]) => a.localeCompare(b))
  if (!entries.length || entries.length > 25 || entries.some(([id, qty]) => !validKey(id) || !Number.isInteger(qty) || qty < 1 || qty > 20)) fail('Check the quantities in your cart.')
  const fingerprint = hash(JSON.stringify([body.table, customerId, name, note, body.total, entries]))
  const orderRef = db.doc('orders/' + body.request)
  const profileRef = db.doc('customers/' + customerId)
  return db.runTransaction(async tx => {
    const prior = (await tx.get(orderRef)).data()
    if (prior) {
      if (prior.fingerprint !== fingerprint) fail('This checkout was already submitted with different details.', 409)
      return { id:orderRef.id }
    }
    const [table, customer, ...menu] = await tx.getAll(db.doc('tables/' + body.table), profileRef, ...entries.map(([id]) => db.doc('menu/' + id)))
    if (!table.data()?.active) fail('This table is unavailable.', 409)
    const order = makeOrder(Object.fromEntries(entries), Object.fromEntries(menu.map(doc => [doc.id, doc.data()])))
    if (order.total !== body.total) fail('Menu prices changed. Refresh the menu before ordering.', 409)
    const stockRefs = Object.keys(order.ingredients).map(id => db.doc('inventory/' + id))
    const stock = stockRefs.length ? await tx.getAll(...stockRefs) : []
    for (const doc of stock) {
      const amount = order.ingredients[doc.id]
      if (!doc.exists || doc.data().quantity < amount) fail('A dish has sold out. Refresh the menu.', 409)
      tx.update(doc.ref, { quantity:doc.data().quantity - amount })
      tx.create(db.doc('stockMovements/' + randomUUID()), { sku:doc.id, delta:-amount, orderId:orderRef.id, reason:'order', at:Date.now() })
    }
    if (!customer.exists) tx.create(profileRef, { name, phone:body.phone, createdAt:Date.now() })
    tx.create(orderRef, { ...order, customerId, name:customer.data()?.name ?? name, note, table:table.data().name, fingerprint, status:'placed', createdAt:Date.now(), events:[{ status:'placed', at:Date.now() }] })
    return { id:orderRef.id }
  })
}

async function advance(db, body) {
  if (!validKey(body.id) || typeof body.from !== 'string' || typeof body.to !== 'string') fail('Invalid order.')
  const ref = db.doc('orders/' + body.id)
  return db.runTransaction(async tx => {
    const order = (await tx.get(ref)).data()
    if (!order) fail('Order not found.', 404)
    if (body.from !== order.status) fail('The order changed. Refresh and try again.', 409)
    const cancel = body.to === 'cancelled' && ['placed','accepted','preparing','ready'].includes(order.status)
    if (!cancel && nextStatus[order.status] !== body.to) fail('That order transition is unavailable.', 409)
    const returnStock = cancel && ['placed','accepted'].includes(order.status)
    if (returnStock) {
      const refs = Object.keys(order.ingredients).map(id => db.doc('inventory/' + id))
      const stock = refs.length ? await tx.getAll(...refs) : []
      for (const doc of stock) {
        if (!doc.exists) fail('An inventory item is missing.', 409)
        const delta = order.ingredients[doc.id]
        tx.update(doc.ref, { quantity:doc.data().quantity + delta })
        tx.create(db.doc('stockMovements/' + randomUUID()), { sku:doc.id, delta, orderId:ref.id, reason:'cancelled before preparation', at:Date.now() })
      }
    }
    tx.update(ref, { status:body.to, events:[...order.events, { status:body.to, at:Date.now() }] })
    return { status:body.to }
  })
}

async function adjust(db, body) {
  if (!validKey(body.id) || !validKey(body.request) || !Number.isSafeInteger(body.delta) || !body.delta || Math.abs(body.delta) > 1000000 || typeof body.reason !== 'string' || !body.reason.trim() || body.reason.length > 100) fail('Enter a valid quantity and reason.')
  const ref = db.doc('inventory/' + body.id)
  const movement = db.doc('stockMovements/adjust-' + body.request)
  return db.runTransaction(async tx => {
    const [item, prior] = await tx.getAll(ref, movement)
    if (prior.exists) {
      const previous = prior.data()
      if (previous.sku !== body.id || previous.delta !== body.delta || previous.reason !== body.reason) fail('This adjustment was already submitted.', 409)
      return { quantity:previous.quantity }
    }
    if (!item.exists) fail('Ingredient not found.', 404)
    const quantity = item.data().quantity + body.delta
    if (quantity < 0) fail('This adjustment would make stock negative.', 409)
    tx.update(ref, { quantity })
    tx.create(movement, { sku:ref.id, delta:body.delta, quantity, reason:body.reason, at:Date.now() })
    return { quantity }
  })
}

const rows = snapshot => snapshot.docs.map(doc => ({ ...doc.data(), id:doc.id }))
const summary = ({ id, table, items, total, status, createdAt, events, note, name }) =>
  ({ id, table, items, total, status, createdAt, events, note, name })

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  try {
    const action = new URL(req.url, 'http://localhost').searchParams.get('action')
    const method = ['menu','track','staff'].includes(action) ? 'GET' : 'POST'
    if (req.method !== method) fail('Method not allowed.', 405)
    if (['staff','advance','adjust'].includes(action)) {
      const key = process.env.STAFF_KEY
      if (!key || key.length < 24 || !equal(req.headers.authorization ?? '', 'Bearer ' + key)) fail('Staff access required.', 401)
    }
    const db = database()
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body ?? {}
    if (!body || typeof body !== 'object' || Array.isArray(body)) fail('Invalid request.')
    let result
    switch (action) {
      case 'menu': {
        const [menu, inventory] = await Promise.all([db.collection('menu').get(), db.collection('inventory').get()])
        const stock = Object.fromEntries(rows(inventory).map(item => [item.id,item.quantity]))
        result = {
          menu:rows(menu).map(({recipe, available, ...dish}) => ({ ...dish, available:available && Object.entries(recipe).every(([sku, count]) => (stock[sku] ?? 0) >= count) })),
          links:Object.fromEntries(['INSTAGRAM','FACEBOOK','YOUTUBE','GOOGLE_REVIEW'].map(key => [key, process.env[key + '_URL'] ?? '']))
        }
        break
      }
      case 'lookup': result = await lookup(db, body, req); break
      case 'place': result = await place(db, body); break
      case 'track': {
        const id = new URL(req.url, 'http://localhost').searchParams.get('id')
        if (!validKey(id)) fail('Invalid order.')
        const order = (await db.doc('orders/' + id).get()).data()
        if (!order) fail('Order not found.', 404)
        result = summary({ ...order, id })
        delete result.name
        break
      }
      case 'staff': {
        const [orders, inventory, movements] = await Promise.all([
          db.collection('orders').orderBy('createdAt','desc').limit(100).get(),
          db.collection('inventory').get(),
          db.collection('stockMovements').orderBy('at','desc').limit(50).get()
        ])
        result = { orders:rows(orders).map(summary), inventory:rows(inventory), movements:rows(movements) }
        break
      }
      case 'advance': result = await advance(db, body); break
      case 'adjust': result = await adjust(db, body); break
      default: fail('Not found.', 404)
    }
    res.status(200).json(result)
  } catch (error) {
    if (!error.status) console.error(error.code ?? error.name)
    res.status(error.status ?? 500).json({ error:error.status ? error.message : 'Service temporarily unavailable. Please retry.' })
  }
}
