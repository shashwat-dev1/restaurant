import assert from 'node:assert/strict'
import test from 'node:test'
import { preparePayment, samePayment } from './billing.js'

test('settles split tender in paise and preserves the request ID', () => {
  const body = { request:'checkout-1', tenders:[{method:'cash',amount:10000},{method:'upi',amount:17900}] }
  const result = preparePayment(body,27900,'cashier',123)
  assert.equal(result.method,'split')
  assert.equal(result.amount,27900)
  assert.equal(result.request,'checkout-1')
  assert.ok(samePayment(result,preparePayment(body,27900,'cashier',456)))
  assert.throws(() => preparePayment(body,27899,'cashier',123),{status:422})
})

test('retains single-method settlement and rejects negative or unrecognized tender', () => {
  assert.equal(preparePayment({method:'card'},20000,'cashier',123).method,'card')
  assert.throws(() => preparePayment({method:'gateway'},20000,'cashier',123),{status:422})
  assert.throws(() => preparePayment({request:'x',tenders:[{method:'cash',amount:-100}]},20000,'cashier',123),{status:422})
})
