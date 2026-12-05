import { fail, validKey } from './domain.js'

const methods = ['cash','upi','card']

export function preparePayment(body, total, actor, at) {
  const tenders = body.tenders ?? [{ method:body.method, amount:total }]
  if (!Array.isArray(tenders) || !tenders.length || tenders.length > 8 ||
      tenders.some(row => !row || !methods.includes(row.method) || !Number.isSafeInteger(row.amount) ||
        row.amount < 0 || (row.amount === 0 && total !== 0)) ||
      (total === 0 && tenders.length !== 1) ||
      tenders.reduce((sum,row) => sum + row.amount,0) !== total) fail('Payment amounts must match the order total exactly.',422)
  if ((body.tenders !== undefined || body.request !== undefined) && !validKey(body.request)) fail('A payment request ID is required.')
  return {
    method:tenders.length === 1 ? tenders[0].method : 'split',
    tenders:tenders.map(({method,amount}) => ({method,amount})),
    amount:total, recordedAt:at, recordedBy:actor,
    ...(body.request ? {request:body.request} : {})
  }
}

export function samePayment(first, second) {
  return JSON.stringify(first.tenders) === JSON.stringify(second.tenders)
}
