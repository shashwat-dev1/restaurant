import { createHash, createHmac, randomUUID, randomBytes, timingSafeEqual } from 'node:crypto'
import { initializeApp, cert, getApps } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import QRCode from 'qrcode'
import { validPhone, validKey, nextStatus, fail, makeOrder } from '../domain.js'
import { demoAccounts, login, logout, staffFor } from '../staff-auth.js'
import { overview, customerDirectory, customerProfile, inventoryReport } from '../reporting.js'
import { purchasing, saveSupplier, receiveStock } from '../purchasing.js'
import { recentAudit, restaurantDetails, saveRestaurant, saveStaff, staffDirectory } from '../administration.js'
import { preparePayment, samePayment } from '../billing.js'
import { signalOperations } from '../operations-sync.js'
import { transferTable } from '../table-transfer.js'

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

function checkTable(doc, token) {
  const table = doc.data()
  if (!table?.active) fail('This table is unavailable.', 409)
  if (table.tokenHash && (!token || (!equal(table.tokenHash, hash(token)) &&
      !(token.startsWith('qr-') && equal(token,tableQrCredential(doc.id,table.tokenHash))) &&
      !(table.sessionId && token.startsWith('manual-') && equal(token,manualCredential(doc.id,table.sessionId)))))) fail('The table confirmation is invalid. Scan its QR or ask staff for the current code.',403)
  if (table.tokenHash && (!table.sessionId || table.sessionUntil <= Date.now())) fail('Ask your waiter to open this table.', 409)
  return table
}

function tableHmac(purpose,id,session) {
  const secret = process.env.PROFILE_SECRET
  if (!secret || secret.length < 32) fail('Manual table entry is unavailable.',503)
  return createHmac('sha256',secret).update(JSON.stringify([purpose,id,session])).digest('hex')
}
const manualCredential = (id,session) => 'manual-' + tableHmac('table-credential',id,session)
const tableCode = (id,session) => String(parseInt(tableHmac('table-code',id,session).slice(0,12),16) % 1000000).padStart(6,'0')

async function confirmTableNumber(db,req,body) {
  if (typeof body.table !== 'string' || !/^[1-9]\d{0,3}$/.test(body.table) ||
      typeof body.code !== 'string' || !/^\d{6}$/.test(body.code)) fail('Enter a table number and the six-digit code from staff.')
  const window = Math.floor(Date.now() / 300000)
  const ip = req.headers['x-real-ip'] ?? req.socket?.remoteAddress ?? 'unknown'
  const limits = [db.doc('tableEntryLimits/' + hash('ip:' + ip + ':' + window)), db.doc('tableEntryLimits/' + hash('table:' + body.table + ':' + window))]
  const tableRef = db.collection('tables').doc(body.table)
  const result = await db.runTransaction(async tx => {
    const [perIp,perTable,doc] = await tx.getAll(...limits,tableRef)
    if ((perIp.get('count') ?? 0) >= 12 || (perTable.get('count') ?? 0) >= 30) fail('Too many attempts. Scan the QR code or try again in a few minutes.',429)
    for (const limit of [perIp,perTable]) tx.set(limit.ref,{count:(limit.get('count') ?? 0) + 1,expiresAt:new Date((window + 2) * 300000)})
    const table = doc.data()
    if (!table?.active || !table.tokenHash || !table.sessionId || table.sessionUntil <= Date.now() ||
        !equal(tableCode(doc.id,table.sessionId),body.code)) return null
    return {table:doc.id,token:manualCredential(doc.id,table.sessionId),session:table.sessionId,name:table.name}
  })
  if (!result) fail('That table number or code didn’t match an open table.',403)
  return result
}

function orderAccess(id, fingerprint) {
  return createHmac('sha256', process.env.PROFILE_SECRET).update('tracking:' + id + ':' + fingerprint).digest('hex')
}

function couponAccess(id) {
  return createHmac('sha256',process.env.PROFILE_SECRET).update('coupon:' + id).digest('hex')
}

async function place(db, body, operator) {
  const customerId = profileId(body.phone)
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  const note = typeof body.note === 'string' ? body.note.trim() : ''
  const lines = body.lines
  if (!Number.isSafeInteger(body.total) || body.total < 0 || !name || name.length > 60 || note.length > 300 || !validKey(body.table) ||
      typeof body.request !== 'string' || !/^[a-f0-9-]{36}$/.test(body.request) ||
      !lines || Array.isArray(lines) || typeof lines !== 'object') fail('Check your checkout details.')
  const entries = Object.entries(lines).sort(([a],[b]) => a.localeCompare(b))
  if (!entries.length || entries.length > 25 || entries.some(([id, qty]) => !validKey(id) || !Number.isInteger(qty) || qty < 1 || qty > 20)) fail('Check the quantities in your cart.')
  if (body.selections !== undefined && (!body.selections || typeof body.selections !== 'object' || Array.isArray(body.selections))) fail('Check your dish options.')
  const selections = Object.fromEntries(Object.entries(body.selections ?? {}).sort(([a],[b]) => a.localeCompare(b)).map(([id,selection]) => {
    if (!entries.some(([item]) => item === id) || !selection || typeof selection !== 'object' || Array.isArray(selection)) fail('Invalid dish options.')
    const { variant = '', addons = [], note = '' } = selection
    if (variant && !validKey(variant) || !Array.isArray(addons) || addons.length > 8 || addons.some(option => !validKey(option)) ||
        new Set(addons).size !== addons.length || typeof note !== 'string' || note.length > 160) fail('Invalid dish options.')
    return [id,{ variant, addons:[...addons].sort(), note:note.trim() }]
  }))
  const coupon = body.coupon
  if (coupon && (!validKey(coupon.id) || typeof coupon.access !== 'string' || typeof body.payable !== 'number')) fail('Invalid offer.')
  const data = [body.table, body.session ?? null, body.token ?? '', customerId, name, note, body.total, entries]
  if (Object.keys(selections).length) data.push(selections)
  if (coupon) data.push(coupon.id,body.payable)
  if (operator) data.push(operator.username)
  const fingerprint = hash(JSON.stringify(data))
  const legacyFingerprint = hash(JSON.stringify([body.table, customerId, name, note, body.total, entries]))
  const orderRef = db.doc('orders/' + body.request)
  const profileRef = db.doc('customers/' + customerId)
  return db.runTransaction(async tx => {
    const prior = (await tx.get(orderRef)).data()
    if (prior) {
      if (prior.fingerprint !== fingerprint && (prior.protectedTracking || prior.fingerprint !== legacyFingerprint)) fail('This checkout was already submitted with different details.', 409)
      return { id:orderRef.id, access:orderAccess(orderRef.id, prior.fingerprint) }
    }
    const [table, customer, ...menu] = await tx.getAll(db.doc('tables/' + body.table), profileRef, ...entries.map(([id]) => db.doc('menu/' + id)))
    const dining = operator ? table.data() : checkTable(table, typeof body.token === 'string' ? body.token : '')
    if (operator && (!dining?.active || !dining.sessionId || dining.sessionUntil <= Date.now())) fail('Open a dining session before taking orders.',409)
    if (dining.tokenHash && dining.sessionId !== body.session) fail('Your dining session changed. Scan the table QR again.', 409)
    const order = makeOrder(Object.fromEntries(entries), Object.fromEntries(menu.map(doc => [doc.id, doc.data()])),selections)
    if (order.total !== body.total) fail('Menu prices changed. Refresh the menu before ordering.', 409)
    if (coupon) {
      const ref = db.collection('coupons').doc(coupon.id)
      const offer = (await tx.get(ref)).data()
      if (!offer?.claimedAt || offer.customerId !== customerId || offer.sessionId === dining.sessionId ||
          offer.expiresAt <= Date.now() || offer.redeemedAt || order.total < offer.minimum ||
          !equal(coupon.access,couponAccess(ref.id))) fail('This offer is unavailable for this order.',409)
      const discount = Math.min(offer.amount,order.total)
      if (body.payable !== order.total - discount) fail('The offer total changed. Review the order again.',409)
      order.subtotal = order.total
      order.discount = discount
      order.total -= discount
      order.couponId = ref.id
    }
    const stockRefs = Object.keys(order.ingredients).map(id => db.doc('inventory/' + id))
    const stock = stockRefs.length ? await tx.getAll(...stockRefs) : []
    const ingredientCost = Object.fromEntries(stock.map(doc => [doc.id,doc.get('unitCostPaise')]))
    const dishById = Object.fromEntries(menu.map(doc => [doc.id,doc.data()]))
    for (const line of order.items) {
      const dish = dishById[line.id]
      line.category = dish.category ?? 'Uncategorised'
      const picked = Object.hasOwn(selections,line.id) ? selections[line.id] : {}
      const options = [...(dish.variants ?? []).filter(option => option.id === picked.variant),
        ...(dish.addons ?? []).filter(option => picked.addons?.includes(option.id))]
      const recipe = [dish.recipe,...options.map(option => option.recipe)].flatMap(Object.entries)
      if (recipe.every(([sku]) => Number.isSafeInteger(ingredientCost[sku]))) {
        line.foodCost = recipe.reduce((sum,[sku,amount]) => sum + ingredientCost[sku] * amount,0)
      }
    }
    if (coupon) tx.update(db.collection('coupons').doc(coupon.id),{ redeemedAt:Date.now(), redeemedOrderId:orderRef.id })
    for (const doc of stock) {
      const amount = order.ingredients[doc.id]
      const reserved = doc.get('reserved') ?? 0
      if (!doc.exists || doc.get('quantity') - reserved < amount) fail('A dish has sold out. Refresh the menu.', 409)
      tx.update(doc.ref, { reserved:reserved + amount })
      tx.create(db.collection('stockMovements').doc(), { sku:doc.id, delta:0, reservedDelta:amount, orderId:orderRef.id, reason:'checkout reservation', at:Date.now() })
    }
    if (!customer.exists) tx.create(profileRef, { name, createdAt:Date.now(),
      phone:body.phone })
    signalOperations(tx,db)
    tx.create(orderRef, { ...order, customerId, name, note, table:dining.name, tableId:table.id, sessionId:dining.sessionId ?? null, fingerprint, protectedTracking:true, stockState:'reserved', status:'placed', createdAt:Date.now(), events:[{ status:'placed', at:Date.now(), ...(operator ? {by:operator.username} : {}) }] })
    return { id:orderRef.id, access:orderAccess(orderRef.id, fingerprint) }
  })
}

const operationalRoles = ['owner', 'manager']
const roleTransitions = { kitchen:['accepted','preparing','ready','cancelled'], waiter:['served'], cashier:['paid'] }
async function advance(db, body, staff) {
  if (!validKey(body.id) || typeof body.from !== 'string' || typeof body.to !== 'string') fail('Invalid order.')
  const ref = db.doc('orders/' + body.id)
  if (!operationalRoles.includes(staff.role) && !roleTransitions[staff.role]?.includes(body.to)) fail('This action is outside your role.', 403)
  const reason = typeof body.reason === 'string' ? body.reason.trim() : ''
  if (body.to === 'cancelled' && (!reason || reason.length > 240)) fail('Enter a cancellation reason.')
  return db.runTransaction(async tx => {
    const order = (await tx.get(ref)).data()
    if (!order) fail('Order not found.', 404)
    const at = Date.now()
    const payment = body.to === 'paid' ? preparePayment(body,order.total,staff.username,at) : null
    if (payment?.request && order.status === 'paid' && order.payment?.request === payment.request) {
      if (!samePayment(order.payment,payment)) fail('That payment was already recorded with different amounts.',409)
      return { status:'paid' }
    }
    if (body.from !== order.status) fail('The order changed. Refresh and try again.', 409)
    const cancel = body.to === 'cancelled' && ['placed','accepted','preparing','ready'].includes(order.status)
    if (cancel && staff.role === 'kitchen' && order.status === 'ready') fail('Ask a manager to cancel a ready order.', 403)
    if (!cancel && nextStatus[order.status] !== body.to) fail('That order transition is unavailable.', 409)
    const beforePreparation = cancel && ['placed','accepted'].includes(order.status)
    const held = order.stockState === 'reserved'
    const consume = held && body.to === 'preparing'
    if (beforePreparation && order.couponId) {
      const couponRef = db.collection('coupons').doc(order.couponId)
      const redeemed = (await tx.get(couponRef)).data()
      if (redeemed?.redeemedOrderId === ref.id) {
        // The actual update follows the ingredient reads below.
        order.releaseCoupon = couponRef
      }
    }
    if (beforePreparation || consume) {
      const refs = Object.keys(order.ingredients).map(id => db.doc('inventory/' + id))
      const stock = refs.length ? await tx.getAll(...refs) : []
      for (const doc of stock) {
        if (!doc.exists) fail('An inventory item is missing.', 409)
        const amount = order.ingredients[doc.id]
        const reserved = doc.get('reserved') ?? 0
        const delta = consume ? -amount : held ? 0 : amount
        if (held && (reserved < amount || doc.get('quantity') < reserved)) fail('Stock reservations require reconciliation.',409)
        tx.update(doc.ref, { quantity:doc.get('quantity') + delta, ...(held ? { reserved:reserved - amount } : {}) })
        tx.create(db.collection('stockMovements').doc(), { sku:doc.id, delta, reservedDelta:held ? -amount : 0, orderId:ref.id, reason:consume ? 'preparation started' : 'cancelled before preparation', at:Date.now() })
      }
    }
    if (order.releaseCoupon) tx.update(order.releaseCoupon,{ redeemedAt:null, redeemedOrderId:null })
    let reward
    if (body.to === 'paid') {
      const policy = (await tx.get(db.doc('settings/loyalty'))).data()
      if (policy?.enabled && order.customerId && order.sessionId) {
        const member = db.collection('loyaltyAccounts').doc(order.customerId)
        const visit = db.collection('loyaltyVisits').doc(hash(order.customerId + ':' + order.sessionId))
        const [account,dining] = await tx.getAll(member,visit)
        const visits = (account.get('visits') ?? 0) + (dining.exists ? 0 : 1)
        const points = Math.floor(order.total / policy.paisePerPoint)
        tx.set(member,{ visits, points:(account.get('points') ?? 0) + points, updatedAt:at },{merge:true})
        if (!dining.exists) tx.create(visit,{ customerId:order.customerId, sessionId:order.sessionId, at })
        tx.create(db.collection('loyaltyLedger').doc(ref.id),{ customerId:order.customerId, points, at, amount:order.total })
        reward = { points }
        if (!dining.exists && policy.visitMilestones.includes(visits) && order.total > 0) {
          const expiresAt = at + policy.validDays * 86400000
          tx.create(db.collection('coupons').doc(ref.id),{ customerId:order.customerId, sessionId:order.sessionId,
            amount:policy.couponAmount, minimum:policy.couponMinimum, expiresAt, issuedAt:at })
          reward.coupon = { amount:policy.couponAmount, minimum:policy.couponMinimum, expiresAt }
        }
      }
    }
    const event = { status:body.to, at, by:staff.username, ...(cancel ? { reason } : {}) }
    signalOperations(tx,db)
    tx.update(ref, { status:body.to, events:[...order.events, event], ...(consume ? { stockState:'consumed' } : beforePreparation && held ? { stockState:'released' } : {}), ...(payment ? { payment } : {}), ...(reward ? { reward } : {}) })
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
    if (quantity < (item.get('reserved') ?? 0)) fail('This adjustment would consume reserved stock.', 409)
    signalOperations(tx,db)
    tx.update(ref, { quantity })
    tx.create(movement, { sku:ref.id, delta:body.delta, quantity, reason:body.reason, at:Date.now() })
    return { quantity }
  })
}

async function reconcileStock(db, body, staff) {
  const { id,request,observed,count } = body
  const kind = body.kind
  const reason = typeof body.reason === 'string' ? body.reason.trim() : ''
  if (!validKey(id) || !validKey(request) || !['waste','recount'].includes(kind) || !reason || reason.length > 160 ||
      !Number.isSafeInteger(count) || count < (kind === 'waste' ? 1 : 0) || count > 10000000 ||
      kind === 'recount' && (!Number.isSafeInteger(observed) || observed < 0)) fail('Check the stock count and reason.')
  const stock = db.collection('inventory').doc(id)
  const movement = db.collection('stockMovements').doc('count-' + request)
  const fingerprint = hash(JSON.stringify([id,kind,observed ?? null,count,reason]))
  return db.runTransaction(async tx => {
    const [item, prior] = await tx.getAll(stock,movement)
    if (prior.exists) {
      if (prior.get('fingerprint') !== fingerprint) fail('That stock record has already been submitted.',409)
      return { quantity:prior.get('quantity') }
    }
    if (!item.exists) fail('Ingredient not found.',404)
    const before = item.get('quantity')
    if (kind === 'recount' && before !== observed) fail('Stock moved since you opened the count. Refresh and recount first.',409)
    const quantity = kind === 'waste' ? before - count : count
    if (quantity < (item.get('reserved') ?? 0)) fail('This adjustment would use reserved stock.',409)
    const at = Date.now()
    signalOperations(tx,db)
    tx.update(stock,{ quantity })
    tx.create(movement,{ sku:id,kind,quantity,before,delta:quantity - before,reason,at,by:staff.username,fingerprint })
    tx.create(db.collection('auditLogs').doc(),{action:kind,item:id,by:staff.username,at})
    return { quantity }
  })
}

async function saveCatalog(db, body, staff) {
  if (!validKey(body.id) || !['menu','inventory'].includes(body.collection)) fail('Enter a valid item code.')
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  if (!name || name.length > 100) fail('Enter an item name.')
  const ref = db.collection(body.collection).doc(body.id)
  await db.runTransaction(async tx => {
    const current = await tx.get(ref)
    let fields
    if (body.collection === 'inventory') {
      if (!['g','ml','unit'].includes(body.unit) || !Number.isSafeInteger(body.low) || body.low < 0) fail('Check the stock unit and minimum.')
      if (current.exists && current.get('unit') !== body.unit) fail('Stock units cannot change after creation.',409)
      fields = { name, unit:body.unit, low:body.low, ...(current.exists ? {} : { quantity:0 }) }
    } else {
      const { category, price, description, image, available, recipe, prepMinutes, dietary, popular, variants, addons } = body
      if (typeof category !== 'string' || !category.trim() || category.length > 60 || !Number.isSafeInteger(price) || price < 0 || price > 10000000 ||
          typeof description !== 'string' || description.length > 400 || typeof image !== 'string' || image.length > 1000 ||
          (image && !image.startsWith('https://') && image !== '/terrace-food-hero.png') || typeof available !== 'boolean' || !recipe || typeof recipe !== 'object' || Array.isArray(recipe)) fail('Check the menu item details.')
      const ingredients = Object.entries(recipe)
      if (!ingredients.length || ingredients.length > 20 || ingredients.some(([id, amount]) => !validKey(id) || !Number.isSafeInteger(amount) || amount < 1 || amount > 1000000)) fail('Enter valid recipe ingredients.')
      const optionIngredients = new Set()
      const options = {}
      for (const [field,values] of [['variants',variants],['addons',addons]]) {
        if (values === undefined) continue
        if (!Array.isArray(values) || values.length > 8) fail('A dish supports up to eight ' + field + '.')
        const ids = new Set()
        options[field] = values.map(option => {
          if (!option || !validKey(option.id) || ids.has(option.id) || typeof option.name !== 'string' || !option.name.trim() || option.name.length > 60 ||
              !Number.isSafeInteger(option.priceDelta) || option.priceDelta < 0 || option.priceDelta > 1000000 ||
              !option.recipe || typeof option.recipe !== 'object' || Array.isArray(option.recipe)) fail('Check the ' + field + ' details.')
          const components = Object.entries(option.recipe)
          if (components.length > 12 || components.some(([sku,count]) => !validKey(sku) || !Number.isSafeInteger(count) || count < 1 || count > 1000000)) fail('Check the option ingredients.')
          ids.add(option.id)
          components.forEach(([sku]) => optionIngredients.add(sku))
          return { id:option.id,name:option.name.trim(),priceDelta:option.priceDelta,recipe:option.recipe }
        })
      }
      const skus = new Set([...ingredients.map(([id]) => id),...optionIngredients])
      const stock = await tx.getAll(...[...skus].map(id => db.collection('inventory').doc(id)))
      if (stock.some(item => !item.exists)) fail('An ingredient code does not exist.')
      if (prepMinutes !== undefined && (!Number.isInteger(prepMinutes) || prepMinutes < 1 || prepMinutes > 180)) fail('Enter a preparation time from 1 to 180 minutes.')
      if (dietary !== undefined && !['vegetarian','vegan','non-vegetarian'].includes(dietary)) fail('Select a dietary classification.')
      fields = { name, category:category.trim(), price, description, image, available, recipe,...options,
        ...(prepMinutes !== undefined ? { prepMinutes } : {}), ...(dietary !== undefined ? { dietary } : {}), ...(typeof popular === 'boolean' ? { popular } : {}) }
    }
    signalOperations(tx,db)
    if (current.exists) tx.update(ref,fields)
    else tx.create(ref,fields)
    tx.create(db.collection('auditLogs').doc(), { action:'saveCatalog', item:ref.path, by:staff.username, at:Date.now() })
  })
  return { id:body.id }
}

async function requestService(db, req, body) {
  if (!validKey(body.id) || !['bill','waiter','water','cutlery'].includes(body.kind)) fail('Invalid service request.')
  const ref = db.collection('orders').doc(body.id)
  return db.runTransaction(async tx => {
    const order = (await tx.get(ref)).data()
    if (!order?.protectedTracking || !equal(req.headers.authorization ?? '', 'Bearer ' + orderAccess(ref.id, order.fingerprint))) fail('Order not found.',404)
    if (!order.sessionId || !order.tableId || ['paid','cancelled'].includes(order.status)) fail('This dining session is closed.',409)
    const table = (await tx.get(db.collection('tables').doc(order.tableId))).data()
    if (table?.sessionId !== order.sessionId || table.sessionUntil <= Date.now()) fail('This dining session is closed.',409)
    if (body.kind === 'bill' && order.status !== 'served') fail('The order must be served before requesting the bill.',409)
    const requests = { ...order.requests }
    if (requests[body.kind]?.open) return { requested:true }
    if (Date.now() - (requests[body.kind]?.at ?? 0) < 60000) fail('Please give our staff a moment.',429)
    requests[body.kind] = { open:true, at:Date.now() }
    signalOperations(tx,db)
    tx.update(ref,{ requests })
    return { requested:true }
  })
}

async function acknowledgeService(db, body, staff) {
  if (!validKey(body.id) || !['waiter','water','cutlery'].includes(body.kind)) fail('Invalid service request.')
  const ref = db.collection('orders').doc(body.id)
  await db.runTransaction(async tx => {
    const order = (await tx.get(ref)).data()
    if (!order?.requests?.[body.kind]?.open) return
    signalOperations(tx,db)
    tx.update(ref,{ ['requests.' + body.kind + '.open']:false })
    tx.create(db.collection('auditLogs').doc(), { action:'acknowledgeService', orderId:ref.id, kind:body.kind, by:staff.username, at:Date.now() })
  })
  return { acknowledged:true }
}

async function updateEstimate(db, body, staff) {
  if (!validKey(body.id) || !Number.isInteger(body.minutes) || body.minutes < 1 || body.minutes > 180) fail('Enter an estimate from 1 to 180 minutes.')
  const ref = db.collection('orders').doc(body.id)
  await db.runTransaction(async tx => {
    const order = (await tx.get(ref)).data()
    if (!order || !['placed','accepted','preparing'].includes(order.status)) fail('This order no longer needs a preparation estimate.',409)
    const at = Date.now()
    signalOperations(tx,db)
    tx.update(ref,{ readyEstimate:at + body.minutes * 60000 })
    tx.create(db.collection('auditLogs').doc(),{ action:'updateEstimate', orderId:ref.id, by:staff.username, minutes:body.minutes, at })
  })
  return { updated:true }
}

async function markItemReady(db, body, staff) {
  if (!validKey(body.id) || !validKey(body.item)) fail('Invalid kitchen ticket item.')
  const ref = db.collection('orders').doc(body.id)
  return db.runTransaction(async tx => {
    const order = (await tx.get(ref)).data()
    if (!order || order.status !== 'preparing') fail('This ticket is no longer in preparation.',409)
    if (!order.items.some(line => line.id === body.item)) fail('Item not found.',404)
    if (order.itemProgress?.[body.item]) return { ready:true }
    const at = Date.now()
    signalOperations(tx,db)
    tx.update(ref,{ itemProgress:{ ...order.itemProgress, [body.item]:{ at, by:staff.username } } })
    return { ready:true }
  })
}

async function submitFeedback(db, req, body) {
  const ratings = [body.food,body.service,body.overall]
  if (!validKey(body.id) || ratings.some(value => !Number.isInteger(value) || value < 1 || value > 5) ||
    typeof body.comments !== 'string' || body.comments.length > 500) fail('Enter ratings from 1 to 5.')
  const ref = db.collection('feedback').doc(body.id)
  await db.runTransaction(async tx => {
    const [ticket, prior] = await tx.getAll(db.collection('orders').doc(body.id),ref)
    const order = ticket.data()
    if (!order?.protectedTracking || !equal(req.headers.authorization ?? '', 'Bearer ' + orderAccess(ticket.id, order.fingerprint))) fail('Order not found.',404)
    if (!['served','paid'].includes(order.status)) fail('Feedback opens after the order is served.',409)
    if (prior.exists) return
    tx.create(ref,{ food:body.food, service:body.service, overall:body.overall, comments:body.comments.trim(), at:Date.now() })
  })
  return { received:true }
}

async function salesReport(db, query) {
  const start = Date.parse((query.get('start') ?? '') + 'T00:00:00+05:30')
  const end = Date.parse((query.get('end') ?? '') + 'T00:00:00+05:30') + 86400000
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > 31 * 86400000) fail('Choose a date range of up to 31 days.')
  const snapshot = await db.collection('orders').where('payment.recordedAt','>=',start).where('payment.recordedAt','<',end).orderBy('payment.recordedAt').limit(2001).get()
  if (snapshot.size > 2000) fail('Choose a shorter date range.',422)
  const entries = rows(snapshot).map(({id,table,total,payment}) => ({
    id,table,total, method:payment.method,at:payment.recordedAt,
    tenders:payment.tenders ?? [{method:payment.method,amount:payment.amount}]
  }))
  return { orders:entries, revenue:entries.reduce((sum, entry) => sum + entry.total,0) }
}

const rows = snapshot => snapshot.docs.map(doc => ({ ...doc.data(), id:doc.id }))
const summary = ({ id, table, items, total, status, createdAt, events, note, name, payment, requests, readyEstimate, reward, discount, subtotal, itemProgress }) =>
  ({ id, table, items, total, status, createdAt, events, note, name, payment, requests, readyEstimate, reward, discount, subtotal, itemProgress })

async function claimCoupon(db, req, body) {
  if (!validKey(body.id)) fail('Invalid order.')
  const ticket = db.collection('orders').doc(body.id)
  const ref = db.collection('coupons').doc(body.id)
  return db.runTransaction(async tx => {
    const [order,coupon] = await tx.getAll(ticket,ref)
    if (!order.get('protectedTracking') || !equal(req.headers.authorization ?? '', 'Bearer ' + orderAccess(ticket.id,order.get('fingerprint')))) fail('Order not found.',404)
    const offer = coupon.data()
    if (!offer || offer.expiresAt <= Date.now() || offer.redeemedAt) fail('This offer has expired or been used.',409)
    if (!offer.claimedAt) tx.update(ref,{ claimedAt:Date.now() })
    return { id:ref.id, access:couponAccess(ref.id), amount:offer.amount, minimum:offer.minimum, expiresAt:offer.expiresAt }
  })
}

async function saveLoyalty(db,body,staff) {
  const { enabled,paisePerPoint,couponAmount,couponMinimum,validDays,visitMilestones } = body
  const bounded = (n,min,max) => Number.isSafeInteger(n) && n >= min && n <= max
  if (typeof enabled !== 'boolean' || !bounded(paisePerPoint,100,10000000) || !bounded(couponAmount,100,1000000) ||
      !bounded(couponMinimum,couponAmount,10000000) || !bounded(validDays,1,365) || !Array.isArray(visitMilestones) ||
      visitMilestones.length > 20 || visitMilestones.some(value => !bounded(value,1,1000))) fail('Check the loyalty rule values.')
  const policy = { enabled,paisePerPoint,couponAmount,couponMinimum,validDays,visitMilestones:[...new Set(visitMilestones)].sort((a,b) => a-b) }
  const batch = db.batch()
  batch.set(db.doc('settings/loyalty'),policy)
  batch.create(db.collection('auditLogs').doc(),{ action:'saveLoyalty', by:staff.username, at:Date.now(), policy })
  await batch.commit()
  return policy
}

async function changeTable(db, body, staff, req) {
  if (typeof body.id !== 'string' || !/^\d{1,4}$/.test(body.id)) fail('Enter a table number from 1 to 9999.')
  if (!Number(body.id) || String(Number(body.id)) !== body.id) fail('Enter a table number from 1 to 9999.')
  const ref = db.doc('tables/' + body.id)
  const action = body.operation
  if (!['create','rotate','open','close','deactivate'].includes(action)) fail('Unknown table action.')
  if (staff.role === 'waiter' && !['open','close'].includes(action)) fail('This action is outside your role.', 403)
  const token = ['create','rotate'].includes(action) ? randomBytes(24).toString('hex') : null
  const minutes = Number(process.env.DINING_SESSION_MINUTES ?? 240)
  if (!Number.isInteger(minutes) || minutes < 15 || minutes > 720) fail('The dining session duration needs configuration.',503)
  const result = await db.runTransaction(async tx => {
    const existing = (await tx.get(ref)).data()
    if (action === 'create' && existing) fail('Table already exists.', 409)
    if (action !== 'create' && !existing) fail('Table not found.', 404)
    if (action === 'open' && !existing.active) fail('Activate the table by generating a new QR code first.', 409)
    if (action === 'open' && existing.sessionUntil > Date.now()) fail('This table already has an open session.', 409)
    if (['open','close','deactivate','rotate'].includes(action) && existing?.sessionId) {
      const orders = await tx.get(db.collection('orders').where('sessionId','==',existing.sessionId))
      if (orders.docs.some(doc => !['paid','cancelled'].includes(doc.data().status))) fail('Settle or cancel active orders first.', 409)
    }
    const fields = token ? { name:'Table ' + body.id, tokenHash:hash(token), active:true, sessionId:null, sessionUntil:0 }
      : action === 'open' ? { sessionId:randomUUID(), sessionUntil:Date.now() + minutes * 60000 }
      : { sessionId:null, sessionUntil:0, ...(action === 'deactivate' ? { active:false } : {}) }
    signalOperations(tx,db)
    tx.set(ref, fields, { merge:true })
    tx.create(db.collection('auditLogs').doc(), { action, table:body.id, by:staff.username, at:Date.now() })
    return { id:body.id }
  })
  if (token) return { ...result, ...await tableQr(body.id,hash(token),req) }
  return result
}

function tableQrCredential(id, tokenHash) {
  return 'qr-' + tableHmac('printed-table-qr',id,tokenHash)
}

async function tableQr(id, tokenHash, req) {
  const hostname = process.env.VERCEL_ENV === 'production' ? process.env.VERCEL_PROJECT_PRODUCTION_URL : process.env.VERCEL_URL
  const origin = process.env.RESTAURANT_URL ?? (hostname ? 'https://' + hostname : 'http://' + req.headers.host)
  const url = new URL('/menu',origin)
  url.search = new URLSearchParams({table:id,token:tableQrCredential(id,tokenHash)}).toString()
  return { url:url.href, png:await QRCode.toDataURL(url.href,{width:1200,errorCorrectionLevel:'M'}) }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  try {
    const query = new URL(req.url, 'http://localhost').searchParams
    const action = query.get('action')
    const method = ['menu','track','staff','table','staffTableQr','staffTableCode','session','salesReport','inventoryReport','overview','customers','customer','purchasing','posTables','loyaltySettings','restaurant','demoAccounts','staffDirectory','audit'].includes(action) ? 'GET' : 'POST'
    if (req.method !== method) fail('Method not allowed.', 405)
    if (method === 'POST' && req.headers['sec-fetch-site'] === 'cross-site') fail('Cross-site request denied.', 403)
    if (method === 'POST' && !req.headers['content-type']?.startsWith('application/json')) fail('JSON is required.', 415)
    const db = database()
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body ?? {}
    if (!body || typeof body !== 'object' || Array.isArray(body)) fail('Invalid request.')
    let result
    switch (action) {
      case 'menu': {
        const [menu, inventory, categories] = await Promise.all([
          db.collection('menu').get(), db.collection('inventory').get(), db.collection('menuCategories').orderBy('position').get()
        ])
        const stock = Object.fromEntries(rows(inventory).map(item => [item.id,item.quantity - (item.reserved ?? 0)]))
        result = {
          categories:rows(categories).map(category => category.name),
          menu:rows(menu).map(({recipe, available, foodCost, variants, addons, initialBatch, ...dish}) => ({
            ...dish,
            variants:(variants ?? []).map(({id,name,priceDelta}) => ({id,name,priceDelta})),
            addons:(addons ?? []).map(({id,name,priceDelta}) => ({id,name,priceDelta})),
            available:available && Object.entries(recipe).every(([sku, count]) => (stock[sku] ?? 0) >= count)
          })),
          links:Object.fromEntries(['INSTAGRAM','FACEBOOK','YOUTUBE','GOOGLE_REVIEW'].map(key => [key, process.env[key + '_URL'] ?? '']))
        }
        break
      }
      case 'demoAccounts': result = demoAccounts(); break
      case 'login': result = await login(db, req, res, body); break
      case 'logout': result = await logout(db, req, res); break
      case 'session': result = await staffFor(db, req); break
      case 'restaurant': result = await restaurantDetails(db); break
      case 'saveRestaurant': result = await saveRestaurant(db,body,await staffFor(db,req,['owner'])); break
      case 'staffDirectory': await staffFor(db,req,['owner']); result = await staffDirectory(db); break
      case 'saveStaff': {
        const actor = await staffFor(db,req,['owner'])
        if (actor.demo) fail('Staff accounts are managed by the restaurant owner.',403)
        result = await saveStaff(db,body,actor)
        break
      }
      case 'audit': await staffFor(db,req,['owner']); result = await recentAudit(db); break
      case 'table': {
        const id = query.get('table')
        if (!validKey(id)) fail('Scan the QR code on your table to continue.')
        const table = checkTable(await db.doc('tables/' + id).get(), query.get('token'))
        result = { name:table.name, session:table.sessionId ?? null }
        break
      }
      case 'changeTable': result = await changeTable(db, body, await staffFor(db, req, [...operationalRoles,'waiter']), req); break
      case 'confirmTableNumber': result = await confirmTableNumber(db,req,body); break
      case 'staffTableQr': {
        await staffFor(db,req,[...operationalRoles,'waiter'])
        const id = query.get('table')
        if (!id || !/^[1-9][0-9]{0,3}$/.test(id)) fail('Select a table.')
        const table = (await db.collection('tables').doc(id).get()).data()
        if (!table?.active || !table.tokenHash) fail('Activate the table to get its QR code.',409)
        result = await tableQr(id,table.tokenHash,req)
        break
      }
      case 'staffTableCode': {
        await staffFor(db,req,[...operationalRoles,'waiter'])
        const id = query.get('table')
        if (!validKey(id)) fail('Select an open table.')
        const table = (await db.collection('tables').doc(id).get()).data()
        if (!table?.active || !table.tokenHash || !table.sessionId || table.sessionUntil <= Date.now()) fail('Open the table before sharing its code.',409)
        result = {code:tableCode(id,table.sessionId)}
        break
      }
      case 'transferTable': result = await transferTable(db,body,await staffFor(db,req,operationalRoles)); break
      case 'saveCatalog': result = await saveCatalog(db, body, await staffFor(db, req, operationalRoles)); break
      case 'requestService': result = await requestService(db, req, body); break
      case 'acknowledgeService': result = await acknowledgeService(db, body, await staffFor(db, req, [...operationalRoles,'waiter'])); break
      case 'updateEstimate': result = await updateEstimate(db, body, await staffFor(db, req, [...operationalRoles,'kitchen'])); break
      case 'markItemReady': result = await markItemReady(db, body, await staffFor(db, req, [...operationalRoles,'kitchen'])); break
      case 'feedback': result = await submitFeedback(db, req, body); break
      case 'claimCoupon': result = await claimCoupon(db, req, body); break
      case 'loyaltySettings': await staffFor(db, req, ['owner']); result = (await db.doc('settings/loyalty').get()).data() ?? { enabled:false }; break
      case 'saveLoyalty': result = await saveLoyalty(db,body,await staffFor(db, req, ['owner'])); break
      case 'salesReport': await staffFor(db, req, operationalRoles); result = await salesReport(db, query); break
      case 'inventoryReport': await staffFor(db, req, operationalRoles); result = await inventoryReport(db,query); break
      case 'overview': await staffFor(db, req, operationalRoles); result = await overview(db, query.get('range') ?? 'today'); break
      case 'customers': await staffFor(db, req, operationalRoles); result = await customerDirectory(db, query); break
      case 'customer': await staffFor(db, req, operationalRoles); result = await customerProfile(db, query.get('id')); break
      case 'purchasing': await staffFor(db, req, operationalRoles); result = await purchasing(db); break
      case 'saveSupplier': result = await saveSupplier(db, body, await staffFor(db, req, operationalRoles)); break
      case 'receiveStock': result = await receiveStock(db, body, await staffFor(db, req, operationalRoles)); break
      case 'reconcileStock': result = await reconcileStock(db,body,await staffFor(db,req,operationalRoles)); break
      case 'posTables': {
        await staffFor(db, req, [...operationalRoles,'cashier'])
        result = rows(await db.collection('tables').get()).filter(item => item.active && item.sessionUntil > Date.now()).map(({id,name,sessionId}) => ({id,name,sessionId}))
        break
      }
      case 'posPlace': result = await place(db, body, await staffFor(db, req, [...operationalRoles,'cashier'])); break
      case 'place': result = await place(db, body); break
      case 'track': {
        const id = new URL(req.url, 'http://localhost').searchParams.get('id')
        if (!validKey(id)) fail('Invalid order.')
        const order = (await db.doc('orders/' + id).get()).data()
        if (!order) fail('Order not found.', 404)
        const access = req.headers.authorization ?? ''
        if (order.protectedTracking && !equal(access, 'Bearer ' + orderAccess(id, order.fingerprint))) fail('Order not found.', 404)
        result = summary({ ...order, id })
        if (order.protectedTracking && ['served','paid'].includes(order.status)) result.feedbackReceived = (await db.collection('feedback').doc(id).get()).exists
        delete result.name
        delete result.payment
        delete result.itemProgress
        result.events = order.events.map(({ status, at }) => ({ status, at }))
        break
      }
      case 'staff': {
        const portal = query.get('portal') ?? 'admin'
        const permissions = { admin:operationalRoles, kitchen:[...operationalRoles,'kitchen'], cashier:[...operationalRoles,'cashier'], waiter:[...operationalRoles,'waiter'] }
        if (!Object.hasOwn(permissions,portal)) fail('Unknown portal.', 404)
        const staff = await staffFor(db, req, permissions[portal])
        const revision = (await db.doc('operations/live').get()).get('revision') ?? ''
        if (query.has('since') && query.get('since') === revision) {
          result = { unchanged:true, revision }
          break
        }
        const manage = portal === 'admin'
        const scope = query.get('scope')
        const full = scope !== 'orders' && scope !== 'tables'
        const readOrders = scope !== 'tables'
        const readTables = (full || scope === 'tables') && (manage || portal === 'waiter')
        const statuses = { kitchen:['placed','accepted','preparing','ready'], cashier:['served'], admin:['placed','accepted','preparing','ready','served'], waiter:['placed','accepted','preparing','ready','served'] }[portal]
        const orderList = db.collection('orders')
        const [orders, inventory, movements, tables, catalog, recentPaid, floorOrders] = await Promise.all([
          readOrders ? (statuses ? orderList.where('status','in',statuses).get() : orderList.orderBy('createdAt','desc').limit(100).get()) : null,
          manage && full ? db.collection('inventory').get() : null,
          manage && full ? db.collection('stockMovements').orderBy('at','desc').limit(50).get() : null,
          readTables ? db.collection('tables').get() : null,
          manage && full ? db.collection('menu').get() : null,
          readOrders && portal === 'cashier' ? orderList.orderBy('payment.recordedAt','desc').limit(20).get() :
            readOrders && manage ? orderList.orderBy('createdAt','desc').limit(100).get() : null,
          readTables && !readOrders ? orderList.where('status','in',['placed','accepted','preparing','ready','served']).get() : null
        ])
        const queue = { kitchen:['placed','accepted','preparing','ready'], cashier:['served','paid'], waiter:['ready','served'] }[portal]
        const floor = floorOrders ?? orders
        const floorTickets = floor ? rows(floor) : []
        const tickets = new Map()
        for (const order of recentPaid ? rows(recentPaid) : []) {
          if (manage || order.status === 'paid') tickets.set(order.id,order)
        }
        for (const order of orders ? rows(orders) : []) tickets.set(order.id,order)
        result = { staff, revision, orders:[...tickets.values()].filter(order => !queue || queue.includes(order.status) || portal === 'waiter' && Object.values(order.requests ?? {}).some(request => request.open)).sort((a,b) => b.createdAt - a.createdAt).map(summary).map(order => {
          if (portal === 'kitchen' || portal === 'waiter') {
            delete order.name
            delete order.payment
          }
          return order
        }), catalog:catalog ? rows(catalog) : [], inventory:inventory ? rows(inventory) : [], movements:movements ? rows(movements) : [], tables:tables ? rows(tables).map(({id,name,active,sessionUntil,sessionId}) => {
          const openOrders = sessionId ? floorTickets.filter(order => order.sessionId === sessionId) : []
          return {id,name,active,sessionUntil,...(manage ? {sessionId} : {}),orders:openOrders.map(({id,status,items,total,createdAt,requests}) => ({id,status,items,total,createdAt,requests}))}
        }) : [] }
        break
      }
      case 'advance': result = await advance(db, body, await staffFor(db, req)); break
      case 'adjust': await staffFor(db, req, operationalRoles); result = await adjust(db, body); break
      default: fail('Not found.', 404)
    }
    if (action === 'menu' || action === 'restaurant') {
      res.setHeader('Vercel-CDN-Cache-Control','public, s-maxage=30, stale-while-revalidate=60')
    }
    res.status(200).json(result)
  } catch (error) {
    if (!error.status && (error.code === 8 || error.code === 'RESOURCE_EXHAUSTED')) {
      console.error('Firestore quota exhausted')
      res.status(503).json({error:'The database has reached its usage limit. Try again after the quota resets.'})
      return
    }
    if (!error.status) console.error(error.code ?? error.name)
    res.status(error.status ?? 500).json({ error:error.status ? error.message : 'Service temporarily unavailable. Please retry.' })
  }
}
