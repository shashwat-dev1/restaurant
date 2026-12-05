import test from 'node:test'
import assert from 'node:assert/strict'
import { validPhone, makeOrder } from './domain.js'

test('selected portions and add-ons increase the price and recipe quantities', () => {
  const dishes = { tikka:{ name:'Paneer Tikka', price:27900, available:true, recipe:{ paneer:150 },
    variants:[{ id:'large',name:'Large portion',priceDelta:12600,recipe:{ paneer:75 } }],
    addons:[{ id:'extra-paneer',name:'Extra paneer',priceDelta:4900,recipe:{ paneer:45 } }] } }
  const order = makeOrder({tikka:2},dishes,{tikka:{variant:'large',addons:['extra-paneer'],note:'Less chilli'}})
  assert.equal(order.total,90800)
  assert.equal(order.ingredients.paneer,540)
  assert.equal(order.items[0].note,'Less chilli')
  assert.throws(() => makeOrder({tikka:1},dishes,{tikka:{variant:'wrong'}}),{status:409})
})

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
