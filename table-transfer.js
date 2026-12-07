import { signalOperations } from './operations-sync.js'
import { fail, validKey } from './domain.js'

const terminal = new Set(['paid','cancelled'])
const tableNumber = value => typeof value === 'string' && /^[1-9][0-9]{0,3}$/.test(value)

export async function transferTable(db, body, staff) {
  const {from,to,sessionId,request} = body
  if (!tableNumber(from) || !tableNumber(to) || from === to || !validKey(sessionId) || !validKey(request)) {
    fail('Select two different tables and confirm the current session.')
  }
  const source = db.collection('tables').doc(from)
  const target = db.collection('tables').doc(to)
  const audit = db.collection('auditLogs').doc('table-transfer-' + request)
  return db.runTransaction(async tx => {
    const [record, sourceDoc, targetDoc] = await tx.getAll(audit,source,target)
    if (record.exists) {
      const prior = record.data()
      if (prior.from !== from || prior.to !== to || prior.sessionId !== sessionId) fail('That transfer was already submitted with different details.',409)
      return { moved:prior.moved, table:prior.targetName }
    }
    const origin = sourceDoc.data()
    const destination = targetDoc.data()
    if (!origin?.active || origin.sessionId !== sessionId || origin.sessionUntil <= Date.now()) fail('The source table no longer has that open session.',409)
    if (!destination?.active || !destination.tokenHash || destination.sessionUntil > Date.now()) fail('Choose an available table with a QR code.',409)
    const orders = db.collection('orders')
    const reads = [tx.get(orders.where('sessionId','==',sessionId).limit(451))]
    if (destination.sessionId) reads.push(tx.get(orders.where('sessionId','==',destination.sessionId).limit(451)))
    const [sourceOrders,targetOrders] = await Promise.all(reads)
    if (sourceOrders.size > 450 || targetOrders?.size > 450) fail('This session has too many orders to transfer at once.',409)
    if (targetOrders?.docs.some(order => !terminal.has(order.get('status')))) fail('The destination table has unsettled orders.',409)
    const moving = sourceOrders.docs.filter(order => !terminal.has(order.get('status')))
    if (moving.some(order => order.get('tableId') !== from)) fail('The source tickets need reconciliation before transfer.',409)
    const at = Date.now()
    signalOperations(tx,db)
    tx.update(source,{sessionId:null,sessionUntil:0})
    tx.update(target,{sessionId,sessionUntil:origin.sessionUntil})
    for (const ticket of moving) {
      tx.update(ticket.ref,{table:destination.name,tableId:to,tableTransferredAt:at})
    }
    tx.create(audit,{action:'table-transferred',from,to,sessionId,targetName:destination.name,moved:moving.length,by:staff.username,at})
    return {moved:moving.length,table:destination.name}
  })
}
