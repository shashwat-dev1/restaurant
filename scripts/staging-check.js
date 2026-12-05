import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

const origin = process.env.TEST_RESTAURANT_URL ?? 'http://localhost:3090'
const password = process.env.TEST_STAFF_PASSWORD
if (!password || !/^(localhost|127\.0\.0\.1)$/.test(new URL(origin).hostname)) {
  throw new Error('Run against a dedicated local emulator with TEST_STAFF_PASSWORD set.')
}
async function call(action, body, { cookie, access, query = '' } = {}) {
  const response = await fetch(origin + '/api?action=' + action + query,{
    method:body ? 'POST' : 'GET',
    headers:{'Content-Type':'application/json', ...(cookie ? { Cookie:cookie } : {}), ...(access ? { Authorization:'Bearer ' + access } : {})},
    body:body ? JSON.stringify(body) : undefined
  })
  return { status:response.status, data:await response.json(), cookie:response.headers.get('set-cookie')?.split(';')[0] }
}
for (const page of ['/','/menu','/cart','/order/test','/games','/admin','/admin/login','/kitchen','/cashier','/waiter']) {
  const response = await fetch(origin + page)
  assert.equal(response.status,200,page)
  const html = await response.text()
  assert.equal(html.includes('staffForm'),['/admin','/admin/login','/kitchen','/cashier','/waiter'].includes(page),page)
}
assert.equal((await call('staff')).status,401)
assert.equal((await call('login',{username:'owner',password:'wrong'})).status,401)
const owners = await call('login',{username:'owner',password})
const kitchen = await call('login',{username:'kitchen',password})
const waiter = await call('login',{username:'waiter',password})
const cashier = await call('login',{username:'cashier',password})
for (const result of [owners,kitchen,waiter,cashier]) assert.equal(result.status,200,JSON.stringify(result.data))
const as = user => ({cookie:user.cookie})
assert.equal((await call('staff',null,as(kitchen))).status,403)
const table = process.env.TEST_TABLE ?? '14'
const created = await call('changeTable',{id:table,operation:'create'},as(owners))
assert.equal(created.status,200,JSON.stringify(created.data))
assert.match(created.data.png,/^data:image\/png;base64,/)
const { initializeApp } = await import('firebase-admin/app')
const { getFirestore } = await import('firebase-admin/firestore')
if (!process.env.FIRESTORE_EMULATOR_HOST?.startsWith('127.0.0.1:') || !process.env.GCLOUD_PROJECT?.startsWith('demo-')) throw new Error('Dedicated emulator required.')
initializeApp({projectId:process.env.GCLOUD_PROJECT})
const db = getFirestore()
const token = new URL(created.data.url).searchParams.get('token')
const tableQuery = '&table=' + table + '&token=' + token
assert.equal((await call('table',null,{query:tableQuery})).status,409)
assert.equal((await call('changeTable',{id:table,operation:'open'},as(waiter))).status,200)
const state = await call('table',null,{query:tableQuery})
assert.equal(state.data.name,'Table ' + table)
assert.equal((await call('table',null,{query:'&table=' + table + '&token=wrong'})).status,403)
const stock = db.doc('inventory/paneer')
await stock.update({quantity:150})
const purchase = {table,token,session:state.data.session,phone:'9123456789',name:'Test guest',total:27900,lines:{'paneer-tikka':1}}
const batch = await Promise.all([1,2].map(() => call('place',{...purchase,request:randomUUID()})))
assert.deepEqual(batch.map(x => x.status).sort(),[200,409])
const order = batch.find(x => x.status === 200).data
assert.deepEqual((await call('place',{...purchase,request:order.id})).data,order)
assert.equal((await stock.get()).get('quantity'),150)
assert.equal((await stock.get()).get('reserved'),150)
const query = '&id=' + order.id
assert.equal((await call('track',null,{query})).status,404)
assert.equal((await call('track',null,{query,access:order.access})).data.status,'placed')
assert.equal((await call('changeTable',{id:table,operation:'close'},as(waiter))).status,409)
assert.equal((await call('advance',{id:order.id,from:'placed',to:'accepted'},as(waiter))).status,403)
assert.equal((await call('updateEstimate',{id:order.id,minutes:20},as(kitchen))).status,200)
for (const [from,to,staff] of [['placed','accepted',kitchen],['accepted','preparing',kitchen],['preparing','ready',kitchen],['ready','served',waiter]]) {
  assert.equal((await call('advance',{id:order.id,from,to},as(staff))).status,200)
}
assert.equal((await stock.get()).get('quantity'),0)
assert.equal((await stock.get()).get('reserved'),0)
assert.equal((await call('requestService',{id:order.id,kind:'bill'},{access:order.access})).status,200)
assert.equal((await call('feedback',{id:order.id,food:5,service:4,overall:5,comments:''},{access:order.access})).status,200)
assert.equal((await call('advance',{id:order.id,from:'served',to:'paid',method:'upi'},as(cashier))).status,200)
assert.equal((await call('advance',{id:order.id,from:'served',to:'paid',method:'upi'},as(cashier))).status,409)
assert.equal((await call('changeTable',{id:table,operation:'close'},as(waiter))).status,200)
assert.equal((await call('place',{...purchase,request:randomUUID()})).status,409)
const date = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())
const report = await call('salesReport',null,{...as(owners),query:'&start=' + date + '&end=' + date})
assert.equal(report.status,200,JSON.stringify(report.data))
assert.ok(report.data.orders.some(row => row.id === order.id && row.total === 27900))
await stock.update({quantity:150})
assert.equal((await call('changeTable',{id:table,operation:'open'},as(waiter))).status,200)
const reopened = await call('table',null,{query:tableQuery})
assert.notEqual(reopened.data.session,state.data.session)
assert.equal((await call('place',{...purchase,request:randomUUID()})).status,409)
const cancelled = await call('place',{...purchase,session:reopened.data.session,request:randomUUID()})
assert.equal(cancelled.status,200)
const cancel = {id:cancelled.data.id,from:'placed',to:'cancelled',reason:'Guest asked to cancel'}
const cancels = await Promise.all([1,2].map(() => call('advance',cancel,as(kitchen))))
assert.deepEqual(cancels.map(result => result.status).sort(),[200,409])
assert.equal((await stock.get()).get('quantity'),150)
assert.equal((await stock.get()).get('reserved'),0)
assert.equal((await call('logout',{},as(owners))).status,200)
assert.equal((await call('staff',null,as(owners))).status,401)
console.log('Staging integration passed: public and staff routes, roles, QR validation, last portion, idempotency, tracking, preparation, service, payment, and table reset.')
