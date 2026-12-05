import { fail, validKey } from './domain.js'

const day = 86400000
const zone = 'Asia/Kolkata'
const calendar = new Intl.DateTimeFormat('en-CA',{ timeZone:zone, year:'numeric',month:'2-digit',day:'2-digit' })
const hourOf = new Intl.DateTimeFormat('en-GB',{timeZone:zone,hour:'2-digit',hourCycle:'h23'})
const asDate = timestamp => calendar.format(timestamp)
const beginning = value => Date.parse(value + 'T00:00:00+05:30')
const rows = snapshot => snapshot.docs.map(doc => ({ ...doc.data(), id:doc.id }))

export async function inventoryReport(db, query) {
  const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value ?? '') && Number.isFinite(beginning(value)) && asDate(beginning(value)) === value
  const startDate = query.get('start')
  const endDate = query.get('end')
  if (!validDate(startDate) || !validDate(endDate)) fail('Choose valid report dates.')
  const start = beginning(startDate)
  const end = beginning(endDate) + day
  if (end <= start || end - start > 31 * day) fail('Choose a date range of up to 31 days.')
  const [items,movements] = await Promise.all([
    db.collection('inventory').get(),
    db.collection('stockMovements').where('at','>=',start).where('at','<',end).orderBy('at').limit(10001).get()
  ])
  if (movements.size > 10000) fail('Choose a shorter date range.',422)
  const totals = new Map(rows(items).map(item => [item.id,{
    id:item.id,name:item.name,unit:item.unit,onHand:item.quantity,reserved:item.reserved ?? 0,
    value:Number.isSafeInteger(item.unitCostPaise) ? item.quantity * item.unitCostPaise : null,
    received:0,consumed:0,wasted:0,adjusted:0
  }]))
  for (const movement of rows(movements)) {
    const item = totals.get(movement.sku)
    if (!item) continue
    if (movement.kind === 'waste') item.wasted -= movement.delta
    else if (movement.orderId && ['preparation started','order','cancelled before preparation'].includes(movement.reason)) item.consumed -= movement.delta
    else if (movement.purchaseId && movement.reason === 'purchase received') item.received += movement.delta
    else if (movement.reason !== 'opening stock' && !movement.orderId) item.adjusted += movement.delta
  }
  return { startDate,endDate,transactions:movements.size,
    ingredients:[...totals.values()].sort((a,b)=>a.name.localeCompare(b.name)) }
}

export async function overview(db, range) {
  const today = beginning(asDate(Date.now()))
  const days = { today:1, yesterday:1, week:7, month:30 }
  if (!Object.hasOwn(days,range)) fail('Choose a reporting period.')
  const end = today + (range === 'yesterday' ? 0 : day)
  const start = end - day * days[range]
  const orders = db.collection('orders')
  const [paid, previous, pending, tables, inventory] = await Promise.all([
    orders.where('payment.recordedAt','>=',start).where('payment.recordedAt','<',end).limit(5001).get(),
    orders.where('payment.recordedAt','>=',start - day * days[range]).where('payment.recordedAt','<',start).limit(5001).get(),
    orders.where('status','in',['placed','accepted','preparing','ready','served']).count().get(),
    db.collection('tables').get(),
    db.collection('inventory').get()
  ])
  if (paid.size > 5000 || previous.size > 5000) fail('Choose a shorter reporting period.',422)
  const activity = {}
  for (let date = start; date < end; date += day) activity[asDate(date)] = { revenue:0, orders:0 }
  const hours = Array.from({length:24},(_,index) => ({label:String(index).padStart(2,'0') + ':00', revenue:0, orders:0}))
  const methods = {}
  const dishes = Object.create(null)
  let revenue = 0, foodCost = 0, costed = 0, prep = 0, timed = 0
  for (const order of rows(paid)) {
    const amount = order.payment.amount
    revenue += amount
    const bucket = activity[asDate(order.payment.recordedAt)]
    bucket.revenue += amount
    bucket.orders++
    const hour = hours[Number(hourOf.format(order.payment.recordedAt))]
    hour.revenue += amount
    hour.orders++
    for (const tender of order.payment.tenders ?? [order.payment]) {
      methods[tender.method] = (methods[tender.method] ?? 0) + tender.amount
    }
    if (order.items.every(line => Number.isSafeInteger(line.foodCost))) {
      foodCost += order.items.reduce((sum,line) => sum + line.quantity * line.foodCost,0)
      costed++
    }
    for (const line of order.items) {
      const entry = dishes[line.id] ?? { name:line.name, quantity:0, revenue:0 }
      entry.quantity += line.quantity
      entry.revenue += line.price * line.quantity
      dishes[line.id] = entry
    }
    const started = order.events?.find(event => event.status === 'preparing')?.at
    const ready = order.events?.find(event => event.status === 'ready')?.at
    if (started && ready >= started) { prep += ready - started; timed++ }
  }
  const active = rows(tables).filter(table => table.active)
  const lowStock = rows(inventory).filter(item => item.quantity - (item.reserved ?? 0) <= item.low)
    .map(({name,unit,quantity,reserved,low}) => ({ name, unit, available:quantity - (reserved ?? 0), low }))
  return { revenue, previousRevenue:rows(previous).reduce((sum,order) => sum + order.payment.amount,0), paidCount:paid.size,
    averageOrder:paid.size ? Math.round(revenue / paid.size) : 0,
    openOrders:pending.data().count, activeTables:active.length, occupied:active.filter(table => table.sessionUntil > Date.now()).length,
    averagePrepMinutes:timed ? Math.round(prep / timed / 60000) : null, foodCost, costed,
    trend:Object.entries(activity).map(([date,totals]) => ({date,...totals})), hours:hours.filter(entry => entry.orders), methods,
    dishes:Object.values(dishes).sort((a,b) => b.quantity - a.quantity).slice(0,8), lowStock }
}

export async function customerDirectory(db, query) {
  const cursor = query.get('cursor')
  const search = query.get('search')?.trim().slice(0,60)
  let listing = db.collection('customers').orderBy('name')
  if (search) listing = listing.where('name','>=',search).where('name','<=',search + '\uf8ff')
  if (cursor) {
    if (!validKey(cursor)) fail('Invalid customer page.')
    const doc = await db.collection('customers').doc(cursor).get()
    if (!doc.exists) fail('Customer page expired.')
    listing = listing.startAfter(doc)
  }
  const page = rows(await listing.limit(26).get())
  return { customers:page.slice(0,25).map(({id,name,synthetic,contactLabel}) => ({id,name,contact:synthetic ? contactLabel : undefined})),
    cursor:page.length > 25 ? page[24].id : null }
}

export async function customerProfile(db, id) {
  if (!validKey(id)) fail('Invalid customer.')
  const [customer, orders, loyalty, coupons, entries] = await Promise.all([
    db.collection('customers').doc(id).get(),
    db.collection('orders').where('customerId','==',id).limit(2001).get(),
    db.collection('loyaltyAccounts').doc(id).get(),
    db.collection('coupons').where('customerId','==',id).limit(101).get(),
    db.collection('loyaltyLedger').where('customerId','==',id).limit(401).get()
  ])
  if (!customer.exists) fail('Customer not found.',404)
  if (orders.size > 2000) fail('The customer history exceeds the current reporting limit.',422)
  const history = rows(orders).sort((a,b) => b.createdAt - a.createdAt)
  const paid = history.filter(order => order.status === 'paid' && order.payment)
  const spend = paid.reduce((sum,order) => sum + order.payment.amount,0)
  const visits = new Set(paid.map(order => order.sessionId ?? order.id)).size
  const frequency = Object.create(null)
  const categories = Object.create(null)
  for (const order of paid) for (const item of order.items) {
    const entry = frequency[item.id] ?? {name:item.name, count:0}
    entry.count += item.quantity
    frequency[item.id] = entry
    if (item.category) categories[item.category] = (categories[item.category] ?? 0) + item.quantity
  }
  const recently = history.slice(0,25)
  const feedback = recently.length ? await db.getAll(...recently.map(order => db.collection('feedback').doc(order.id))) : []
  const rewards = rows(coupons).sort((a,b) => b.issuedAt - a.issuedAt).slice(0,30)
    .map(({amount,minimum,expiresAt,redeemedAt}) => ({amount,minimum,expiresAt,redeemedAt}))
  return { id, name:customer.get('name'), contact:customer.get('phone') ?? customer.get('contactLabel'), createdAt:customer.get('createdAt'),
    consent:customer.get('marketingConsent') === true, spend, visits, points:loyalty.get('points') ?? 0, totalOrders:history.length,
    averageOrder:paid.length ? Math.round(spend / paid.length) : 0,
    firstVisit:paid.at(-1)?.createdAt ?? null, lastVisit:paid[0]?.createdAt ?? null,
    discounts:paid.reduce((sum,order) => sum + (order.discount ?? 0),0), rewards,
    preferredCategories:Object.entries(categories).sort((a,b) => b[1] - a[1]).slice(0,5),
    pointsHistory:rows(entries).sort((a,b) => b.at - a.at).slice(0,30).map(({points,at}) => ({points,at})),
    feedback:feedback.filter(doc => doc.exists).map(doc => ({ overall:doc.get('overall'), comments:doc.get('comments'), at:doc.get('at') })),
    favourites:Object.values(frequency).sort((a,b) => b.count - a.count).slice(0,5),
    orders:history.slice(0,40).map(({id,table,total,status,createdAt}) => ({id,table,total,status,createdAt})) }
}
