import { createHash, createHmac } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { initializeApp, cert } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import QRCode from 'qrcode'
import { makeOrder } from '../domain.js'
import { passwordRecord, roles } from '../staff-auth.js'
import { categories, demoMenu, ingredientNames, slug } from './demo-menu.js'

const project = process.env.GCLOUD_PROJECT ?? 'demo-tasty-erp'
const emulator = process.env.FIRESTORE_EMULATOR_HOST
const credential = process.env.FIREBASE_SERVICE_ACCOUNT ? JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT) : null
const importToken = !emulator && process.env.DEMO_IMPORT_ACCESS_TOKEN
if (emulator ? !/^(127\.0\.0\.1|localhost):\d+$/.test(emulator) || !project.startsWith('demo-')
  : process.env.INITIALIZE_PROJECT !== project || (!importToken && credential?.project_id !== project)) {
  throw new Error('Select a loopback emulator or explicitly confirm the live project using INITIALIZE_PROJECT.')
}
const secret = process.env.DEMO_SEED_SECRET
const password = process.env.DEMO_STAFF_PASSWORD
if (!secret || secret.length < 32 || !password || password.length < 14 || password.length > 128) {
  throw new Error('Set DEMO_SEED_SECRET (32+ characters) and DEMO_STAFF_PASSWORD (14–128 characters).')
}
if (!emulator && (!process.env.RESTAURANT_URL || new URL(process.env.RESTAURANT_URL).protocol !== 'https:')) {
  throw new Error('A hosted demo requires its canonical HTTPS RESTAURANT_URL.')
}
if (!importToken) initializeApp({ projectId:project, ...(credential && !emulator ? { credential:cert(credential) } : {}) })
const db = importToken ? null : getFirestore()
const marker = db?.doc('initialData/bootstrap')
const apiRoot = 'projects/' + project + '/databases/(default)/documents'
async function importCall(path,body,acceptable = []) {
  const response = await fetch('https://firestore.googleapis.com/v1/' + apiRoot + path,{
    method:body ? 'POST' : 'GET',
    headers:{ Authorization:'Bearer ' + importToken, 'Content-Type':'application/json' },
    body:body ? JSON.stringify(body) : undefined
  })
  if (!response.ok && !acceptable.includes(response.status)) {
    const detail = await response.json()
    throw new Error('Demo import request failed: ' + response.status + ' ' + (detail.error?.status ?? ''))
  }
  return response.ok ? await response.json() : null
}
function field(value) {
  if (value === null) return { nullValue:null }
  if (typeof value === 'string') return { stringValue:value }
  if (typeof value === 'boolean') return { booleanValue:value }
  if (Number.isSafeInteger(value)) return { integerValue:String(value) }
  if (Array.isArray(value)) return { arrayValue:{ values:value.map(field) } }
  return { mapValue:{ fields:fields(value) } }
}
const fields = data => Object.fromEntries(Object.entries(data).map(([key,value]) => [key,field(value)]))
const document = (path,data) => ({ name:apiRoot + '/' + path, fields:fields(data) })
if (process.argv.includes('--export-initial')) {
  if (!importToken || !process.env.INITIAL_EXPORT_FILE) throw new Error('An operator access token and INITIAL_EXPORT_FILE are required.')
  const found = await importCall('/initialData/bootstrap',null,[404])
  if (!found?.fields.complete.booleanValue) throw new Error('The selected database has no completed initializer.')
  const collections = ['branches','tables','menuCategories','menu','customers','orders','inventory','suppliers','purchases',
    'loyaltyAccounts','loyaltyVisits','loyaltyLedger','coupons','feedback','stockMovements']
  const output = { project, exportedAt:new Date().toISOString(), documents:{} }
  for (const id of collections) {
    const data = await importCall(':runQuery',{ structuredQuery:{
      from:[{ collectionId:id }],
      where:{ fieldFilter:{ field:{fieldPath:'initialBatch'},op:'EQUAL',value:{stringValue:'restaurant-bootstrap-v2'} } }
    } })
    output.documents[id] = data.flatMap(row => row.document ? [row.document] : [])
  }
  await writeFile(resolve(process.env.INITIAL_EXPORT_FILE),JSON.stringify(output),{flag:'wx'})
  console.log('Exported identified opening records. No records were modified.')
  process.exit(0)
}
if (process.argv.includes('--reset')) {
  if (!emulator) throw new Error('Hosted onboarding requires a reviewed backup and explicit record-level authorization.')
  if (importToken) throw new Error('Use a dedicated demo service account or a local emulator for reset.')
  if (process.env.DEMO_RESET_CONFIRM !== project) throw new Error('Confirm the exact demo project in DEMO_RESET_CONFIRM.')
  const markerExists = (await marker.get()).exists
  if (!markerExists) throw new Error('The selected database has no ERP demo marker.')
  const collections = ['branches','tables','menuCategories','menu','customers','orders','inventory','suppliers','purchases',
    'staffUsers','staffSessions','staffRate','settings','loyaltyAccounts','loyaltyVisits','loyaltyLedger','coupons',
    'feedback','stockMovements','auditLogs']
  for (const collection of collections) await db.recursiveDelete(db.collection(collection))
  await marker.delete()
}
const initialMarker = () => ({ anchor:Date.now(), complete:false, version:2, progress:0,
  seedHash:createHash('sha256').update(secret).digest('hex') })
async function hostedMarker() {
  const existing = await importCall('/initialData/bootstrap',null,[404])
  if (existing) return { anchor:Number(existing.fields.anchor.integerValue), complete:existing.fields.complete.booleanValue,
    seedHash:existing.fields.seedHash.stringValue, progress:Number(existing.fields.progress?.integerValue ?? 0) }
  for (const collection of ['menu','tables','orders','customers','inventory','purchases','suppliers','settings','branches']) {
    const listing = await importCall('/' + collection + '?pageSize=1')
    if (listing.documents?.length) throw new Error('Initial data requires an empty ' + collection + ' collection.')
  }
  const data = initialMarker()
  await importCall(':commit',{ writes:[{ update:document('initialData/bootstrap',data),currentDocument:{exists:false} }] })
  return data
}
const markerData = importToken ? await hostedMarker() : await db.runTransaction(async tx => {
  const snapshot = await tx.get(marker)
  if (snapshot.exists) return snapshot.data()
  const data = initialMarker()
  tx.create(marker,data)
  return data
})
if (markerData.seedHash !== createHash('sha256').update(secret).digest('hex')) throw new Error('Use the original seed secret for this demo database.')
const now = markerData.anchor
const day = 86400000
const dishes = demoMenu()
const menu = Object.fromEntries(dishes.map(dish => [dish.id,dish]))
const stock = Object.fromEntries(ingredientNames.map((name,i) => {
  const id = slug(name)
  const unit = /water|milk|cream|stock|oil|syrup|vinegar|sauce/.test(id) && id !== 'ice-cream' ? 'ml' : 'g'
  return [id,{ name, unit, quantity:0, reserved:0, low:1000, unitCostPaise:2 + i % 17 }]
}))
const tokenFor = id => createHmac('sha256',secret).update('table:' + id).digest('hex')
const rows = new Map()
const set = (collection,id,data) => rows.set(collection + '/' + id,data)
const customers = []
const loyalty = { enabled:true, paisePerPoint:10000, visitMilestones:[1,5,10], couponAmount:2500, couponMinimum:20000, validDays:30 }
const accounts = new Map()
const first = ['Aarav','Ishita','Neha','Aditya','Kavya','Meera','Arjun','Nisha','Rahul','Riya','Vikram','Ananya','Dev','Sana','Rohan','Diya','Kabir','Ira','Ved','Tara','Anika','Mehul','Dhruv','Kriti','Anil']
const last = ['Sharma','Iyer','Rao','Gupta','Patel','Das','Nair','Sen','Joshi','Bhat']
for (let i = 0; i < 250; i++) {
  const id = 'sample-customer-' + (i + 1)
  const customer = { id, name:first[i % first.length] + ' ' + last[Math.floor(i / first.length)], contactLabel:'DEMO-' + String(i + 1).padStart(4,'0'), synthetic:true, marketingConsent:false }
  customers.push(customer)
  set('customers',id,customer)
}
set('branches','terrace',{ name:'The Tasty Terrace', currency:'INR', timezone:'Asia/Kolkata', synthetic:true })
set('settings','restaurant',{ name:'The Tasty Terrace', address:'', phone:'', confirmationMinutes:5 })
for (let i = 1; i <= 25; i++) {
  const id = String(i)
  set('tables',id,{ name:'Table ' + i, active:true, seats:i % 3 === 0 ? 6 : 4, tokenHash:createHash('sha256').update(tokenFor(id)).digest('hex'),
    sessionId:i <= 15 ? 'demo-active-' + id : null, sessionUntil:i <= 15 ? now + (emulator ? 1 : 14) * day : 0 })
}
categories.forEach(([name],index) => set('menuCategories',slug(name),{ name, position:index }))
for (const [index,dish] of dishes.entries()) {
  const foodCost = Object.entries(dish.recipe).reduce((sum,[sku,quantity]) => sum + stock[sku].unitCostPaise * quantity,0)
  const { id, ...details } = dish
  const variations = (index < 50 || id === 'paneer-tikka') ? {
    variants:[{ id:'large', name:'Large portion', priceDelta:Math.round(dish.price * 0.45 / 100) * 100,
      recipe:Object.fromEntries(Object.entries(dish.recipe).map(([sku,count]) => [sku,Math.ceil(count / 2)])) }]
  } : {}
  const addons = ['paneer-tikka','paneer-butter-masala','dal-makhani','jeera-rice'].includes(id) ? {
    addons:[{ id:'extra-paneer', name:'Extra paneer', priceDelta:4900, recipe:{paneer:45} }]
  } : {}
  set('menu',id,{ ...details, ...variations, ...addons, foodCost,
    ...(id === 'paneer-tikka' ? { image:'/terrace-food-hero.png' } : {}) })
}
const supplierNames = ['Western Produce','City Dairy','Saffron Pantry','Valley Grains','Fresh Leaf','Orchard Drinks','Grove Baking','Market Spices','Metro Frozen','Pulse Traders','Terrace Disposables','Coastal Oils']
supplierNames.forEach((name,i) => set('suppliers','supplier-' + (i + 1),{ name:name + ' · Demo', synthetic:true }))
const used = Object.create(null)
const intake = Object.create(null)
set('settings','loyalty',loyalty)
for (let i = 0; i < 1515; i++) {
  const active = i >= 1500
  const index = active ? i - 1500 : i
  const table = active ? index + 1 : 1 + i % 25
  const id = 'demo-order-' + (i + 1)
  const customer = customers[i % 250]
  const placed = active ? now - (index + 4) * 60000 : now - (1500 - i) * (180 * day / 1500) - 60 * 60000
  if (!customer.createdAt) customer.createdAt = placed
  const item = dishes[(i * 17 + Math.floor(i / 100)) % dishes.length]
  const side = dishes[(i * 31 + 19) % dishes.length]
  const lines = { [item.id]:1 + i % 3 }
  if (side.id !== item.id) lines[side.id] = 1
  const order = makeOrder(lines,menu)
  for (const line of order.items) {
    line.category = menu[line.id].category
    line.foodCost = rows.get('menu/' + line.id).foodCost
  }
  const stages = ['placed','accepted','preparing','ready','served','paid']
  const last = active ? index % 5 : 5
  const offsets = [0,3,5,24 + i % 12,39 + i % 12,54 + i % 12]
  const events = stages.slice(0,last + 1).map((status,j) => ({ status, at:placed + (active ? j : offsets[j]) * 60000 }))
  const status = stages[last]
  const method = ['upi','upi','card','cash'][i % 4]
  const payment = active ? {} : { payment:{ method, amount:order.total, recordedAt:events.at(-1).at, recordedBy:'demo-cashier' } }
  const stockState = last < 2 ? 'reserved' : 'consumed'
  set('orders',id,{ ...order, ...payment, customerId:customer.id, name:customer.name, table:'Table ' + table,
    tableId:String(table), sessionId:active ? 'demo-active-' + table : 'demo-visit-' + i,
    status, events, stockState, createdAt:placed, synthetic:true })
  if (!active) {
    const at = payment.payment.recordedAt
    const points = Math.floor(order.total / loyalty.paisePerPoint)
    const account = accounts.get(customer.id) ?? { points:0, visits:0 }
    account.points += points
    account.visits++
    accounts.set(customer.id,account)
    set('loyaltyLedger',id,{ customerId:customer.id, points, at, amount:order.total })
    const sessionId = 'demo-visit-' + i
    const visitId = createHash('sha256').update(customer.id + ':' + sessionId).digest('hex')
    set('loyaltyVisits',visitId,{ customerId:customer.id, sessionId, at })
    if (i >= 1470) set('coupons',id,{ customerId:customer.id, sessionId, amount:loyalty.couponAmount,
      minimum:loyalty.couponMinimum, expiresAt:at + loyalty.validDays * day, issuedAt:at })
  }
  for (const [sku,amount] of Object.entries(order.ingredients)) {
    if (stockState === 'reserved') stock[sku].reserved += amount
    else used[sku] = (used[sku] ?? 0) + amount
    set('stockMovements',id + '-' + sku,{ sku, orderId:id, at:stockState === 'reserved' ? placed : events[2].at,
      reason:stockState === 'reserved' ? 'checkout reservation' : 'preparation started',
      delta:stockState === 'reserved' ? 0 : -amount, reservedDelta:stockState === 'reserved' ? amount : 0 })
  }
  if (!active && i % 10 === 0) set('feedback',id,{ food:4 + i % 3 % 2, service:4, overall:4 + i % 3 % 2, comments:'', at:events.at(-1).at })
}
for (const [id,summary] of accounts) set('loyaltyAccounts',id,summary)
const ingredients = Object.keys(stock)
for (let i = 0; i < 60; i++) {
  const id = 'purchase-' + (i + 1)
  const at = now - (179 - i * 3) * day
  const sku = ingredients[i]
  const quantity = i % 19 === 0 ? 350 : 2000 + i * 15
  const cost = quantity * stock[sku].unitCostPaise
  set('purchases',id,{ supplierId:'supplier-' + (i % 12 + 1), items:[{ sku, quantity, cost }], total:cost, status:'received', receivedAt:at })
  intake[sku] = quantity
  set('stockMovements',id,{ sku, at, reason:'purchase received', delta:quantity, reservedDelta:0, purchaseId:id })
}
for (const [index,sku] of ingredients.entries()) {
  const item = stock[sku]
  item.quantity = item.reserved + (index % 19 === 0 ? 700 : 9000 + index * 41)
  const opening = item.quantity + (used[sku] ?? 0) - (intake[sku] ?? 0)
  if (opening < 0) throw new Error('Negative opening stock for ' + sku)
  set('inventory',sku,item)
  set('stockMovements','opening-' + sku,{ sku, at:now - 181 * day, reason:'opening stock', delta:opening, reservedDelta:0 })
}
if (!markerData.complete) {
  for (let i = 0; i < 15; i++) {
    const role = roles[i % roles.length]
    const baseName = role === 'owner' ? 'admin' : role
    const username = process.env.INITIAL_STAFF_NAMES === 'standard'
      ? baseName + (i >= roles.length ? '-' + (Math.floor(i / roles.length) + 1) : '')
      : 'demo-' + role + (i >= roles.length ? '-' + (Math.floor(i / roles.length) + 1) : '')
    const rolePassword = i >= roles.length
      ? createHmac('sha256',secret).update('inactive-staff:' + username).digest('base64url')
      : process.env['DEMO_' + role.toUpperCase() + '_PASSWORD'] ?? password
    if (rolePassword.length < 14 || rolePassword.length > 128) throw new Error('Invalid demo role password length.')
    set('staffUsers',username,{ ...(await passwordRecord(rolePassword)), role, active:i < roles.length, synthetic:true })
  }
  const entries = [...rows]
  for (let i = markerData.progress ?? 0; i < entries.length; i += 350) {
    const page = entries.slice(i,i + 350)
    const progress = { ...markerData, progress:i + page.length }
    const tagged = page.map(([path,data]) => [path,{ ...data, initialBatch:'restaurant-bootstrap-v2' }])
    if (importToken) await importCall(':commit',{ writes:[
      ...tagged.map(([path,data]) => ({ update:document(path,data), currentDocument:{exists:false} })),
      { update:document('initialData/bootstrap',progress) }
    ] })
    else {
      const batch = db.batch()
      for (const [path,data] of tagged) batch.create(db.doc(path),data)
      batch.set(marker,progress)
      await batch.commit()
    }
  }
  const finished = { complete:true, finishedAt:Date.now() }
  if (importToken) await importCall(':commit',{ writes:[{ update:document('initialData/bootstrap',{...markerData,progress:entries.length,...finished}) }] })
  else await marker.update(finished)
  console.log('Seeded ' + entries.length + ' documents.')
} else console.log('Initial records already exist. Operational records were preserved.')

const origin = process.env.RESTAURANT_URL ?? 'http://localhost:3090'
const out = resolve(process.env.DEMO_OUTPUT_DIR ?? 'demo-output')
await mkdir(out,{recursive:true})
const url = new URL('/menu',origin)
url.search = new URLSearchParams({ table:'14', token:tokenFor('14') }).toString()
await QRCode.toFile(resolve(out,'table-14.png'),url.href,{width:1200})
await writeFile(resolve(out,'table-14-url.txt'),url.href + '\n')
console.log('Table 14 QR written to ' + out)
