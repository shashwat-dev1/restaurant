export const validPhone = value => typeof value === 'string' && /^[6-9][0-9]{9}$/.test(value)
export const validKey = value => typeof value === 'string' && /^[\w-]{1,90}$/.test(value)
export const nextStatus = { placed:'accepted', accepted:'preparing', preparing:'ready', ready:'served', served:'paid' }
export function fail(message, status = 400) { throw Object.assign(new Error(message), { status }) }
export function makeOrder(lines, dishes) {
  const items = []
  const ingredients = Object.create(null)
  let total = 0
  for (const [id, quantity] of Object.entries(lines)) {
    const dish = dishes[id]
    if (!dish?.available) fail('A dish is no longer available. Refresh the menu.', 409)
    items.push({ id, quantity, name:dish.name, price:dish.price })
    total += dish.price * quantity
    for (const [sku, amount] of Object.entries(dish.recipe)) {
      ingredients[sku] = (ingredients[sku] ?? 0) + quantity * amount
    }
  }
  return { items, ingredients, total }
}
