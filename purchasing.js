import { signalOperations } from './operations-sync.js'
import { createHash } from 'node:crypto'
import { fail, validKey } from './domain.js'

const rows = snapshot => snapshot.docs.map(doc => ({ ...doc.data(), id:doc.id }))
export async function purchasing(db) {
  const [suppliers,purchases] = await Promise.all([
    db.collection('suppliers').orderBy('name').limit(150).get(),
    db.collection('purchases').orderBy('receivedAt','desc').limit(100).get()
  ])
  return { suppliers:rows(suppliers), purchases:rows(purchases) }
}

export async function saveSupplier(db, body, staff) {
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  if (!validKey(body.id) || !name || name.length > 100) fail('Enter a supplier code and name.')
  const batch = db.batch()
  batch.set(db.collection('suppliers').doc(body.id),{ name, updatedAt:Date.now() },{merge:true})
  batch.create(db.collection('auditLogs').doc(),{ action:'saveSupplier', supplierId:body.id, by:staff.username, at:Date.now() })
  await batch.commit()
  return { id:body.id }
}

export async function receiveStock(db, body, staff) {
  const { id, supplierId, sku, quantity, cost } = body
  if (![id,supplierId,sku].every(validKey) || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 10000000 ||
      !Number.isSafeInteger(cost) || cost < 1 || cost > 1000000000) fail('Check the receipt code, quantity and cost.')
  const fingerprint = createHash('sha256').update(JSON.stringify([supplierId, sku, quantity, cost])).digest('hex')
  const receipt = db.collection('purchases').doc(id)
  const supplier = db.collection('suppliers').doc(supplierId)
  const item = db.collection('inventory').doc(sku)
  return db.runTransaction(async tx => {
    const [prior,vendor,stock] = await tx.getAll(receipt,supplier,item)
    if (prior.exists) {
      if (prior.get('fingerprint') !== fingerprint) fail('That receipt code already exists.',409)
      return { id }
    }
    if (!vendor.exists || !stock.exists) fail('Supplier or ingredient not found.',404)
    const oldQuantity = stock.get('quantity')
    const oldValue = oldQuantity * (stock.get('unitCostPaise') ?? 0)
    const at = Date.now()
    signalOperations(tx,db)
    tx.update(item,{ quantity:oldQuantity + quantity, unitCostPaise:Math.round((oldValue + cost) / (oldQuantity + quantity)) })
    tx.create(receipt,{ supplierId,supplierName:vendor.get('name'),items:[{sku,quantity,cost}],total:cost,status:'received',receivedAt:at,by:staff.username,fingerprint })
    tx.create(db.collection('stockMovements').doc('receipt-' + id),{ sku, delta:quantity, reason:'purchase received', purchaseId:id, at, by:staff.username })
    return { id }
  })
}
