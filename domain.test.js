import test from 'node:test'
import assert from 'node:assert/strict'
import { validPhone, makeOrder } from './domain.js'

test('requires exactly ten Indian mobile digits', () => {
  for (const first of '6789') assert.equal(validPhone(first + '123456789'),true)
  for (const phone of ['5123456789','+919123456789','912345678','91234567890','9123456789\n',9123456789]) assert.equal(validPhone(phone),false)
})

test('calculates totals in paise and aggregates shared ingredients', () => {
  const order = makeOrder({ first:2, second:3 }, {
    first:{name:'First',available:true,price:12345,recipe:{paneer:150}},
    second:{name:'Second',available:true,price:9876,recipe:{paneer:100,rice:20}}
  })
  assert.equal(order.total,54318)
  assert.deepEqual({...order.ingredients},{paneer:600,rice:60})
  assert.equal(order.items[0].quantity,2)
})

test('rejects an unavailable dish', () => {
  assert.throws(() => makeOrder({ dish:1 },{ dish:{available:false} }),{status:409})
})
